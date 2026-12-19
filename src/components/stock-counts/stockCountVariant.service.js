const { listInventoryBoxStock } = require('@/components/barcode/inventoryBoxQty');
const ServerError = require('@/utils/serverError');

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** qty_per_box = 0 → expected_boxes / scanned_boxes hold loose units (not box count). */
function variantUnits(qtyPerBox, boxes) {
  const upp = num(qtyPerBox);
  const b = num(boxes);
  return upp > 0 ? b * upp : b;
}

function sumVariantBoxes(variants, field) {
  return variants.reduce((sum, row) => {
    if (num(row.qty_per_box) <= 0) return sum;
    return sum + num(row[field]);
  }, 0);
}

function sumVariantQty(variants, field) {
  return variants.reduce(
    (sum, row) => sum + variantUnits(row.qty_per_box, row[field]),
    0,
  );
}

async function getStockCountItem(db, stockCountId, productId) {
  return db.queryOne(
    `
      SELECT sci.*
      FROM stock_count_items sci
      WHERE sci.stock_count_id = $1 AND sci.product_id = $2
    `,
    [stockCountId, productId],
  );
}

async function listItemVariants(db, stockCountItemId) {
  return db.queryAll(
    `
      SELECT *
      FROM stock_count_item_variants
      WHERE stock_count_item_id = $1
      ORDER BY qty_per_box ASC
    `,
    [stockCountItemId],
  );
}

async function syncItemTotals(db, stockCountItemId) {
  const variants = await listItemVariants(db, stockCountItemId);
  const hasScanned = variants.some((v) => v.scanned_boxes != null);

  const expectedBoxes = sumVariantBoxes(variants, 'expected_boxes');
  const expectedQty = sumVariantQty(variants, 'expected_boxes');
  const actualBoxes = hasScanned ? sumVariantBoxes(variants, 'scanned_boxes') : null;
  const actualQty = hasScanned ? sumVariantQty(variants, 'scanned_boxes') : null;

  await db.query(
    `
      UPDATE stock_count_items
      SET
        expected_boxes = $2,
        expected_quantity = $3,
        actual_boxes = $4,
        actual_quantity = $5,
        updated_at = NOW()
      WHERE id = $1
    `,
    [stockCountItemId, expectedBoxes, expectedQty, actualBoxes, actualQty],
  );
}

async function upsertVariantRow(db, {
  stockCountItemId,
  productId,
  qtyPerBox,
  expectedBoxes,
  scannedBoxes,
}) {
  await db.query(
    `
      INSERT INTO stock_count_item_variants (
        stock_count_item_id, product_id, qty_per_box, expected_boxes, scanned_boxes
      )
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (stock_count_item_id, qty_per_box)
      DO UPDATE SET
        expected_boxes = EXCLUDED.expected_boxes,
        scanned_boxes = COALESCE(stock_count_item_variants.scanned_boxes, EXCLUDED.scanned_boxes),
        updated_at = NOW()
    `,
    [stockCountItemId, productId, qtyPerBox, expectedBoxes, scannedBoxes],
  );
}

async function seedVariantsForItem(db, storeId, item) {
  const boxStock = await listInventoryBoxStock(db, storeId, item.product_id);
  let boxedQty = 0;

  for (const row of boxStock) {
    const upp = num(row.qtyPerBox);
    const boxes = num(row.boxCount);
    if (upp <= 0 || boxes <= 0) continue;
    boxedQty += upp * boxes;
    await upsertVariantRow(db, {
      stockCountItemId: item.id,
      productId: item.product_id,
      qtyPerBox: upp,
      expectedBoxes: boxes,
      scannedBoxes: num(item.actual_quantity) > 0 ? boxes : null,
    });
  }

  const looseQty = Math.max(0, num(item.expected_quantity) - boxedQty);
  if (looseQty > 0) {
    await upsertVariantRow(db, {
      stockCountItemId: item.id,
      productId: item.product_id,
      qtyPerBox: 0,
      expectedBoxes: looseQty,
      scannedBoxes: num(item.actual_quantity) > 0 ? looseQty : null,
    });
  }

  await syncItemTotals(db, item.id);
}

async function applyVariantChange(db, {
  stockCountId,
  productId,
  qtyPerBox,
  boxes,
  action,
}) {
  const item = await getStockCountItem(db, stockCountId, productId);
  if (!item) throw new ServerError('NOT_FOUND', 'Stock count line not found');

  const upp = num(qtyPerBox);
  const delta = num(boxes);
  if (delta <= 0) throw new ServerError('INVALID_DATA', 'Quantity must be greater than 0');

  let variant = await db.queryOne(
    `
      SELECT *
      FROM stock_count_item_variants
      WHERE stock_count_item_id = $1 AND qty_per_box = $2
    `,
    [item.id, upp],
  );

  if (!variant) {
    if (action === 'deduct') {
      throw new ServerError('INVALID_DATA', 'No counted stock for this qty per box');
    }
    await upsertVariantRow(db, {
      stockCountItemId: item.id,
      productId,
      qtyPerBox: upp,
      expectedBoxes: 0,
      scannedBoxes: delta,
    });
  } else {
    const current = variant.scanned_boxes == null ? 0 : num(variant.scanned_boxes);
    let next = current;
    if (action === 'add') next = current + delta;
    else if (action === 'deduct') next = Math.max(0, current - delta);
    else next = delta;

    await db.query(
      `
        UPDATE stock_count_item_variants
        SET scanned_boxes = $2, updated_at = NOW()
        WHERE id = $1
      `,
      [variant.id, next],
    );
  }

  await syncItemTotals(db, item.id);
  return listItemVariants(db, item.id);
}

module.exports = {
  variantUnits,
  sumVariantBoxes,
  sumVariantQty,
  getStockCountItem,
  listItemVariants,
  syncItemTotals,
  seedVariantsForItem,
  applyVariantChange,
};
