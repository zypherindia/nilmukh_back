/** Piece/qty units for order lines — matches transaction inventory stock (not box count). */

function orderItemUnitsSql(alias) {
  const p = alias ? `${alias}.` : '';
  return `COALESCE(
    NULLIF(${p}total_quantity, 0),
    COALESCE(NULLIF(${p}box, 0), 0) * COALESCE(NULLIF(${p}box_quantity, 0), 1),
    0
  )`;
}

/** inventories.booked stores BOX count — never multiply by box_quantity. */
function orderItemBookUnitsSql(alias) {
  const p = alias ? `${alias}.` : '';
  return `COALESCE(
    NULLIF(${p}box, 0),
    CASE
      WHEN COALESCE(NULLIF(${p}box_quantity, 0), 0) > 0
        THEN COALESCE(NULLIF(${p}total_quantity, 0), 0) / NULLIF(${p}box_quantity, 0)
      ELSE COALESCE(NULLIF(${p}total_quantity, 0), 0)
    END,
    0
  )`;
}

function lineStockUnits(item) {
  const box = Number(item.box) || 0;
  const boxQty = Number(item.box_quantity) || 0;
  const totalQty = Number(item.quantity ?? item.total_quantity) || 0;
  if (totalQty > 0) return totalQty;
  if (box > 0) return box * (boxQty > 0 ? boxQty : 1);
  return 0;
}

/** Units to add/remove from inventories.booked for an order line (box count). */
function lineBookUnits(item) {
  const box = Number(item.box) || 0;
  const boxQty = Number(item.box_quantity) || 0;
  const totalQty = Number(item.quantity ?? item.total_quantity) || 0;
  if (box > 0) return box;
  if (totalQty > 0 && boxQty > 0) return totalQty / boxQty;
  return totalQty;
}

module.exports = {
  orderItemUnitsSql,
  orderItemBookUnitsSql,
  lineStockUnits,
  lineBookUnits,
};
