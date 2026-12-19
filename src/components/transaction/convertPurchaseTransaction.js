const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { getTransactionDetail } = require('./getTransaction');
const { listInventoryBoxStock } = require('@/components/barcode/inventoryBoxQty');

const splitLineSchema = Joi.object({
  box: Joi.number().positive().required(),
  box_quantity: Joi.number().positive().required(),
  remark: Joi.string().allow('').optional(),
});

exports.validationSchema = {
  params: Joi.object({
    transaction_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    receive_items: Joi.array().items(
      Joi.object({
        source_product_id: Schema.uuid().required(),
        purchase_price: Joi.number().min(0).required(),
        wholes_saller_price: Joi.number().min(0).required(),
        retailer_price: Joi.number().min(0).required(),
        resailer_price: Joi.number().min(0).required(),
        variants: Joi.array().items(
          Joi.object({
            source_box: Joi.number().positive().required(),
            source_box_quantity: Joi.number().positive().required(),
            lines: Joi.array().items(splitLineSchema).min(1).required(),
          }),
        ).min(1).required(),
      }),
    ).min(1).required(),
  }),
};

function pcs(box, qty) {
  return (Number(box) || 0) * (Number(qty) || 0);
}

/** Fill-same: one line equal to source pack → no inventory write. */
function isUnchangedPack(variant) {
  const lines = variant.lines || [];
  if (lines.length !== 1) return false;
  return (
    Number(lines[0].box) === Number(variant.source_box)
    && Number(lines[0].box_quantity) === Number(variant.source_box_quantity)
  );
}

async function writeBoxTx(db, {
  storeId, productId, type, boxes, qtyPerBox, remark, userId,
}) {
  const quantity = boxes * qtyPerBox;
  await db.query(`
    INSERT INTO inventory_transactions
      (store_id, product_id, type, quantity, remark, qty_per_box, boxes, created_by)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
  `, [storeId, productId, type, quantity, remark || '', qtyPerBox, boxes, userId]);

  if (type === 'in') {
    await db.query(`
      INSERT INTO inventories (store_id, product_id, stock_boxes, stock)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (store_id, product_id) DO UPDATE SET
        stock_boxes = inventories.stock_boxes + $3,
        stock = inventories.stock + $4
    `, [storeId, productId, boxes, quantity]);
    return;
  }

  await db.query(`
    INSERT INTO inventories (store_id, product_id, stock_boxes, stock)
    VALUES ($1, $2, 0, 0)
    ON CONFLICT (store_id, product_id) DO NOTHING
  `, [storeId, productId]);

  await db.query(`
    UPDATE inventories
    SET stock_boxes = stock_boxes - $1, stock = stock - $2
    WHERE store_id = $3 AND product_id = $4
  `, [boxes, quantity, storeId, productId]);
}

async function upsertPrices(db, { productId, storeId, prices, userId }) {
  await db.query(`
    INSERT INTO product_store_details (
      product_id, store_id, purchase_price, purchase_fifo_rate, price,
      wholes_saller_price, retailer_price, resailer_price,
      is_active, created_by, updated_by
    )
    VALUES ($1, $2, $3, $3, $5, $4, $5, $6, true, $7, $7)
    ON CONFLICT (product_id, store_id) DO UPDATE SET
      purchase_price = EXCLUDED.purchase_price,
      purchase_fifo_rate = EXCLUDED.purchase_fifo_rate,
      price = EXCLUDED.price,
      wholes_saller_price = EXCLUDED.wholes_saller_price,
      retailer_price = EXCLUDED.retailer_price,
      resailer_price = EXCLUDED.resailer_price,
      is_active = true,
      updated_by = EXCLUDED.updated_by,
      updated_at = CURRENT_TIMESTAMP
  `, [
    productId, storeId,
    prices.purchase_price, prices.wholes_saller_price,
    prices.retailer_price, prices.resailer_price, userId,
  ]);
}

/**
 * Convert changed packs only:
 * - Fill-same pack → skip (no OUT/IN)
 * - Changed pack → OUT source first, then each IN line
 * - Unchanged products → not touched
 */
exports.controller = async (req, res, next) => {
  const { transaction_id } = req.params;
  const { receive_items } = req.body;
  const db = await Database.getConnection();
  let began = false;

  try {
    const transaction = await getTransactionDetail(db, transaction_id);
    if (!transaction) throw new ServerError('NOT_FOUND', 'Transaction not found');
    if (transaction.type !== 'purchase') {
      throw new ServerError('ERROR', 'Only purchase bills can be converted');
    }
    req.user.permissionCheck(transaction.store_id, 'transaction.update');

    const billProductIds = new Set(
      (transaction.products || []).map((p) => p.id || p.product_id).filter(Boolean),
    );

    const jobs = []; // { productId, srcBox, srcQty, lines, prices? }
    // Always include transaction id so barcode print can scope packs to THIS bill only.
    const remarkBase = `Purchase convert ${transaction_id}`;

    for (const item of receive_items) {
      if (!billProductIds.has(item.source_product_id)) {
        throw new ServerError('INVALID_DATA', 'Product is not on this purchase bill');
      }

      const stockByQty = new Map(
        (await listInventoryBoxStock(db, transaction.store_id, item.source_product_id))
          .map((r) => [Number(r.qtyPerBox), r]),
      );

      let productChanged = false;

      for (const variant of item.variants || []) {
        const srcBox = Number(variant.source_box);
        const srcQty = Number(variant.source_box_quantity);
        const need = pcs(srcBox, srcQty);
        const stock = stockByQty.get(srcQty);

        if (!stock || Number(stock.boxCount) < srcBox) {
          throw new ServerError('INVALID_DATA', `Inventory pack ${srcBox} × ${srcQty} not available`);
        }

        const got = (variant.lines || []).reduce((s, l) => s + pcs(l.box, l.box_quantity), 0);
        if (got !== need) {
          throw new ServerError(
            'INVALID_DATA',
            `Convert qty (${got}) must match pack ${srcBox} × ${srcQty} (= ${need})`,
          );
        }

        const qtySeen = new Set();
        for (const line of variant.lines || []) {
          const q = Number(line.box_quantity);
          if (!Number.isFinite(q) || q <= 0) continue;
          if (qtySeen.has(q)) {
            throw new ServerError(
              'INVALID_DATA',
              `Duplicate qty per box (${q}) is not allowed. Use a different Qty for each split line.`,
            );
          }
          qtySeen.add(q);
        }

        if (isUnchangedPack(variant)) continue;

        productChanged = true;
        stock.boxCount = Number(stock.boxCount) - srcBox;
        jobs.push({
          productId: item.source_product_id,
          srcBox,
          srcQty,
          lines: variant.lines,
        });
      }

      if (productChanged) {
        jobs.push({
          type: 'price',
          productId: item.source_product_id,
          prices: {
            purchase_price: Number(item.purchase_price) || 0,
            wholes_saller_price: Number(item.wholes_saller_price) || 0,
            retailer_price: Number(item.retailer_price) || 0,
            resailer_price: Number(item.resailer_price) || 0,
          },
        });
      }
    }

    const convertJobs = jobs.filter((j) => j.type !== 'price');
    if (!convertJobs.length) {
      throw new ServerError('INVALID_DATA', 'No inventory packs changed — nothing to convert');
    }

    await db.query('BEGIN');
    began = true;

    for (const job of jobs) {
      if (job.type === 'price') {
        await upsertPrices(db, {
          productId: job.productId,
          storeId: transaction.store_id,
          prices: job.prices,
          userId: req.user.id,
        });
        continue;
      }

      // OUT first
      await writeBoxTx(db, {
        storeId: transaction.store_id,
        productId: job.productId,
        type: 'out',
        boxes: job.srcBox,
        qtyPerBox: job.srcQty,
        remark: `${remarkBase} · out ${job.srcBox}×${job.srcQty}`,
        userId: req.user.id,
      });

      // then IN lines for this pack
      for (const line of job.lines) {
        await writeBoxTx(db, {
          storeId: transaction.store_id,
          productId: job.productId,
          type: 'in',
          boxes: Number(line.box),
          qtyPerBox: Number(line.box_quantity),
          remark: line.remark || `${remarkBase} · in`,
          userId: req.user.id,
        });
      }
    }

    await db.query('COMMIT');
    res.status(200).json({ id: transaction_id, converted_packs: convertJobs.length });
  } catch (error) {
    if (began) await db.query('ROLLBACK').catch(() => {});
    next(error);
  } finally {
    db.release();
  }
};
