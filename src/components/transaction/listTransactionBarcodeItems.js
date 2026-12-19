const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const Database = require('@/service/database');

const PRICE_TYPES = ['wholes_seller', 'retailer', 'reseller'];

exports.validationSchema = {
  params: Joi.object({
    transaction_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    price_type: Joi.string().valid(...PRICE_TYPES).optional().default('wholes_seller'),
  }),
};

const PRODUCT_SELECT = `
  p.name AS product_name,
  pc.name AS category_name,
  COALESCE(pc.prefix, spc.prefix) AS category_prefix,
  spc.name AS sub_category_name,
  spc.prefix AS sub_category_prefix,
  json_build_object(
    'name', p.name,
    'meta', p.meta,
    'wholes_saller_price', COALESCE(psd.wholes_saller_price, 0),
    'retailer_price', COALESCE(psd.retailer_price, psd.price, 0),
    'resailer_price', COALESCE(psd.resailer_price, 0),
    'category', CASE
      WHEN pc.id IS NULL AND spc.id IS NULL THEN NULL
      ELSE json_build_object(
        'name', COALESCE(pc.name, spc.name),
        'prefix', COALESCE(pc.prefix, spc.prefix)
      )
    END,
    'sub_category', CASE
      WHEN spc.id IS NULL THEN NULL
      ELSE json_build_object('name', spc.name, 'prefix', spc.prefix)
    END
  ) AS product,
  COALESCE(psd.purchase_price, 0) AS purchase_price,
  COALESCE(psd.wholes_saller_price, 0) AS wholes_saller_price,
  COALESCE(psd.retailer_price, psd.price, 0) AS retailer_price,
  COALESCE(psd.resailer_price, 0) AS resailer_price
`;

/** Remark prefixes written by THIS purchase bill convert only. */
function convertRemarkPrefixes(tx) {
  const keys = [tx.id, tx.transaction_number].filter(Boolean);
  return [...new Set(keys.map((k) => `Purchase convert ${k}`))];
}

function remarkLikeSql(prefixes, startIndex = 3) {
  return prefixes
    .map((_, i) => `it.remark LIKE $${startIndex + i}`)
    .join(' OR ');
}

async function fetchBarcode(db, productId, qtyPerBox, priceType) {
  return db.queryOne(`
    SELECT id, code, quantity, boxes, qty_per_box, price_type, is_existing, created_at
    FROM barcodes
    WHERE product_id = $1
      AND boxes = 1
      AND qty_per_box = $2
      AND COALESCE(price_type, 'wholes_seller') = $3
    ORDER BY created_at DESC
    LIMIT 1
  `, [productId, qtyPerBox, priceType]);
}

async function listBillLineItems(db, transactionId, priceType) {
  return db.queryAll(`
    SELECT
      ti.id AS transaction_item_id,
      ti.product_id,
      ti.box,
      ti.box_quantity,
      ti.total_quantity,
      ti.rate,
      ti.old_price,
      ti.is_printed,
      ti.barcode_id,
      COALESCE(s.is_ecommarce, false) AS is_ecommarce,
      ${PRODUCT_SELECT},
      CASE WHEN bc.id IS NULL THEN NULL ELSE
        json_build_object(
          'id', bc.id,
          'code', bc.code,
          'quantity', bc.quantity,
          'boxes', bc.boxes,
          'qty_per_box', bc.qty_per_box,
          'price_type', bc.price_type,
          'is_existing', bc.is_existing,
          'created_at', bc.created_at
        )
      END AS barcode,
      CASE WHEN tref.id IS NULL THEN NULL ELSE
        json_build_object(
          'id', tref.id,
          'code', tref.code,
          'quantity', tref.quantity,
          'boxes', tref.boxes,
          'qty_per_box', tref.qty_per_box,
          'price_type', tref.price_type,
          'is_existing', tref.is_existing,
          'created_at', tref.created_at
        )
      END AS transferred_barcode
    FROM transaction_items ti
    INNER JOIN transactions t ON t.id = ti.transaction_id
    INNER JOIN stores s ON s.id = t.store_id
    INNER JOIN products p ON p.id = ti.product_id
    LEFT JOIN product_store_details psd
      ON psd.product_id = ti.product_id AND psd.store_id = t.store_id AND psd.is_active = true
    LEFT JOIN product_categories pc ON pc.id = psd.category_id
    LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
    LEFT JOIN LATERAL (
      SELECT b.id, b.code, b.quantity, b.boxes, b.qty_per_box, b.price_type, b.is_existing, b.created_at
      FROM barcodes b
      WHERE b.product_id = ti.product_id
        AND b.boxes = 1
        AND b.qty_per_box = ti.box_quantity
        AND COALESCE(b.price_type, 'wholes_seller') = $2
        AND (
          CASE
            WHEN t.type = 'stock_receive' AND COALESCE(s.is_ecommarce, false) = true THEN
              b.id IS NOT DISTINCT FROM ti.barcode_id AND COALESCE(b.is_existing, false) = false
            ELSE TRUE
          END
        )
      ORDER BY
        CASE
          WHEN t.type = 'stock_receive' AND COALESCE(s.is_ecommarce, false) = false AND b.is_existing = true THEN 0
          ELSE 1
        END,
        (b.id IS NOT DISTINCT FROM ti.barcode_id) DESC,
        b.created_at DESC
      LIMIT 1
    ) bc ON true
    LEFT JOIN LATERAL (
      -- Sender sticker: reference only on ecommerce receive (not scannable / not "ready")
      SELECT b.id, b.code, b.quantity, b.boxes, b.qty_per_box, b.price_type, b.is_existing, b.created_at
      FROM stock_transfers st
      INNER JOIN transaction_items sti
        ON sti.transaction_id = st.sale_transaction_id
       AND sti.product_id = ti.product_id
      INNER JOIN barcodes b ON b.id = COALESCE(
        sti.barcode_id,
        (
          SELECT b2.id
          FROM barcodes b2
          WHERE b2.product_id = ti.product_id
            AND b2.boxes = 1
            AND b2.qty_per_box = ti.box_quantity
            AND COALESCE(b2.price_type, 'wholes_seller') = $2
          ORDER BY
            CASE WHEN b2.is_existing = true THEN 0 ELSE 1 END,
            b2.created_at DESC
          LIMIT 1
        )
      )
      WHERE t.type = 'stock_receive'
        AND COALESCE(s.is_ecommarce, false) = true
        AND st.purchase_transaction_id = t.id
        AND (ti.barcode_id IS NULL OR b.id IS DISTINCT FROM ti.barcode_id)
      LIMIT 1
    ) tref ON true
    WHERE ti.transaction_id = $1
    ORDER BY ti.line_serial NULLS LAST, ti.id ASC
  `, [transactionId, priceType]);
}

/** Converted packs for THIS bill only (IN rows with this bill's convert remark). */
async function listConvertInPacks(db, storeId, productId, prefixes) {
  const likes = prefixes.map((p) => `${p}%`);
  return db.queryAll(`
    SELECT qty_per_box::int AS qty_per_box, SUM(boxes)::numeric AS box_count
    FROM inventory_transactions it
    WHERE it.store_id = $1
      AND it.product_id = $2
      AND it.type = 'in'
      AND it.qty_per_box > 0
      AND it.boxes > 0
      AND (${remarkLikeSql(prefixes)})
    GROUP BY qty_per_box
    HAVING SUM(boxes) > 0
    ORDER BY qty_per_box ASC
  `, [storeId, productId, ...likes]);
}

async function productsConvertedOnBill(db, storeId, prefixes) {
  const likes = prefixes.map((p) => `${p}%`);
  const rows = await db.queryAll(`
    SELECT DISTINCT it.product_id
    FROM inventory_transactions it
    WHERE it.store_id = $1
      AND it.type = 'in'
      AND (${remarkLikeSql(prefixes, 2)})
  `, [storeId, ...likes]);
  return new Set(rows.map((r) => r.product_id));
}

async function rowFromPack(db, base, box, boxQty, priceType) {
  const bc = await fetchBarcode(db, base.product_id, boxQty, priceType);
  return {
    ...base,
    transaction_item_id: `${base.product_id}:${boxQty}`,
    box,
    box_quantity: boxQty,
    total_quantity: box * boxQty,
    is_printed: false,
    barcode_id: null,
    from_convert: true,
    barcode: bc ? {
      id: bc.id,
      code: bc.code,
      quantity: bc.quantity,
      boxes: bc.boxes,
      qty_per_box: bc.qty_per_box,
      price_type: bc.price_type,
      is_existing: bc.is_existing,
      created_at: bc.created_at,
    } : null,
  };
}

/**
 * Direct print → purchase bill lines.
 * After THIS bill convert → only that bill's convert IN packs for converted products;
 * other products on the bill keep original purchase lines.
 * Barcodes are scoped by price_type (wholesaler / retailer / reseller).
 */
exports.controller = async (req, res, next) => {
  const { transaction_id } = req.params;
  const priceType = req.query.price_type || 'wholes_seller';
  const db = await Database.getConnection();

  try {
    const tx = await db.queryOne(
      `SELECT id, store_id, type, transaction_number
       FROM transactions WHERE id = $1 AND is_deleted = FALSE`,
      [transaction_id],
    );
    if (!tx) throw new ServerError('NOT_FOUND', 'Transaction not found');
    if (tx.type !== 'purchase' && tx.type !== 'stock_receive') {
      throw new ServerError('ERROR', 'Barcode generation is only available for purchase and stock receive bills');
    }

    req.user.permissionCheck(tx.store_id, 'transaction.read');

    const billLines = await listBillLineItems(db, transaction_id, priceType);

    if (tx.type !== 'purchase') {
      return res.status(200).json({
        items: billLines,
        transaction_type: tx.type,
        from_convert: false,
        price_type: priceType,
      });
    }

    const prefixes = convertRemarkPrefixes(tx);
    const convertedIds = await productsConvertedOnBill(db, tx.store_id, prefixes);

    if (!convertedIds.size) {
      return res.status(200).json({
        items: billLines,
        transaction_type: tx.type,
        from_convert: false,
        price_type: priceType,
      });
    }

    const byProduct = new Map();
    for (const line of billLines) {
      if (!byProduct.has(line.product_id)) byProduct.set(line.product_id, []);
      byProduct.get(line.product_id).push(line);
    }

    const items = [];
    for (const [productId, lines] of byProduct) {
      if (!convertedIds.has(productId)) {
        items.push(...lines);
        continue;
      }

      const packs = await listConvertInPacks(db, tx.store_id, productId, prefixes);
      if (!packs.length) {
        items.push(...lines);
        continue;
      }

      const base = lines[0];
      for (const pack of packs) {
        const box = Number(pack.box_count) || 0;
        const boxQty = Number(pack.qty_per_box) || 0;
        if (!(box > 0) || !(boxQty > 0)) continue;
        items.push(await rowFromPack(db, base, box, boxQty, priceType));
      }
    }

    res.status(200).json({
      items,
      transaction_type: tx.type,
      from_convert: true,
      price_type: priceType,
    });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
