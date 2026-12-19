async function addOpeningStockFromImport(db, {
  storeId,
  productId,
  stockBoxes,
  qtyPerBox,
  userId,
}) {
  const boxes = Number(stockBoxes) || 0;
  const perBox = Number(qtyPerBox) || 0;
  if (boxes <= 0 || perBox <= 0) return null;

  const totalStock = boxes * perBox;
  const remark = 'Opening stock from product import';

  await db.queryOne(
    `
    INSERT INTO inventory_transactions (
      store_id, product_id, type, quantity, remark, qty_per_box, boxes, created_by
    )
    VALUES ($1, $2, 'in', $3, $4, $5, $6, $7)
    RETURNING id
    `,
    [storeId, productId, totalStock, remark, perBox, boxes, userId],
  );

  await db.query(
    `
    INSERT INTO inventories (store_id, product_id, stock_boxes, stock, created_by, updated_by)
    VALUES ($1, $2, $3, $4, $5, $5)
    ON CONFLICT (store_id, product_id) DO UPDATE SET
      stock_boxes = inventories.stock_boxes + EXCLUDED.stock_boxes,
      stock = inventories.stock + EXCLUDED.stock,
      updated_by = EXCLUDED.updated_by,
      updated_at = CURRENT_TIMESTAMP
    `,
    [storeId, productId, boxes, totalStock, userId],
  );

  return { stock_boxes: boxes, box_qty: perBox, stock: totalStock };
}

module.exports = { addOpeningStockFromImport };
