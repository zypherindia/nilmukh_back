const ServerError = require('@/utils/serverError');
const { orderItemBookUnitsSql } = require('@/components/order/orderInventoryUnits');

const ORDER_BOOK_UNITS = orderItemBookUnitsSql('oi');

/** Active order box reservations by qty-per-box (accept / out_for_delivery, not yet billed). */
async function listBookedBoxesByQty(db, store_id, product_id) {
  const rows = await db.queryAll(
    `
    SELECT
      oi.box_quantity::int AS qty_per_box,
      SUM(${ORDER_BOOK_UNITS})::numeric AS booked_boxes
    FROM order_items oi
    INNER JOIN orders o ON o.id = oi.order_id
    WHERE o.store_id = $1
      AND oi.product_id = $2
      AND o.status IN ('accept', 'out_for_delivery')
      AND o.merged_into_order_id IS NULL
      AND COALESCE(o.sale_bill, false) = false
      AND COALESCE(oi.box_quantity, 0) > 0
    GROUP BY oi.box_quantity
    `,
    [store_id, product_id],
  );

  return new Map(
    rows.map((row) => [Number(row.qty_per_box), Number(row.booked_boxes) || 0]),
  );
}

function mapBoxStockRows(rows, bookedByQty) {
  return rows
    .map((r) => {
      const qtyPerBox = Number(r.qty_per_box);
      const physical = Number(r.box_count) || 0;
      const booked = bookedByQty.get(qtyPerBox) || 0;
      return {
        qtyPerBox,
        boxCount: Math.max(0, physical - booked),
        physicalBoxCount: physical,
        bookedBoxCount: booked,
      };
    })
    .filter((row) => row.boxCount > 0 || row.physicalBoxCount > 0);
}

/** Per qty-per-box box counts in store inventory for a product (physical − booked). */
async function listInventoryBoxStock(db, store_id, product_id) {
  const byProduct = await listInventoryBoxStockMany(db, store_id, [product_id]);
  return byProduct.get(product_id) || [];
}

/** Same as listInventoryBoxStock for many products — 2 queries total, not 2 per product. */
async function listInventoryBoxStockMany(db, store_id, productIds) {
  const ids = [...new Set((productIds || []).filter(Boolean))];
  const result = new Map(ids.map((id) => [id, []]));
  if (ids.length === 0) return result;

  const [rows, bookedRows] = await Promise.all([
    db.queryAll(
      `
      SELECT product_id, qty_per_box::int AS qty_per_box, SUM(boxes_change)::numeric AS box_count
      FROM (
        SELECT product_id, qty_per_box,
          CASE WHEN type = 'in' THEN boxes WHEN type = 'out' THEN -boxes ELSE 0 END AS boxes_change
        FROM inventory_transactions
        WHERE store_id = $1
          AND product_id = ANY($2::uuid[])
          AND qty_per_box > 0
          AND boxes > 0

        UNION ALL

        SELECT ti.product_id, ti.box_quantity::int,
          CASE
            WHEN t.type IN ('purchase', 'sale_return', 'stock_receive') THEN  ti.box::int
            WHEN t.type IN ('sale', 'purchase_return', 'stock_send')    THEN -ti.box::int
            ELSE 0
          END
        FROM transaction_items ti
        JOIN transactions t ON t.id = ti.transaction_id
        WHERE t.store_id = $1
          AND ti.product_id = ANY($2::uuid[])
          AND ti.box_quantity > 0
          AND ti.box > 0
          AND t.is_deleted = FALSE
          AND t.type IN ('purchase','sale','purchase_return','sale_return','stock_receive','stock_send')
      ) all_boxes
      GROUP BY product_id, qty_per_box
      HAVING SUM(boxes_change) > 0
      ORDER BY product_id, qty_per_box ASC
      `,
      [store_id, ids],
    ),
    db.queryAll(
      `
      SELECT
        oi.product_id,
        oi.box_quantity::int AS qty_per_box,
        SUM(${ORDER_BOOK_UNITS})::numeric AS booked_boxes
      FROM order_items oi
      INNER JOIN orders o ON o.id = oi.order_id
      WHERE o.store_id = $1
        AND oi.product_id = ANY($2::uuid[])
        AND o.status IN ('accept', 'out_for_delivery')
        AND o.merged_into_order_id IS NULL
        AND COALESCE(o.sale_bill, false) = false
        AND COALESCE(oi.box_quantity, 0) > 0
      GROUP BY oi.product_id, oi.box_quantity
      `,
      [store_id, ids],
    ),
  ]);

  const bookedByProduct = new Map();
  for (const row of bookedRows) {
    if (!bookedByProduct.has(row.product_id)) bookedByProduct.set(row.product_id, new Map());
    bookedByProduct.get(row.product_id).set(
      Number(row.qty_per_box),
      Number(row.booked_boxes) || 0,
    );
  }

  for (const row of rows) {
    const productId = row.product_id;
    const mapped = mapBoxStockRows(
      [row],
      bookedByProduct.get(productId) || new Map(),
    );
    if (!mapped.length) continue;
    const list = result.get(productId) || [];
    list.push(mapped[0]);
    result.set(productId, list);
  }

  return result;
}

/** Validates requested boxes against available box-stock options */
function validateBoxInventoryRequest(qtyPerBox, boxes, boxStock) {
  if (!boxStock.length) {
    return { ok: false, message: 'No box sizes in inventory for this product.' };
  }

  const match = boxStock.find((o) => o.qtyPerBox === qtyPerBox);
  if (!match) {
    return { ok: false, message: `${qtyPerBox} qty per box not available in inventory.` };
  }

  if (match.boxCount < boxes) {
    return { ok: false, message: `Only ${match.boxCount} box(es) in stock for qty ${qtyPerBox}.` };
  }

  return { ok: true };
}

/**
 * Sale / purchase_return / stock_send: bill lines must fit available box inventory.
 * `inventories.booked` stores box count (not pieces) — do not mix with stock pieces.
 */
async function assertBoxInventory(db, store_id, type, lines) {
  if (!['sale', 'purchase_return', 'stock_send'].includes(type)) return;

  const usage = new Map();
  for (const line of lines) {
    const qpb = Number(line.box_quantity);
    const boxes = Number(line.box);
    if (!(qpb > 0) || !(boxes > 0)) continue;

    if (!usage.has(line.id)) usage.set(line.id, new Map());
    const inner = usage.get(line.id);
    inner.set(qpb, (inner.get(qpb) || 0) + boxes);
  }

  if (!usage.size) return;

  const productIds = [...usage.keys()];

  // One batched box-stock load (not 1–2 heavy queries per product — large
  // ecommerce orders were timing out here at 30s and never reaching sale bill).
  const stockByProduct = await listInventoryBoxStockMany(db, store_id, productIds);

  const inventoryRows = await db.queryAll(
    `
      SELECT product_id,
             COALESCE(stock_boxes, 0)::numeric AS stock_boxes,
             COALESCE(booked, 0)::numeric AS booked
      FROM inventories
      WHERE store_id = $1 AND product_id = ANY($2::uuid[])
    `,
    [store_id, productIds],
  );
  const freeBoxesByProduct = new Map(
    inventoryRows.map((r) => [
      r.product_id,
      Math.max(0, Number(r.stock_boxes) - Number(r.booked)),
    ]),
  );

  for (const [productId, qpbMap] of usage) {
    const boxStock = stockByProduct.get(productId) || [];
    let requestedBoxes = 0;

    for (const [qpb, requested] of qpbMap) {
      const result = validateBoxInventoryRequest(qpb, requested, boxStock);
      if (!result.ok) throw new ServerError('INVALID_DATA', result.message);
      requestedBoxes += Number(requested);
    }

    const availableBoxes = freeBoxesByProduct.get(productId);
    if (availableBoxes != null && requestedBoxes > availableBoxes) {
      throw new ServerError(
        'INVALID_DATA',
        `Requested ${requestedBoxes} box(es) but only ${availableBoxes} available (stock boxes − booked).`,
      );
    }
  }
}

module.exports = {
  listInventoryBoxStock,
  listInventoryBoxStockMany,
  listBookedBoxesByQty,
  validateBoxInventoryRequest,
  assertBoxInventory,
};
