const ServerError = require('@/utils/serverError');
const {
  listInventoryBoxStock,
  listInventoryBoxStockMany,
} = require('@/components/barcode/inventoryBoxQty');
const { HOLD_MINUTES } = require('./reservation.constants');

/** Normalize pack size for availability checks (0/null → 1). */
function normalizeQtyPerBox(boxQuantity) {
  const n = Number(boxQuantity);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/**
 * Stock map key. Pass the pack size as stored/matched — do NOT coerce 0→1 here.
 * Reserved rows with NULL/0 box_quantity must stay `:0` so they do not inflate pack-1 holds
 * (matches single-line SQL: COALESCE(ci.box_quantity,0) = requestedQpb).
 */
function cartStockLineKey(productId, boxQuantity) {
  return `${productId}:${Number(boxQuantity)}`;
}

async function adjustInventoryReserved(db, storeId, productId, boxesDelta, qtyDelta) {
  if (!boxesDelta && !qtyDelta) return;

  if (boxesDelta >= 0 && qtyDelta >= 0) {
    await db.query(
      `
        UPDATE inventories
        SET
          reserved_qty = COALESCE(reserved_qty, 0) + $1,
          reserved_boxes = COALESCE(reserved_boxes, 0) + $2
        WHERE store_id = $3
          AND product_id = $4
      `,
      [qtyDelta, boxesDelta, storeId, productId],
    );
    return;
  }

  await db.query(
    `
      UPDATE inventories
      SET
        reserved_qty = GREATEST(0, COALESCE(reserved_qty, 0) + $1),
        reserved_boxes = GREATEST(0, COALESCE(reserved_boxes, 0) + $2)
      WHERE store_id = $3
        AND product_id = $4
    `,
    [qtyDelta, boxesDelta, storeId, productId],
  );
}

/** Active Pay Now holds from OTHER carts for this product (units + boxes for pack). */
async function countOthersActiveHolds(db, { storeId, productId, boxQuantity, excludeCartId }) {
  const qtyRow = await db.queryOne(
    `
      SELECT COALESCE(SUM(rsl.reserved_qty), 0)::numeric AS reserved_qty
      FROM reserved_stock_logs rsl
      INNER JOIN carts c ON c.id = rsl.cart_id
      WHERE rsl.product_id = $1
        AND c.store_id = $2
        AND rsl.expire_at > NOW()
        AND ($3::uuid IS NULL OR rsl.cart_id <> $3::uuid)
    `,
    [productId, storeId, excludeCartId || null],
  );

  const boxRow = await db.queryOne(
    `
      SELECT COALESCE(SUM(ci.quantity), 0)::numeric AS reserved_boxes
      FROM cart_items ci
      INNER JOIN carts c ON c.id = ci.cart_id
      INNER JOIN reserved_stock_logs rsl
        ON rsl.cart_id = ci.cart_id
       AND rsl.product_id = ci.product_id
       AND rsl.expire_at > NOW()
      WHERE ci.product_id = $1
        AND c.store_id = $2
        AND COALESCE(ci.box_quantity, 0)::numeric = COALESCE($3::numeric, 0::numeric)
        AND ($4::uuid IS NULL OR ci.cart_id <> $4::uuid)
    `,
    [productId, storeId, boxQuantity, excludeCartId || null],
  );

  return {
    reservedQty: Number(qtyRow?.reserved_qty) || 0,
    reservedBoxes: Number(boxRow?.reserved_boxes) || 0,
  };
}

/** @deprecated alias */
async function countOthersReservedBoxes(db, args) {
  const { reservedBoxes } = await countOthersActiveHolds(db, args);
  return reservedBoxes;
}

/**
 * Batch holds for many product/pack lines — 2 queries total.
 * @returns {Map<string, { reservedQty: number, reservedBoxes: number }>}
 */
async function countOthersActiveHoldsMany(db, { storeId, excludeCartId, lines }) {
  const unique = [];
  const seen = new Set();
  for (const line of lines || []) {
    const productId = line.productId || line.product_id;
    if (!productId) continue;
    const qpb = normalizeQtyPerBox(line.boxQuantity ?? line.box_quantity);
    const key = cartStockLineKey(productId, qpb);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ productId, boxQuantity: qpb, key });
  }

  const result = new Map(
    unique.map((row) => [row.key, { reservedQty: 0, reservedBoxes: 0 }]),
  );
  if (!unique.length) return result;

  const productIds = [...new Set(unique.map((row) => row.productId))];

  const [qtyRows, boxRows] = await Promise.all([
    db.queryAll(
      `
        SELECT
          rsl.product_id,
          COALESCE(SUM(rsl.reserved_qty), 0)::numeric AS reserved_qty
        FROM reserved_stock_logs rsl
        INNER JOIN carts c ON c.id = rsl.cart_id
        WHERE rsl.product_id = ANY($1::uuid[])
          AND c.store_id = $2
          AND rsl.expire_at > NOW()
          AND ($3::uuid IS NULL OR rsl.cart_id <> $3::uuid)
        GROUP BY rsl.product_id
      `,
      [productIds, storeId, excludeCartId || null],
    ),
    db.queryAll(
      `
        SELECT
          ci.product_id,
          COALESCE(ci.box_quantity, 0)::numeric AS box_quantity,
          COALESCE(SUM(ci.quantity), 0)::numeric AS reserved_boxes
        FROM cart_items ci
        INNER JOIN carts c ON c.id = ci.cart_id
        INNER JOIN reserved_stock_logs rsl
          ON rsl.cart_id = ci.cart_id
         AND rsl.product_id = ci.product_id
         AND rsl.expire_at > NOW()
        WHERE ci.product_id = ANY($1::uuid[])
          AND c.store_id = $2
          AND ($3::uuid IS NULL OR ci.cart_id <> $3::uuid)
        GROUP BY ci.product_id, COALESCE(ci.box_quantity, 0)
      `,
      [productIds, storeId, excludeCartId || null],
    ),
  ]);

  const qtyByProduct = new Map(
    qtyRows.map((row) => [row.product_id, Number(row.reserved_qty) || 0]),
  );
  for (const row of unique) {
    const reservedQty = qtyByProduct.get(row.productId) || 0;
    result.set(row.key, { reservedQty, reservedBoxes: 0 });
  }
  for (const row of boxRows) {
    // Keep raw pack (0 for NULL/0). Do not ||1 — that would falsely attribute
    // null/0 reserved packs onto qty-per-box 1 (unlike the single-line query).
    const rawQpb = Number(row.box_quantity);
    if (!Number.isFinite(rawQpb)) continue;
    const key = cartStockLineKey(row.product_id, rawQpb);
    if (!result.has(key)) continue;
    const current = result.get(key);
    result.set(key, {
      reservedQty: current.reservedQty,
      reservedBoxes: Number(row.reserved_boxes) || 0,
    });
  }

  return result;
}

function computeAvailableBoxes({
  stock,
  stockBoxes,
  booked,
  reservedQty,
  reservedBoxes,
  physicalBoxes,
  qtyPerBox,
}) {
  const qpb = Number(qtyPerBox) || 1;
  const availableUnits = Math.max(0, stock - reservedQty);
  const availableFromUnits = Math.floor(availableUnits / qpb);
  const availableFromStockBoxes = Math.max(0, stockBoxes - booked - reservedBoxes);
  const availableFromPack = Math.max(0, physicalBoxes - reservedBoxes);
  const availableBoxes = Math.max(
    0,
    Math.min(availableFromUnits, availableFromPack, availableFromStockBoxes),
  );

  return {
    stock,
    stockBoxes,
    booked,
    reservedQty,
    reservedBoxes,
    physicalBoxes,
    availableUnits,
    availableBoxes,
    qtyPerBox: qpb,
  };
}

/**
 * available boxes = min(
 *   floor( (stock - others_reserved_qty) / qty_per_box ),
 *   pack_physical_boxes_after_booked - others_reserved_boxes,
 *   stock_boxes - inventories.booked - others_reserved_boxes
 * )
 * Note: inventories.booked stores BOX count (not pieces).
 */
async function getAvailableBoxesForCart(db, {
  storeId,
  productId,
  boxQuantity,
  cartId = null,
}) {
  const qpb = normalizeQtyPerBox(boxQuantity);

  const inventory = await db.queryOne(
    `
      SELECT
        COALESCE(stock, 0)::numeric AS stock,
        COALESCE(stock_boxes, 0)::numeric AS stock_boxes,
        COALESCE(booked, 0)::numeric AS booked
      FROM inventories
      WHERE store_id = $1
        AND product_id = $2
    `,
    [storeId, productId],
  );

  const stock = Number(inventory?.stock) || 0;
  const stockBoxes = Number(inventory?.stock_boxes) || 0;
  const booked = Number(inventory?.booked) || 0;

  const { reservedQty, reservedBoxes } = await countOthersActiveHolds(db, {
    storeId,
    productId,
    boxQuantity: qpb,
    excludeCartId: cartId,
  });

  const boxStocks = await listInventoryBoxStock(db, storeId, productId);
  const match = boxStocks.find((s) => s.qtyPerBox === qpb);
  // listInventoryBoxStock already subtracts active order booked boxes
  const physicalBoxes = match ? Number(match.boxCount) || 0 : 0;

  return computeAvailableBoxes({
    stock,
    stockBoxes,
    booked,
    reservedQty,
    reservedBoxes,
    physicalBoxes,
    qtyPerBox: qpb,
  });
}

/**
 * Batch available-box calc for a whole cart — few queries instead of ~4–5 per line.
 * @returns {Map<string, ReturnType<typeof computeAvailableBoxes>>}
 */
async function getAvailableBoxesForCartMany(db, { storeId, cartId = null, lines }) {
  const unique = [];
  const seen = new Set();
  for (const line of lines || []) {
    const productId = line.productId || line.product_id;
    if (!productId) continue;
    const qpb = normalizeQtyPerBox(line.boxQuantity ?? line.box_quantity);
    const key = cartStockLineKey(productId, qpb);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ productId, boxQuantity: qpb, key });
  }

  const result = new Map();
  if (!unique.length) return result;

  const productIds = [...new Set(unique.map((row) => row.productId))];

  const [inventories, holdsByKey, boxStockByProduct] = await Promise.all([
    db.queryAll(
      `
        SELECT
          product_id,
          COALESCE(stock, 0)::numeric AS stock,
          COALESCE(stock_boxes, 0)::numeric AS stock_boxes,
          COALESCE(booked, 0)::numeric AS booked
        FROM inventories
        WHERE store_id = $1
          AND product_id = ANY($2::uuid[])
      `,
      [storeId, productIds],
    ),
    countOthersActiveHoldsMany(db, {
      storeId,
      excludeCartId: cartId,
      lines: unique,
    }),
    listInventoryBoxStockMany(db, storeId, productIds),
  ]);

  const invByProduct = new Map(
    inventories.map((row) => [row.product_id, row]),
  );

  for (const row of unique) {
    const inv = invByProduct.get(row.productId);
    const stock = Number(inv?.stock) || 0;
    const stockBoxes = Number(inv?.stock_boxes) || 0;
    const booked = Number(inv?.booked) || 0;
    const holds = holdsByKey.get(row.key) || { reservedQty: 0, reservedBoxes: 0 };
    const boxStocks = boxStockByProduct.get(row.productId) || [];
    const match = boxStocks.find((s) => s.qtyPerBox === row.boxQuantity);
    const physicalBoxes = match ? Number(match.boxCount) || 0 : 0;

    result.set(
      row.key,
      computeAvailableBoxes({
        stock,
        stockBoxes,
        booked,
        reservedQty: holds.reservedQty,
        reservedBoxes: holds.reservedBoxes,
        physicalBoxes,
        qtyPerBox: row.boxQuantity,
      }),
    );
  }

  return result;
}

async function getProductDisplayName(db, productId) {
  const row = await db.queryOne(
    `
      SELECT
        COALESCE(NULLIF(TRIM(product_title), ''), NULLIF(TRIM(name), ''), slug) AS name
      FROM products
      WHERE id = $1
    `,
    [productId],
  );
  return row?.name || 'This product';
}

/** Soft browse / Pay Now check: requested boxes must fit available = stock − booked (− holds). */
async function assertBoxesAvailableForCart(db, {
  storeId,
  productId,
  boxQuantity,
  requestedBoxes,
  cartId,
  productName = null,
}) {
  const conflict = await getBoxStockConflict(db, {
    storeId,
    productId,
    boxQuantity,
    requestedBoxes,
    cartId,
    productName,
  });
  if (conflict) {
    throw new ServerError(
      'OUT_OF_STOCK',
      `"${conflict.product_name}" — only ${conflict.available} box(es) available in stock.`,
      conflict,
    );
  }
}

async function getBoxStockConflict(db, {
  storeId,
  productId,
  boxQuantity,
  requestedBoxes,
  cartId,
  productName = null,
}) {
  const need = Number(requestedBoxes) || 0;
  if (need <= 0) return null;

  const avail = await getAvailableBoxesForCart(db, {
    storeId,
    productId,
    boxQuantity,
    cartId,
  });

  if (need <= avail.availableBoxes) return null;

  const name = productName || (await getProductDisplayName(db, productId));
  return {
    product_id: productId,
    product_name: name,
    box_quantity: avail.qtyPerBox,
    requested: need,
    available: avail.availableBoxes,
    stock: avail.stock,
    booked: avail.booked,
    qty_per_box: avail.qtyPerBox,
  };
}

async function collectCartStockConflicts(db, { storeId, cartId, lines }) {
  const normalized = (lines || []).map((line) => ({
    product_id: line.product_id,
    box_quantity: normalizeQtyPerBox(line.box_quantity),
    quantity: Number(line.quantity) || 0,
    product_name: line.product_name || line.product?.name || null,
  }));

  const availByKey = await getAvailableBoxesForCartMany(db, {
    storeId,
    cartId,
    lines: normalized.map((line) => ({
      productId: line.product_id,
      boxQuantity: line.box_quantity,
    })),
  });

  const conflicts = [];
  for (const line of normalized) {
    const need = line.quantity;
    if (need <= 0) continue;

    const key = cartStockLineKey(line.product_id, line.box_quantity);
    const avail = availByKey.get(key) || {
      availableBoxes: 0,
      stock: 0,
      booked: 0,
      qtyPerBox: line.box_quantity,
    };

    if (need <= avail.availableBoxes) continue;

    const name = line.product_name || (await getProductDisplayName(db, line.product_id));
    conflicts.push({
      product_id: line.product_id,
      product_name: name,
      box_quantity: line.box_quantity,
      requested: need,
      available: avail.availableBoxes,
      stock: avail.stock,
      booked: avail.booked,
      qty_per_box: avail.qtyPerBox,
    });
  }
  return conflicts;
}

function throwCartStockConflicts(conflicts) {
  if (!conflicts.length) return;
  const first = conflicts[0];
  const message = conflicts.length === 1
    ? `"${first.product_name}" — only ${first.available} box(es) available in stock.`
    : `${conflicts.length} items in your cart need a quantity update due to stock.`;
  throw new ServerError('OUT_OF_STOCK', message, {
    items: conflicts,
    product_id: first.product_id,
    product_name: first.product_name,
    requested: first.requested,
    available: first.available,
  });
}

async function assertCartStockForPayment(db, { storeId, cartId }) {
  const lines = await db.queryAll(
    `
      SELECT
        ci.product_id,
        ci.quantity,
        ci.box_quantity,
        COALESCE(NULLIF(TRIM(p.product_title), ''), NULLIF(TRIM(p.name), ''), p.slug) AS product_name
      FROM cart_items ci
      INNER JOIN products p ON p.id = ci.product_id
      WHERE ci.cart_id = $1
    `,
    [cartId],
  );

  if (!lines.length) {
    throw new ServerError('INVALID_DATA', 'Cart is empty');
  }

  const conflicts = await collectCartStockConflicts(db, { storeId, cartId, lines });
  throwCartStockConflicts(conflicts);
}

async function getCartReservation(db, cartId) {
  return db.queryOne(
    `
      SELECT cart_id, party_id, store_id, razorpay_order_id, expire_at, created_at
      FROM reserved_stock_logs
      WHERE cart_id = $1
      ORDER BY expire_at DESC, created_at DESC
      LIMIT 1
    `,
    [cartId],
  );
}

async function getActiveCartReservation(db, cartId) {
  const row = await getCartReservation(db, cartId);
  if (!row) return null;
  if (new Date(row.expire_at).getTime() <= Date.now()) return null;
  return row;
}

/** Clear all reserved rows for a cart and decrement inventory counters. */
async function clearCartReservation(db, { storeId, cartId }) {
  const logs = await db.queryAll(
    `
      SELECT id, store_id, product_id, reserved_qty, reserved_boxes
      FROM reserved_stock_logs
      WHERE cart_id = $1
        AND ($2::uuid IS NULL OR store_id = $2::uuid)
      FOR UPDATE
    `,
    [cartId, storeId || null],
  );

  for (const log of logs) {
    await adjustInventoryReserved(
      db,
      log.store_id || storeId,
      log.product_id,
      -(Number(log.reserved_boxes) || 0),
      -(Number(log.reserved_qty) || 0),
    );
  }

  if (logs.length) {
    await db.query(`DELETE FROM reserved_stock_logs WHERE cart_id = $1`, [cartId]);
  }

  return logs.length;
}

/** Cart-level renew: same expire_at for every product row. */
async function renewCartReservationExpire(db, cartId, minutes = HOLD_MINUTES) {
  return db.queryOne(
    `
      UPDATE reserved_stock_logs
      SET
        expire_at = NOW() + ($2::int * INTERVAL '1 minute'),
        updated_at = NOW()
      WHERE cart_id = $1
      RETURNING cart_id, expire_at, razorpay_order_id
    `,
    [cartId, Number(minutes)],
  );
}

/**
 * Reserve full cart at Pay Now.
 * Same expire_at + razorpay_order_id for all product rows of this cart.
 */
async function reserveCartForPayment(db, {
  storeId,
  partyId,
  cartId,
  razorpayOrderId,
  holdMinutes = HOLD_MINUTES,
}) {
  await clearCartReservation(db, { storeId, cartId });
  await assertCartStockForPayment(db, { storeId, cartId });

  const lines = await db.queryAll(
    `
      SELECT
        product_id,
        COALESCE(SUM(quantity), 0)::numeric AS boxes,
        COALESCE(SUM(quantity * COALESCE(box_quantity, 1)), 0)::numeric AS qty
      FROM cart_items
      WHERE cart_id = $1
      GROUP BY product_id
    `,
    [cartId],
  );

  if (!lines.length) {
    throw new ServerError('INVALID_DATA', 'Cart is empty');
  }

  for (const line of lines) {
    const boxes = Number(line.boxes) || 0;
    const qty = Number(line.qty) || 0;
    await adjustInventoryReserved(db, storeId, line.product_id, boxes, qty);
    await db.query(
      `
        INSERT INTO reserved_stock_logs (
          store_id, product_id, party_id, cart_id,
          reserved_qty, reserved_boxes, expire_at, razorpay_order_id
        )
        VALUES (
          $1, $2, $3, $4, $5, $6,
          NOW() + ($7::int * INTERVAL '1 minute'),
          $8
        )
      `,
      [storeId, line.product_id, partyId, cartId, qty, boxes, holdMinutes, razorpayOrderId],
    );
  }

  return getActiveCartReservation(db, cartId);
}

function serializeReservation(reservation) {
  if (!reservation) return null;
  const expireAt = new Date(reservation.expire_at);
  const secondsLeft = Math.max(0, Math.floor((expireAt.getTime() - Date.now()) / 1000));
  return {
    cart_id: reservation.cart_id,
    razorpay_order_id: reservation.razorpay_order_id || null,
    expire_at: reservation.expire_at,
    seconds_left: secondsLeft,
  };
}

module.exports = {
  HOLD_MINUTES,
  assertBoxesAvailableForCart,
  assertCartStockForPayment,
  cartStockLineKey,
  collectCartStockConflicts,
  throwCartStockConflicts,
  clearCartReservation,
  countOthersActiveHolds,
  countOthersActiveHoldsMany,
  countOthersReservedBoxes,
  getActiveCartReservation,
  getAvailableBoxesForCart,
  getAvailableBoxesForCartMany,
  getCartReservation,
  normalizeQtyPerBox,
  renewCartReservationExpire,
  reserveCartForPayment,
  serializeReservation,
};
