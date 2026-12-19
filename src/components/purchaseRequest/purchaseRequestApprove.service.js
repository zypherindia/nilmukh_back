const ServerError = require('@/utils/serverError');
const {
  buildNextAutoCode,
  isAutoSeriesCode,
  parseAutoCode,
} = require('@/components/barcode/barcodeCode.service');

async function getLatestAutoCode(db) {
  const rows = await db.queryAll(`
    SELECT code FROM barcodes WHERE code ~ '^[A-Z]+[0-9]+$'
  `);
  return rows
    .map((row) => row.code)
    .filter(isAutoSeriesCode)
    .sort((a, b) => a.localeCompare(b))
    .at(-1) || null;
}

async function updateProductPrices(db, storeId, items, userId) {
  for (const row of items) {
    await db.namedQueryOne(`
      UPDATE product_store_details
      SET
        purchase_price = COALESCE($purchase_price, purchase_price),
        wholes_saller_price = $wholes_saller_price,
        retailer_price = $retailer_price,
        resailer_price = $resailer_price,
        price = $retailer_price,
        updated_by = $updated_by,
        updated_at = CURRENT_TIMESTAMP
      WHERE product_id = $product_id AND store_id = $store_id AND is_active = true
    `, {
      product_id: row.product_id,
      store_id: storeId,
      purchase_price: row.purchase_price == null ? null : Number(row.purchase_price),
      wholes_saller_price: row.wholes_saller_price,
      retailer_price: row.retailer_price,
      resailer_price: row.resailer_price,
      updated_by: userId,
    });
  }
}

async function generateBarcodeForItem(db, userId, {
  product_id,
  transaction_item_id,
  boxes,
  qty_per_box,
  code,
  price_type = 'wholes_seller',
  reuse_existing = false,
  force_new = false,
}) {
  const finalBoxes = Number(boxes) || 0;
  const finalQtyPerBox = Number(qty_per_box) || 0;
  let finalQty = 0;
  if (finalBoxes > 0 && finalQtyPerBox > 0) {
    finalQty = finalBoxes * finalQtyPerBox;
  }
  if (!finalQty || finalQty <= 0) {
    throw new ServerError('INVALID_DATA', 'Quantity must be greater than 0');
  }

  const linkBarcodeToLine = async (barcodeRow) => {
    if (transaction_item_id) {
      await db.queryOne(`
        UPDATE transaction_items
        SET barcode_id = $1, is_printed = true
        WHERE id = $2
      `, [barcodeRow.id, transaction_item_id]);
    }
    return barcodeRow;
  };

  // Already have a new linked barcode on this line — return it (idempotent Generate).
  if (force_new && transaction_item_id) {
    const linked = await db.queryOne(`
      SELECT b.*
      FROM transaction_items ti
      INNER JOIN barcodes b ON b.id = ti.barcode_id
      WHERE ti.id = $1
        AND COALESCE(b.is_existing, false) = false
    `, [transaction_item_id]);
    if (linked) return linked;
  }

  // Ecommerce stock_receive: always create a new barcode (never reuse sender stickers).
  if (!code && !force_new) {
    if (reuse_existing) {
      const existingLabel = await db.queryOne(`
        SELECT *
        FROM barcodes
        WHERE product_id = $1
          AND boxes = $2
          AND qty_per_box = $3
          AND COALESCE(price_type, 'wholes_seller') = $4
          AND is_existing = true
        ORDER BY created_at DESC
        LIMIT 1
      `, [product_id, finalBoxes, finalQtyPerBox, price_type]);

      if (existingLabel) {
        return linkBarcodeToLine(existingLabel);
      }
    }

    const existing = await db.queryOne(`
      SELECT *
      FROM barcodes
      WHERE product_id = $1
        AND boxes = $2
        AND qty_per_box = $3
        AND COALESCE(price_type, 'wholes_seller') = $4
        AND is_existing = false
      ORDER BY created_at DESC
      LIMIT 1
    `, [product_id, finalBoxes, finalQtyPerBox, price_type]);

    if (existing) {
      return linkBarcodeToLine(existing);
    }
  }

  let finalCode = code ? String(code).trim().toUpperCase().padStart(6, '0') : null;
  if (!finalCode) {
    const latest = await getLatestAutoCode(db);
    finalCode = buildNextAutoCode(latest);
  }

  const barcode = await db.queryOne(`
    INSERT INTO barcodes (
      product_id, quantity, code, qty_per_box, boxes,
      created_by, updated_by, price_type, is_existing
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, false)
    RETURNING *
  `, [product_id, finalQty, finalCode, finalQtyPerBox, finalBoxes, userId, userId, price_type]);

  if (transaction_item_id) {
    await db.queryOne(`
      UPDATE transaction_items
      SET barcode_id = $1, is_printed = true
      WHERE id = $2
    `, [barcode.id, transaction_item_id]);
  }

  return barcode;
}

module.exports = {
  updateProductPrices,
  generateBarcodeForItem,
};
