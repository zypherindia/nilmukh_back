const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { sumLinePnL } = require('@/components/stock-counts/stockCountPnL.service');
const {
  listItemVariants,
  variantUnits,
  syncItemTotals,
} = require('@/components/stock-counts/stockCountVariant.service');

exports.validationSchema = {
  params: Joi.object({
    stock_count_id: Schema.uuid().required(),
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { stock_count_id } = req.params;

  try {
    await db.query('BEGIN');

    const stockCount = await db.queryOne(
      'SELECT * FROM stock_counts WHERE id = $1',
      [stock_count_id],
    );

    if (!stockCount) throw new ServerError('NOT_FOUND', 'Stock count not found');
    if (stockCount.is_completed) throw new ServerError('ERROR', 'Stock count already completed');

    await db.query(`
      UPDATE stock_count_item_variants v
      SET scanned_boxes = COALESCE(v.scanned_boxes, v.expected_boxes), updated_at = NOW()
      FROM stock_count_items sci
      WHERE sci.id = v.stock_count_item_id
        AND sci.stock_count_id = $1
        AND v.scanned_boxes IS NULL
    `, [stock_count_id]);

    const items = await db.queryAll(
      'SELECT id FROM stock_count_items WHERE stock_count_id = $1',
      [stock_count_id],
    );
    await Promise.all(items.map((item) => syncItemTotals(db, item.id)));

    await db.query(`
      UPDATE stock_count_items
      SET
        actual_quantity = COALESCE(actual_quantity, expected_quantity),
        actual_boxes = COALESCE(actual_boxes, expected_boxes),
        updated_at = NOW()
      WHERE stock_count_id = $1
        AND (actual_quantity IS NULL OR actual_boxes IS NULL)
    `, [stock_count_id]);

    const totalStockCountData = await db.queryAll(`
      SELECT
        sci.*,
        COALESCE(NULLIF(psd.purchase_fifo_rate, 0), psd.purchase_price, 0) AS purchase_fifo_rate,
        COALESCE(psd.purchase_price, 0) AS purchase_price
      FROM stock_count_items sci
      LEFT JOIN product_store_details psd
        ON psd.product_id = sci.product_id
        AND psd.store_id = $2
        AND psd.is_active = true
      WHERE sci.stock_count_id = $1
    `, [stock_count_id, stockCount.store_id]);

    const { profit_loss_total: profitLossTotal } = sumLinePnL(totalStockCountData);
    const remark = `Stock count settlement of ${stockCount.date.toLocaleDateString()}`;

    for (const item of totalStockCountData) {
      const variants = await listItemVariants(db, item.id);
      let diffQty = 0;
      let diffBoxes = 0;

      for (const variant of variants) {
        const upp = Number(variant.qty_per_box) || 0;
        const expectedBoxes = Number(variant.expected_boxes) || 0;
        const scannedBoxes = Number(variant.scanned_boxes ?? expectedBoxes) || 0;
        const expectedQty = variantUnits(upp, expectedBoxes);
        const scannedQty = variantUnits(upp, scannedBoxes);
        const variantDiffQty = scannedQty - expectedQty;
        const variantDiffBoxes = upp > 0 ? scannedBoxes - expectedBoxes : 0;

        diffQty += variantDiffQty;
        diffBoxes += variantDiffBoxes;

        if (variantDiffQty === 0 && variantDiffBoxes === 0) continue;

        const type = variantDiffQty >= 0 && variantDiffBoxes >= 0 ? 'in' : 'out';
        await db.query(`
          INSERT INTO inventory_transactions (
            store_id, product_id, quantity, type, remark, created_by, created_at,
            qty_per_box, boxes
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `, [
          stockCount.store_id,
          item.product_id,
          Math.abs(variantDiffQty),
          type,
          remark,
          req.user.id,
          new Date(),
          upp,
          Math.abs(variantDiffBoxes),
        ]);
      }

      if (diffQty !== 0 || diffBoxes !== 0) {
        await db.query(`
          UPDATE inventories
          SET stock = stock + $1, stock_boxes = stock_boxes + $4
          WHERE product_id = $2 AND store_id = $3
        `, [diffQty, item.product_id, stockCount.store_id, diffBoxes]);
      }
    }

    const completed = await db.queryOne(`
      UPDATE stock_counts
      SET
        is_completed = true,
        completed_at = NOW(),
        profit_loss_total = $2,
        updated_at = NOW(),
        updated_by = $3
      WHERE id = $1
      RETURNING *
    `, [stock_count_id, Math.round(profitLossTotal * 100) / 100, req.user.id]);

    await db.query('COMMIT');
    res.status(200).json(completed);
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
};
