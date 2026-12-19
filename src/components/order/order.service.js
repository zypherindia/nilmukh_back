const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const TransactionService = require('@/components/transaction/transaction.service');
const { allocateEcommerceSerial, allocateOrderNumber } = require('@/utils/transactionSerial');
const { syncBillCharges } = require('@/components/additionalCharge/additionalCharge.service');
const { verifyAllBillItems, BILL_VERIFY_MODE } = require('@/components/billVerify/billVerify.service');
const crypto = require('node:crypto');

const { orderItemBookUnitsSql, lineStockUnits } = require('./orderInventoryUnits');
const { assertBoxInventory } = require('@/components/barcode/inventoryBoxQty');

const ORDER_BOOK_UNITS = orderItemBookUnitsSql('oi');

const BOOKED_STATUSES = ['accept', 'out_for_delivery'];
const PENDING_STATUSES = ['processing', 'pending', 'in_progress'];
const NANO_ID_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function generateNanoId(length = 8) {
  const bytes = crypto.randomBytes(length);
  let id = '';
  for (let i = 0; i < length; i += 1) {
    id += NANO_ID_ALPHABET[bytes[i] % NANO_ID_ALPHABET.length];
  }
  return id;
}

function normalizeStatusForStorage(status) {
  if (!status) return status;
  const s = String(status).trim().toLowerCase();
  if (s === 'pending') return 'processing';
  if (s === 'out for delivery') return 'out_for_delivery';
  return s;
}

function normalizeStatusForResponse(status) {
  if (!status) return status;
  return status === 'processing' ? 'pending' : status;
}

function isPendingStatus(status) {
  return PENDING_STATUSES.includes(normalizeStatusForStorage(status));
}

function lineStockChange(item) {
  return lineStockUnits(item);
}

function isVariableUppItem(item) {
  return Number(item?.box_quantity) === 0;
}

function totalsFromScannedBreakup(breakup) {
  let boxes = 0;
  let pieces = 0;
  for (const row of breakup || []) {
    const upp = Number(row?.upp) || 0;
    const b = Number(row?.boxes) || 0;
    if (upp <= 0 || b <= 0) continue;
    boxes += b;
    pieces += b * upp;
  }
  return { boxes, pieces };
}

function inventoryCheck(dbProducts, products) {
  dbProducts.forEach((dbProduct) => {
    const sameItems = products.filter((p) => p.id === dbProduct.id);
    if (sameItems.length === 0) throw new ServerError('NOT_FOUND', 'Product not found');

    const need = sameItems.reduce((acc, item) => acc + lineStockChange(item), 0);
    const available = Number(dbProduct.stock) - (Number(dbProduct.booked) || 0);

    if (need > available) {
      throw new ServerError('ERROR', `Product '${dbProduct.name}' out of stock. you requested total ${need} but only ${available} is available`, {
        product: { id: dbProduct.id, name: dbProduct.name, stock: dbProduct.stock, booked: dbProduct.booked, available, requested_quantity: need },
      });
    }
  });
}

function sanitizeProducts(products = []) {
  return products.map((product) => ({
    id: product.id,
    barcode_id: product.barcode_id || null,
    box: Number(product.box) || 0,
    box_quantity: Number(product.box_quantity) || 0,
    rate: Number(product.rate || product.price) || 0,
    scanned_quantity: Number(product.scanned_quantity) || 0,
    discount: Number(product.discount) || 0,
    remark: product.remark || '',
  }));
}

function sanitizeAdditionalCharges(additional_charges = []) {
  if (!Array.isArray(additional_charges)) return [];
  return additional_charges.map((charge) => ({
    name: charge?.name || '',
    amount: Number(charge?.amount) || 0,
  }));
}

function calculateOrderItems(products) {
  return products.map((product) => {
    const box = Number(product.box) || 0;
    const box_quantity = Number(product.box_quantity) || 0;
    const total_quantity = box * box_quantity;
    const rate = Number(product.rate) || 0;
    const lineTotal = (rate - ((rate * product.discount) / 100)) * total_quantity;
    const scannedQuantity = Math.max(0, Math.min(Number(product.scanned_quantity) || 0, total_quantity));
    return {
      product_id: product.id,
      barcode_id: product.barcode_id || null,
      box,
      box_quantity,
      total_quantity,
      rate,
      scanned_quantity: scannedQuantity,
      discount: product.discount,
      total: lineTotal,
      remark: product.remark,
    };
  });
}

function orderTaxIsFlatAmount(order) {
  return String(order?.from ?? order?.['from'] ?? '').toLowerCase() === 'ecommerce';
}

function calculateOrderTotals(
  transactionItems,
  discount,
  cash_discount,
  tax,
  additional_charges,
  { taxAsAmount = false, taxInclusive = false } = {},
) {
  const subTotal = transactionItems.reduce((acc, item) => acc + item.total, 0);

  let total = subTotal - (subTotal * (discount / 100)) - cash_discount;
  if (!taxInclusive) {
    if (taxAsAmount) {
      total += Number(tax) || 0;
    } else {
      total += ((total * tax) / 100);
    }
  }
  total += additional_charges.reduce((acc, item) => acc + item.amount, 0);

  return { subTotal, total };
}

async function insertOrderItems(db, order_id, orderItems) {
  const orderItemColumnsList = await db.queryAll(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'order_items'
  `);
  const orderItemColumns = new Set(orderItemColumnsList.map((row) => row.column_name));
  const hasScannedQuantity = orderItemColumns.has('scanned_quantity');

  const pm = Database.parameter();

  const orderItemsValues = orderItems.map((item) => `(
      ${pm.i(order_id)},
      ${pm.i(item.product_id)},
      ${pm.i(item.barcode_id)},
      ${pm.i(item.box)}::numeric,
      ${pm.i(item.box_quantity)}::numeric,
      ${pm.i(item.total_quantity)}::numeric,
      ${pm.i(item.rate)}::numeric,
      ${hasScannedQuantity ? `${pm.i(Number(item.scanned_quantity) || 0)}::numeric,` : ''}
      ${pm.i(item.discount)}::numeric,
      ${pm.i(item.total)}::numeric,
      ${pm.i(item.remark)}
    )`);

  await db.queryAll(`
      INSERT INTO order_items (
        order_id, product_id, barcode_id, box, box_quantity, total_quantity, rate, ${hasScannedQuantity ? 'scanned_quantity,' : ''} discount, total, remark
      )
      VALUES ${orderItemsValues.join(',')}
    `, pm.values);
}

async function addPartyBalance(db, party_id, amount) {
  await db.query('UPDATE parties SET balance = balance + $1 WHERE id = $2', [amount, party_id]);
}

async function inventoryBookForOrder(db, order_id) {
  await db.query(`
    WITH agg AS (
      SELECT oi.product_id, SUM(${ORDER_BOOK_UNITS}) AS units
      FROM order_items oi
      WHERE oi.order_id = $1
      GROUP BY oi.product_id
    )
    INSERT INTO inventories (store_id, product_id, booked)
    SELECT o.store_id, a.product_id, a.units
    FROM agg a
    JOIN orders o ON o.id = $1
    ON CONFLICT (store_id, product_id) DO UPDATE
    SET booked = inventories.booked + EXCLUDED.booked
  `, [order_id]);
}

async function inventoryUnbookForOrder(db, order_id) {
  await db.query(`
    WITH agg AS (
      SELECT oi.product_id, SUM(${ORDER_BOOK_UNITS}) AS units
      FROM order_items oi
      WHERE oi.order_id = $1
      GROUP BY oi.product_id
    )
    UPDATE inventories i
    SET booked = GREATEST(i.booked - a.units, 0)
    FROM agg a
    WHERE i.store_id = (SELECT store_id FROM orders WHERE id = $1)
      AND i.product_id = a.product_id
  `, [order_id]);
}

/** Next root order number per store via store_serial_numbers (type=order). */
async function getNextRootOrderNumber(db, store_id) {
  return allocateOrderNumber(db, store_id);
}

exports.normalizeStatusForStorage = normalizeStatusForStorage;
exports.getNextRootOrderNumber = getNextRootOrderNumber;
exports.normalizeStatusForResponse = normalizeStatusForResponse;
exports.isPendingStatus = isPendingStatus;

exports.acceptOrder = async (db, order_id) => {
  const order = await db.queryOne('SELECT * FROM orders WHERE id = $1', [order_id]);
  if (!order) throw new ServerError('NOT_FOUND', 'Order not found');
  if (normalizeStatusForStorage(order.status) === 'merged' || order.merged_into_order_id) {
    throw new ServerError('ERROR', 'Cannot accept a merged order');
  }
  if (!isPendingStatus(order.status)) throw new ServerError('ERROR', 'Order is already confirmed');

  const orderItems = await db.queryAll('SELECT product_id, box, box_quantity, total_quantity FROM order_items WHERE order_id = $1', [order_id]);
  const productIds = orderItems.map((item) => item.product_id);

  if (productIds.length === 0) {
    throw new ServerError('ERROR', 'Order items not found');
  }

  const dbProducts = await db.queryAll(`
    SELECT
      p.*,
      psd.purchase_price,
      psd.purchase_fifo_rate,
      psd.price,
      psd.wholes_saller_price,
      psd.retailer_price,
      psd.resailer_price,
      COALESCE(i.stock, 0) AS stock,
      COALESCE(i.booked, 0) AS booked
    FROM products p
    INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $1 AND psd.is_active = true
    LEFT JOIN inventories i ON i.product_id = p.id AND i.store_id = $1
    WHERE p.id = ANY($2)
  `, [order.store_id, productIds]);

  const checkLines = orderItems.map((item) => ({
    id: item.product_id,
    box: Number(item.box) || 0,
    box_quantity: Number(item.box_quantity) || 0,
    quantity: Number(item.total_quantity) || 0,
  }));

  const hasBoxLines = checkLines.some((line) => line.box > 0 && line.box_quantity > 0);
  if (hasBoxLines) {
    await assertBoxInventory(db, order.store_id, 'sale', checkLines);
  } else {
    inventoryCheck(dbProducts, checkLines);
  }

  await inventoryBookForOrder(db, order_id);

  await db.query('UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2', ['accept', order_id]);
};

exports.rejectOrder = async (db, order_id) => {
  const order = await db.queryOne('SELECT * FROM orders WHERE id = $1', [order_id]);
  if (!order) throw new ServerError('NOT_FOUND', 'Order not found');
  if (normalizeStatusForStorage(order.status) === 'merged' || order.merged_into_order_id) {
    throw new ServerError('ERROR', 'Cannot reject a merged order');
  }
  if (!isPendingStatus(order.status)) throw new ServerError('ERROR', 'Order is already confirmed');

  await db.query('UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2', ['reject', order_id]);
};

exports.updateOrder = async (db, order_id, data) => {
  const {
    date,
    party_id,
    products,
    discount,
    cash_discount,
    tax,
    remark,
    additional_charges,
    status,
  } = data;

  const order = await db.queryOne('SELECT * FROM orders WHERE id = $1', [order_id]);
  if (!order) throw new ServerError('NOT_FOUND', 'Order not found');

  const mergedAwayStatus = normalizeStatusForStorage(order.status) === 'merged';
  const mergedAwayRef = order.merged_into_order_id;
  if (mergedAwayStatus || mergedAwayRef) {
    throw new ServerError('ERROR', 'This order was merged into another and cannot be updated');
  }

  const existingStatus = normalizeStatusForStorage(order.status);
  const nextStatus = normalizeStatusForStorage(status || existingStatus);
  const nextPartyId = party_id || order.party_id;

  if (BOOKED_STATUSES.includes(existingStatus)) {
    await inventoryUnbookForOrder(db, order_id);
  }

  if (order.sale_bill) {
    await addPartyBalance(db, order.party_id, Number(order.total_amount) || 0);
  }

  await db.query('DELETE FROM order_items WHERE order_id = $1', [order_id]);

  const normalizedProducts = sanitizeProducts(products);
  const uniqueProductIds = [...new Set(normalizedProducts.map((product) => product.id))];

  const dbProducts = await db.queryAll(`
    SELECT
      p.*,
      psd.purchase_price,
      psd.purchase_fifo_rate,
      psd.price,
      psd.wholes_saller_price,
      psd.retailer_price,
      psd.resailer_price,
      COALESCE(i.stock, 0) AS stock,
      COALESCE(i.booked, 0) AS booked
    FROM products p
    INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $1 AND psd.is_active = true
    LEFT JOIN inventories i ON i.product_id = p.id AND i.store_id = $1
    WHERE p.id = ANY($2)
  `, [order.store_id, uniqueProductIds]);

  if (dbProducts.length !== uniqueProductIds.length) throw new ServerError('ERROR', 'Product not found');

  inventoryCheck(dbProducts, normalizedProducts.map((p) => ({
    id: p.id, box: p.box, box_quantity: p.box_quantity, quantity: p.box * p.box_quantity,
  })));

  const normalizedCharges = sanitizeAdditionalCharges(additional_charges);
  const orderItems = calculateOrderItems(normalizedProducts);
  const { subTotal, total } = calculateOrderTotals(orderItems, Number(discount) || 0, Number(cash_discount) || 0, Number(tax) || 0, normalizedCharges);

  const updatedOrder = await db.namedQueryOne(`
      UPDATE orders
      SET
        party_id = $party_id,
        date = COALESCE($date, date),
        subtotal = $subtotal,
        discount = $discount,
        cash_discount = $cash_discount,
        tax = $tax,
        total_amount = $total_amount,
        additional_charges = $additional_charges,
        remark = $remark,
        status = $status,
        type = 'sale',
        updated_at = NOW()
      WHERE id = $order_id
      RETURNING *
    `, {
    order_id,
    party_id: nextPartyId,
    date,
    subtotal: subTotal,
    discount: Number(discount) || 0,
    cash_discount: Number(cash_discount) || 0,
    tax: Number(tax) || 0,
    total_amount: total,
    additional_charges: normalizedCharges,
    remark: remark || '',
    status: nextStatus,
  });

  await insertOrderItems(db, order_id, orderItems);

  if (BOOKED_STATUSES.includes(nextStatus)) {
    await inventoryBookForOrder(db, order_id);
  }

  if (order.sale_bill) {
    await addPartyBalance(db, nextPartyId, -total);
  }

  return updatedOrder;
};

exports.updateOrderStatus = async (db, order_id, status) => {
  const order = await db.queryOne('SELECT * FROM orders WHERE id = $1', [order_id]);
  if (!order) throw new ServerError('NOT_FOUND', 'Order not found');

  if (normalizeStatusForStorage(order.status) === 'merged' || order.merged_into_order_id) {
    throw new ServerError('ERROR', 'Cannot change status of a merged order');
  }

  const currentStatus = normalizeStatusForStorage(order.status);
  const nextStatus = normalizeStatusForStorage(status);

  if (isPendingStatus(currentStatus) || currentStatus === 'reject') {
    throw new ServerError('ERROR', 'Cannot change status of a processing or rejected order. Accept it first.');
  }

  if (currentStatus === 'delivered') {
    throw new ServerError('ERROR', 'Cannot change status of a delivered order.');
  }

  if (currentStatus === 'cancelled') {
    throw new ServerError('ERROR', 'Cannot change status of a cancelled order.');
  }

  if (order.sale_bill && nextStatus === 'cancelled') {
    throw new ServerError('ERROR', 'Cannot cancel an order with a generated sale bill.');
  }

  if (!['out_for_delivery', 'delivered', 'cancelled'].includes(nextStatus)) {
    throw new ServerError('ERROR', 'Invalid status transition');
  }

  if (nextStatus === 'cancelled' && ['accept', 'out_for_delivery'].includes(currentStatus)) {
    await inventoryUnbookForOrder(db, order_id);
  }

  if (nextStatus === 'delivered' && ['accept', 'out_for_delivery'].includes(currentStatus)) {
    await inventoryUnbookForOrder(db, order_id);
  }

  await db.query('UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2', [nextStatus, order_id]);
};

function aggregateMergedLineItems(rawItems) {
  const map = new Map();
  for (const row of rawItems) {
    const pid = row.product_id;
    const box = Number(row.box) || 0;
    const box_quantity = Number(row.box_quantity) || 0;
    const qty = Number(row.quantity) || (box * box_quantity);
    const rate = Number(row.price) || 0;
    const discount = Number(row.discount) || 0;
    const lineTotal = row.total != null && row.total !== ''
      ? Number(row.total)
      : (rate - (rate * discount) / 100) * qty;
    if (!map.has(pid)) {
      map.set(pid, {
        product_id: pid, barcode_id: row.barcode_id, box, box_quantity, qtySum: 0, scannedQtySum: 0, priceQty: 0, discountQty: 0, totalSum: 0, remarks: [],
      });
    }
    const acc = map.get(pid);
    acc.qtySum += qty;
    acc.scannedQtySum += Number(row.scanned_quantity) || 0;
    acc.priceQty += rate * qty;
    acc.discountQty += discount * qty;
    acc.totalSum += lineTotal;
    const r = (row.remark || '').trim();
    if (r) acc.remarks.push(r);
  }
  return Array.from(map.values()).map((acc) => {
    const qty = acc.qtySum;
    const avgPrice = qty > 0 ? acc.priceQty / qty : 0;
    const avgDiscount = qty > 0 ? acc.discountQty / qty : 0;
    return {
      id: acc.product_id,
      barcode_id: acc.barcode_id,
      box: acc.box,
      box_quantity: acc.box_quantity,
      rate: avgPrice,
      price: avgPrice,
      quantity: qty,
      scanned_quantity: acc.scannedQtySum,
      discount: avgDiscount,
      remark: [...new Set(acc.remarks)].join('; '),
    };
  });
}

exports.mergeOrders = async (db, store_id, payload) => {
  const {
    order_ids: orderIdsInput,
    date,
    remark: remarkOverride,
    discount: discountOverride,
    cash_discount: cashDiscountOverride,
    tax: taxOverride,
    additional_charges: additionalChargesOverride,
    created_by,
    updated_by,
  } = payload;

  const uniqueIds = [...new Set(orderIdsInput)];
  if (uniqueIds.length < 2) {
    throw new ServerError('BAD_REQUEST', 'Select at least two orders to merge');
  }

  await db.query('SELECT id FROM stores WHERE id = $1 FOR UPDATE', [store_id]);

  await db.query(`
    SELECT id FROM orders
    WHERE id = ANY($1::uuid[]) AND store_id = $2
    FOR UPDATE
  `, [uniqueIds, store_id]);

  const orders = await db.queryAll(`
    SELECT * FROM orders
    WHERE id = ANY($1::uuid[]) AND store_id = $2
    ORDER BY date ASC NULLS LAST, created_at ASC
  `, [uniqueIds, store_id]);

  if (orders.length !== uniqueIds.length) {
    throw new ServerError('NOT_FOUND', 'One or more orders were not found for this store');
  }

  const partyId = orders[0].party_id;
  if (!partyId || orders.some((o) => o.party_id !== partyId)) {
    throw new ServerError('BAD_REQUEST', 'All orders must belong to the same customer (party)');
  }

  if (orders.some((o) => o.sale_bill)) {
    throw new ServerError('BAD_REQUEST', 'Cannot merge orders that already have a sale bill');
  }

  if (orders.some((o) => o.merged_into_order_id)) {
    throw new ServerError('BAD_REQUEST', 'Cannot merge an order that was already merged into another');
  }

  const status0 = normalizeStatusForStorage(orders[0].status);
  if (orders.some((o) => normalizeStatusForStorage(o.status) !== status0)) {
    throw new ServerError('BAD_REQUEST', 'All orders must have the same status');
  }

  const blockedMergeStatuses = ['reject', 'cancelled', 'merged', 'delivered'];
  if (blockedMergeStatuses.includes(status0)) {
    throw new ServerError('BAD_REQUEST', 'Cannot merge orders in this status');
  }

  const itemDiscountExpr = 'COALESCE(oi.discount, 0)';
  const itemTotalExpr = 'COALESCE(oi.total, oi.rate * oi.total_quantity)';
  const itemRemarkExpr = 'COALESCE(oi.remark, \'\')';

  const rawItems = await db.queryAll(`
    SELECT
      oi.product_id,
      oi.barcode_id,
      oi.box,
      oi.box_quantity,
      oi.total_quantity AS quantity,
      COALESCE(oi.scanned_quantity, 0) AS scanned_quantity,
      oi.rate AS price,
      ${itemDiscountExpr} AS discount,
      ${itemTotalExpr} AS total,
      ${itemRemarkExpr} AS remark
    FROM order_items oi
    WHERE oi.order_id = ANY($1::uuid[])
  `, [uniqueIds]);

  if (rawItems.length === 0) {
    throw new ServerError('BAD_REQUEST', 'Selected orders have no line items');
  }

  const aggregatedProducts = aggregateMergedLineItems(rawItems);
  const normalizedProducts = sanitizeProducts(aggregatedProducts);

  const primary = orders[0];
  const effDiscount = discountOverride !== undefined && discountOverride !== null
    ? Number(discountOverride)
    : Number(primary.discount) || 0;
  const effCashDiscount = cashDiscountOverride !== undefined && cashDiscountOverride !== null
    ? Number(cashDiscountOverride)
    : Number(primary.cash_discount) || 0;
  const effTax = taxOverride !== undefined && taxOverride !== null
    ? Number(taxOverride)
    : Number(primary.tax) || 0;
  const effCharges = additionalChargesOverride !== undefined
    ? sanitizeAdditionalCharges(additionalChargesOverride)
    : sanitizeAdditionalCharges(primary.additional_charges || []);

  const sourceLabels = orders.map((o) => o.order_number || o.id).join(', ');
  const mergedRemark = (remarkOverride !== undefined && remarkOverride !== null)
    ? String(remarkOverride)
    : [primary.remark || '', `Merged from: ${sourceLabels}`].filter(Boolean).join('\n');

  for (const o of orders) {
    if (BOOKED_STATUSES.includes(normalizeStatusForStorage(o.status))) {
      await inventoryUnbookForOrder(db, o.id);
    }
  }

  const uniqueProductIds = [...new Set(normalizedProducts.map((p) => p.id))];
  const dbProducts = await db.queryAll(`
    SELECT
      p.*,
      psd.purchase_price,
      psd.purchase_fifo_rate,
      psd.price,
      psd.wholes_saller_price,
      psd.retailer_price,
      psd.resailer_price,
      COALESCE(i.stock, 0) AS stock,
      COALESCE(i.booked, 0) AS booked
    FROM products p
    INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $1 AND psd.is_active = true
    LEFT JOIN inventories i ON i.product_id = p.id AND i.store_id = $1
    WHERE p.id = ANY($2)
  `, [store_id, uniqueProductIds]);

  if (dbProducts.length !== uniqueProductIds.length) {
    throw new ServerError('ERROR', 'Product not found');
  }

  if (BOOKED_STATUSES.includes(status0)) {
    inventoryCheck(dbProducts, normalizedProducts.map((p) => ({
      id: p.id, box: p.box, box_quantity: p.box_quantity, quantity: p.box * p.box_quantity,
    })));
  }

  const orderItems = calculateOrderItems(normalizedProducts);
  const { subTotal, total } = calculateOrderTotals(
    orderItems,
    effDiscount,
    effCashDiscount,
    effTax,
    effCharges,
  );

  const orderDate = date ? new Date(date).toISOString() : (primary.date || primary.created_at);

  const order_number = await getNextRootOrderNumber(db, store_id);

  const newOrder = await db.namedQueryOne(`
    INSERT INTO orders (
      order_number,
      store_id,
      party_id,
      user_id,
      payment_method,
      date,
      subtotal,
      discount,
      cash_discount,
      tax,
      total_amount,
      additional_charges,
      remark,
      status,
      type,
      "from",
      sale_bill,
      created_by,
      updated_by
    )
    VALUES (
      $order_number,
      $store_id,
      $party_id,
      $user_id,
      $payment_method,
      $date,
      $subtotal,
      $discount,
      $cash_discount,
      $tax,
      $total_amount,
      $additional_charges,
      $remark,
      $status,
      'sale',
      'web',
      false,
      $created_by,
      $updated_by
    )
    RETURNING *
  `, {
    order_number,
    store_id,
    party_id: partyId,
    user_id: primary.user_id || null,
    payment_method: primary.payment_method || 'cash',
    date: orderDate,
    subtotal: subTotal,
    discount: effDiscount,
    cash_discount: effCashDiscount,
    tax: effTax,
    total_amount: total,
    additional_charges: effCharges,
    remark: mergedRemark,
    status: status0,
    created_by: created_by || primary.created_by || null,
    updated_by: updated_by || primary.updated_by || null,
  });

  await insertOrderItems(db, newOrder.id, orderItems);

  if (BOOKED_STATUSES.includes(status0)) {
    await inventoryBookForOrder(db, newOrder.id);
  }

  await db.query(`
    UPDATE orders
    SET
      merged_into_order_id = $1,
      status = 'merged',
      updated_at = NOW(),
      updated_by = $2
    WHERE id = ANY($3::uuid[])
  `, [newOrder.id, updated_by || created_by || null, uniqueIds]);

  return newOrder;
};

/** After partial bill: original order shows only billed lines; qty = scanned qty. */
async function syncOriginalOrderToBilledItems(db, orderId, scannedItems, billSubtotal, billTotal, {
  hasScannedBox,
  hasScannedBreakup,
}) {
  const billedProductIds = scannedItems.map((i) => i.product_id);

  await db.query(
    `DELETE FROM order_items WHERE order_id = $1 AND NOT (product_id = ANY($2::uuid[]))`,
    [orderId, billedProductIds],
  );

  for (const item of scannedItems) {
    const boxQty = Number(item.box_quantity) || 0;
    const pieces = Number(item.scanned_quantity) || Number(item.quantity) || 0;
    const boxes = isVariableUppItem(item)
      ? (Number(item.scanned_box) || pieces || 0)
      : (boxQty > 0
        ? (Number(item.scanned_box) || (pieces / boxQty))
        : (Number(item.scanned_box) || Number(item.box) || 0));
    const rate = Number(item.price) || 0;
    const discount = Number(item.discount) || 0;
    const lineTotal = (rate - (rate * discount) / 100) * pieces;

    const sets = [
      'box = $1',
      'total_quantity = $2',
      'total = $3',
      'scanned_quantity = $2',
    ];
    const vals = [boxes, pieces, lineTotal];
    let paramIdx = vals.length;

    if (hasScannedBox) {
      paramIdx += 1;
      vals.push(boxes);
      sets.push(`scanned_box = $${paramIdx}`);
    }
    if (hasScannedBreakup && Array.isArray(item.scanned_breakup)) {
      paramIdx += 1;
      vals.push(JSON.stringify(item.scanned_breakup));
      sets.push(`scanned_breakup = $${paramIdx}::jsonb`);
    }

    paramIdx += 1;
    vals.push(orderId);
    const orderIdParam = paramIdx;
    paramIdx += 1;
    vals.push(item.product_id);
    const productIdParam = paramIdx;

    await db.query(
      `UPDATE order_items SET ${sets.join(', ')} WHERE order_id = $${orderIdParam} AND product_id = $${productIdParam}`,
      vals,
    );
  }

  await db.query(
    `UPDATE orders SET subtotal = $1, total_amount = $2, updated_at = NOW() WHERE id = $3`,
    [billSubtotal, billTotal, orderId],
  );
}

exports.generateSaleBill = async (db, order, generatedBy, billOverride = null) => {
  if (order.sale_bill) throw new ServerError('ERROR', 'Sale bill has already been generated for this order');

  const orderStatus = normalizeStatusForStorage(order.status);
  if (['processing', 'pending', 'in_progress', 'reject', 'cancelled', 'merged'].includes(orderStatus)) {
    throw new ServerError('ERROR', 'Sale bill cannot be generated for this order status');
  }

  if (order.merged_into_order_id) {
    throw new ServerError('ERROR', 'Sale bill cannot be generated for an order that was merged into another');
  }

  const orderItemColumnsList = await db.queryAll(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'order_items'
  `);
  const orderItemColumns = new Set(orderItemColumnsList.map((row) => row.column_name));

  const hasItemColumn = (column) => orderItemColumns.has(column);
  const itemDiscountExpr = hasItemColumn('discount') ? 'COALESCE(discount, 0)' : '0::numeric';
  const itemTotalExpr = hasItemColumn('total') ? 'COALESCE(total, rate * total_quantity)' : '(rate * total_quantity)';
  const itemRemarkExpr = hasItemColumn('remark') ? 'remark' : "''::text";
  const itemScannedQuantityExpr = hasItemColumn('scanned_quantity') ? 'COALESCE(scanned_quantity, 0)' : '0::numeric';

  if (!hasItemColumn('scanned_quantity')) {
    throw new ServerError('ERROR', 'Sale bill cannot be generated until all items are scanned');
  }

  const hasScannedBox = hasItemColumn('scanned_box');
  const itemScannedBoxExpr = hasScannedBox ? 'COALESCE(scanned_box, 0)' : '0::numeric';
  const hasScannedBreakup = hasItemColumn('scanned_breakup');
  const itemScannedBreakupExpr = hasScannedBreakup ? "COALESCE(scanned_breakup, '[]'::jsonb)" : "'[]'::jsonb";

  const orderItems = await db.queryAll(`
    SELECT
      product_id,
      barcode_id,
      box,
      box_quantity,
      total_quantity AS quantity,
      rate AS price,
      ${itemScannedQuantityExpr} AS scanned_quantity,
      ${itemScannedBoxExpr} AS scanned_box,
      ${itemScannedBreakupExpr} AS scanned_breakup,
      ${itemDiscountExpr} AS discount,
      ${itemTotalExpr} AS total,
      ${itemRemarkExpr} AS remark
    FROM order_items
    WHERE order_id = $1
  `, [order.id]);

  if (orderItems.length === 0) {
    throw new ServerError('ERROR', 'Order has no items');
  }

  const split = orderItems.reduce(
    (acc, item) => {
      const orderedBoxes = Number(item.box) || 0;
      const boxQty = Number(item.box_quantity) || 0;
      const orderedPieces = Number(item.quantity) || 0;
      const breakup = Array.isArray(item.scanned_breakup) ? item.scanned_breakup : [];
      const breakupTotals = totalsFromScannedBreakup(breakup);
      const scannedBoxes0 = Number(item.scanned_box) || breakupTotals.boxes || 0;
      const scannedPieces = Number(item.scanned_quantity) || breakupTotals.pieces || 0;
      const useBoxScan = boxQty === 0 || breakup.length > 0 || scannedBoxes0 > 0;

      if (useBoxScan) {
        if (boxQty === 0) {
          const orderedQty = orderedPieces > 0 ? orderedPieces : orderedBoxes;
          // Link / variable UPP: scans are stored in scanned_box (box units), not always scanned_quantity.
          const effectiveScanned = scannedBoxes0 > 0 ? scannedBoxes0 : scannedPieces;
          if (effectiveScanned > 0) {
            acc.scanned.push({
              ...item,
              box: effectiveScanned,
              quantity: effectiveScanned,
              scanned_box: effectiveScanned,
              scanned_quantity: effectiveScanned,
              scanned_breakup: breakup,
            });
          }
          const remainingPieces = Math.max(0, orderedQty - effectiveScanned);
          if (remainingPieces > 0) {
            acc.remaining.push({
              ...item,
              box: remainingPieces,
              quantity: remainingPieces,
              scanned_box: 0,
              scanned_quantity: 0,
              scanned_breakup: [],
            });
          }
          return acc;
        }

        const remainingBoxes = Math.max(0, orderedBoxes - scannedBoxes0);
        if (scannedBoxes0 > 0) {
          acc.scanned.push({
            ...item,
            box: scannedBoxes0,
            quantity: scannedPieces,
            scanned_box: scannedBoxes0,
            scanned_quantity: scannedPieces,
            scanned_breakup: breakup,
          });
        }
        if (remainingBoxes > 0) {
          acc.remaining.push({
            ...item,
            box: remainingBoxes,
            quantity: boxQty > 0 ? remainingBoxes * boxQty : 0,
            scanned_box: 0,
            scanned_quantity: 0,
            scanned_breakup: [],
          });
        }
        return acc;
      }

      const remainingPieces = Math.max(0, orderedPieces - scannedPieces);
      const scannedBoxesCalc = boxQty > 0 ? scannedPieces / boxQty : 0;
      const remainingBoxes = boxQty > 0 ? remainingPieces / boxQty : 0;
      if (scannedPieces > 0) {
        acc.scanned.push({
          ...item,
          box: scannedBoxesCalc,
          quantity: scannedPieces,
          scanned_box: scannedBoxesCalc,
          scanned_quantity: scannedPieces,
        });
      }
      if (remainingPieces > 0) {
        acc.remaining.push({
          ...item,
          box: remainingBoxes,
          quantity: remainingPieces,
          scanned_box: 0,
          scanned_quantity: 0,
          scanned_breakup: [],
        });
      }
      return acc;
    },
    { scanned: [], remaining: [] },
  );

  if (split.scanned.length === 0) {
    throw new ServerError('ERROR', 'No scanned items found to generate sale bill');
  }

  // Replace orderItems with scanned-only for bill generation below.
  const remainingItems = split.remaining;
  const scannedOrderItems = split.scanned;
  orderItems.length = 0;
  orderItems.push(...scannedOrderItems);

  await inventoryUnbookForOrder(db, order.id);

  const transactionColumnsList = await db.queryAll(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'transactions'
  `);
  const transactionColumns = new Set(transactionColumnsList.map((row) => row.column_name));
  const hasTransactionMeta = transactionColumns.has('meta');

  let billSubtotal = Number(
    orderItems.reduce((sum, item) => {
      const pieces = Number(item.scanned_quantity) || Number(item.quantity) || 0;
      const rate = Number(item.price) || 0;
      const discount = Number(item.discount) || 0;
      return sum + ((rate - (rate * discount) / 100) * pieces);
    }, 0).toFixed(2),
  ) || (Number(order.subtotal) || 0);
  let billTotal = Number(order.total_amount) || 0;
  const taxAsFlatAmount = orderTaxIsFlatAmount(order);

  if (!taxAsFlatAmount) {
    const orderCharges = Array.isArray(order.additional_charges) ? order.additional_charges : [];
    const billedLineItems = orderItems.map((item) => {
      const pieces = Number(item.scanned_quantity) || Number(item.quantity) || 0;
      const rate = Number(item.price) || 0;

      const lineDiscount = Number(item.discount) || 0;
      return { total: (rate - (rate * lineDiscount) / 100) * pieces };
    });
    const billedTotals = calculateOrderTotals(
      billedLineItems,
      Number(order.discount) || 0,
      Number(order.cash_discount) || 0,
      Number(order.tax) || 0,
      orderCharges,
    );
    billSubtotal = billedTotals.subTotal > 0 ? billedTotals.subTotal : billSubtotal;
    billTotal = billedTotals.total > 0 ? billedTotals.total : billTotal;
  }

  let transaction;

  if (billOverride?.products?.length) {
    const tx = await TransactionService.createTransaction(db, order.store_id, {
      type: 'sale',
      date: billOverride.date || new Date().toISOString(),
      party_id: billOverride.party_id || order.party_id,
      products: billOverride.products,
      discount: billOverride.discount ?? (Number(order.discount) || 0),
      cash_discount: billOverride.cash_discount ?? (Number(order.cash_discount) || 0),
      tax: billOverride.tax ?? (Number(order.tax) || 0),
      taxAsAmount: taxAsFlatAmount,
      taxInclusive: taxAsFlatAmount,
      remark: billOverride.remark ?? order.remark ?? '',
      additional_charges: billOverride.additional_charges
        ?? (Array.isArray(order.additional_charges) ? order.additional_charges : []),
      created_by: generatedBy || order.created_by || order.user_id,
      updated_by: generatedBy || order.updated_by || order.user_id,
      scanned_by: billOverride.scanned_by || null,
    });
    transaction = { id: tx.id };
    billSubtotal = Number(tx.sub_total) || billSubtotal;
    billTotal = Number(tx.total) || billTotal;
    if (hasTransactionMeta) {
      await db.query(
        `UPDATE transactions SET meta = COALESCE(meta, '{}'::jsonb) || $2::jsonb WHERE id = $1`,
        [tx.id, JSON.stringify({ order_id: order.id })],
      );
    }
  } else {
    const legacySerial = await allocateEcommerceSerial(db, order.store_id, 'sale');

    const legacyTransaction = await db.namedQueryOne(`
    INSERT INTO transactions
      (transaction_number, serial_number, store_id, type, date, party_id, sub_total, cash_discount, discount, tax, total, remark,
       additional_charges, created_by, updated_by${hasTransactionMeta ? ', meta' : ''})
    VALUES
      (
        $transaction_number,
        $serial_number,
        $store_id,
        'sale',
        $date,
        $party_id,
        $sub_total,
        $cash_discount,
        $discount,
        $tax,
        $total,
        $remark,
        $additional_charges,
        $created_by,
        $updated_by${hasTransactionMeta ? ', $meta' : ''}
      )
    RETURNING id
  `, {
      transaction_number: generateNanoId(8),
      serial_number: legacySerial,
      store_id: order.store_id,
      date: new Date().toISOString(),
      party_id: order.party_id,
      sub_total: billSubtotal,
      cash_discount: Number(order.cash_discount) || 0,
      discount: Number(order.discount) || 0,
      // Ecommerce: order.tax is flat GST amount (can be >999.99). transactions.tax must
      // accept amounts (see migration widen_transactions_tax). Round to 2dp for insert.
      tax: Number((Number(order.tax) || 0).toFixed(2)),
      total: billTotal > 0 ? billTotal : (Number(order.total_amount) || 0),
      remark: order.remark || '',
      additional_charges: Array.isArray(order.additional_charges) ? order.additional_charges : [],
      created_by: generatedBy || order.created_by || order.user_id,
      updated_by: generatedBy || order.updated_by || order.user_id,
      meta: hasTransactionMeta
        ? {
            order_id: order.id,
            ...(taxAsFlatAmount
              ? { tax_as_amount: true, tax_amount: Number((Number(order.tax) || 0).toFixed(2)) }
              : {}),
          }
        : undefined,
    });
    transaction = legacyTransaction;

    const productIds = [...new Set(orderItems.map((i) => i.product_id))];
    const fifoRows = await db.queryAll(`
    SELECT product_id, purchase_fifo_rate, purchase_price
    FROM product_store_details
    WHERE store_id = $1 AND product_id = ANY($2::uuid[]) AND is_active = true
  `, [order.store_id, productIds]);
    const fifoMap = new Map(fifoRows.map((r) => [
      r.product_id,
      Number(r.purchase_fifo_rate ?? r.purchase_price) || 0,
    ]));

    const pm = Database.parameter();
    const values = [];
    for (const item of orderItems) {

      const discount = Number(item.discount) || 0;
      const fifo = fifoMap.get(item.product_id) || 0;



      const rate = Number(item.price) || 0;

      const remark = item.remark || '';

      const orderBoxQty = Number(item.box_quantity) || 0;
      const totalPieces = Number(item.scanned_quantity) || 0;
      const breakup = Array.isArray(item.scanned_breakup) ? item.scanned_breakup : [];

      // Per-scan UPP lines (variable UPP or mixed barcode scans stored in breakup).
      if (breakup.length > 0) {
        for (const row of breakup) {
          const upp = Number(row?.upp) || 0;
          const boxes = Number(row?.boxes) || 0;
          if (upp <= 0 || boxes <= 0) continue;
          const pieces = boxes * upp;
          const lineGross = rate * pieces;
          const lineTotal = Number((lineGross - (lineGross * discount / 100)).toFixed(2));
        values.push(`(
          ${pm.i(transaction.id)},
          ${pm.i(item.product_id)},
          ${pm.i(item.barcode_id || null)},
          ${pm.i(boxes)}::numeric,
          ${pm.i(upp)}::numeric,
          ${pm.i(pieces)}::numeric,
          ${pm.i(rate)}::numeric,
          ${pm.i(discount)}::numeric,
          ${pm.i(lineTotal)}::numeric,
          ${pm.i(fifo)}::numeric,
          ${pm.i(remark)}
        )`);
        }
        continue;
      }

      if (orderBoxQty === 0) {
        if (totalPieces <= 0) continue;
        const lineGross = rate * totalPieces;
        const lineTotal = Number((lineGross - (lineGross * discount / 100)).toFixed(2));
        values.push(`(
        ${pm.i(transaction.id)},
        ${pm.i(item.product_id)},
        ${pm.i(item.barcode_id || null)},
        ${pm.i(totalPieces)}::numeric,
        ${pm.i(0)}::numeric,
        ${pm.i(totalPieces)}::numeric,
        ${pm.i(rate)}::numeric,
        ${pm.i(discount)}::numeric,
        ${pm.i(lineTotal)}::numeric,
        ${pm.i(fifo)}::numeric,
        ${pm.i(remark)}
      )`);
        continue;
      }

      // Fixed UPP, single UPP only: one line.
      const billBoxes = totalPieces / orderBoxQty;
      const lineGross = rate * totalPieces;
      const lineTotal = Number((lineGross - (lineGross * discount / 100)).toFixed(2));
      const billBoxQty = orderBoxQty;
      values.push(`(
      ${pm.i(transaction.id)},
      ${pm.i(item.product_id)},
      ${pm.i(item.barcode_id || null)},
      ${pm.i(billBoxes)}::numeric,
      ${pm.i(billBoxQty)}::numeric,
      ${pm.i(totalPieces)}::numeric,
      ${pm.i(rate)}::numeric,
      ${pm.i(discount)}::numeric,
      ${pm.i(lineTotal)}::numeric,
      ${pm.i(fifo)}::numeric,
      ${pm.i(remark)}
    )`);
    }

    if (values.length === 0) {
      throw new ServerError('ERROR', 'No bill lines could be built from scanned items');
    }

    await db.queryAll(`
    INSERT INTO transaction_items (
      transaction_id, product_id, barcode_id,
      box, box_quantity, total_quantity,
      rate, discount, total, purchase_fifo_rate, remark
    )
    VALUES ${values.join(',')}
  `, pm.values);

    const skipPartyBalance = order.from === 'ecommerce';
    if (!skipPartyBalance) {
      await addPartyBalance(db, order.party_id, -(billTotal > 0 ? billTotal : (Number(order.total_amount) || 0)));
    }
    await TransactionService.inventoryOutForTransaction(db, transaction.id);

    const storeSetting = await db.queryOne('SELECT bill_verify_mode FROM stores WHERE id = $1', [order.store_id]);
    if (storeSetting?.bill_verify_mode === 'auto') {
      await verifyAllBillItems(db, transaction.id);
      const autoVerifiedAt = new Date().toISOString();
      const verifiedBy = generatedBy || order.created_by || order.user_id;
      await db.query(`
        UPDATE transactions
        SET
          bill_verified_at = $1,
          bill_verified_by = $2,
          bill_verify_mode = $3,
          updated_at = NOW(),
          updated_by = $2
        WHERE id = $4
      `, [autoVerifiedAt, verifiedBy, BILL_VERIFY_MODE.DIRECT, transaction.id]);

      await addPartyBalance(db, order.party_id, -(billTotal > 0 ? billTotal : (Number(order.total_amount) || 0)));
    }
  }

  await db.query(
    'UPDATE orders SET sale_bill = true, transaction_id = $1, updated_at = NOW(), updated_by = $3 WHERE id = $2',
    [transaction.id, order.id, generatedBy || null],
  );

  let remainingOrder = null;
  if (Array.isArray(remainingItems) && remainingItems.length > 0) {
    // Ensure we always create split orders as N.1, N.2 ... (never N.1.1).
    const rawBase = String(order.order_number || '').trim();
    const base = rawBase.split('.')[0] || rawBase;
    const prefix = `${base}.`;
    const rows = await db.queryAll(
      `SELECT order_number FROM orders WHERE store_id = $1 AND order_number::text LIKE $2`,
      [order.store_id, `${prefix}%`],
    );
    let maxSuffix = 0;
    for (const r of rows) {
      const v = String(r?.order_number || '');
      if (!v.startsWith(prefix)) continue;
      const n = Number.parseInt(v.slice(prefix.length), 10);
      if (Number.isFinite(n) && n > maxSuffix) maxSuffix = n;
    }
    const nextOrderNumber = `${base}.${maxSuffix + 1}`;

    const remainingOrderItems = remainingItems.map((it) => {
      const boxQty = Number(it.box_quantity) || 0;
      const boxes = Number(it.box) || 0;
      const pieces = Number(it.quantity) || (boxQty > 0 ? boxes * boxQty : boxes);
      const rate = Number(it.price) || 0;
      const discount = Number(it.discount) || 0;
      const lineTotal = (rate - (rate * discount) / 100) * pieces;
      return {
        product_id: it.product_id,
        barcode_id: it.barcode_id || null,
        box: boxes,
        box_quantity: boxQty,
        total_quantity: pieces,
        rate,
        scanned_quantity: 0,
        discount,
        total: lineTotal,
        remark: it.remark || '',
      };
    }).filter((x) => (
      isVariableUppItem(x)
        ? (Number(x.box) || 0) > 0
        : ((Number(x.total_quantity) || 0) > 0 || (Number(x.box) || 0) > 0)
    ));

    if (remainingOrderItems.length === 0) {
      // nothing left to split (e.g. variable UPP billed by boxes only)
    } else {
      const orderCharges = Array.isArray(order.additional_charges) ? order.additional_charges : [];
      const remSub = remainingOrderItems.reduce((acc, item) => acc + Number(item.total) || 0, 0);
      const remTax = taxAsFlatAmount && Number(order.subtotal) > 0
        ? Number(((Number(order.tax) || 0) * remSub / Number(order.subtotal)).toFixed(2))
        : Number(order.tax) || 0;
      const { subTotal: remSubFinal, total: remTotal } = calculateOrderTotals(
        remainingOrderItems,
        Number(order.discount) || 0,
        Number(order.cash_discount) || 0,
        remTax,
        orderCharges,
        { taxAsAmount: taxAsFlatAmount, taxInclusive: taxAsFlatAmount },
      );

      const remainingOrderStatus = orderStatus === 'out_for_delivery' ? 'accept' : orderStatus;

      remainingOrder = await db.namedQueryOne(`
      INSERT INTO orders (
        order_number,
        store_id,
        party_id,
        user_id,
        payment_method,
        date,
        subtotal,
        discount,
        cash_discount,
        tax,
        total_amount,
        additional_charges,
        remark,
        status,
        type,
        "from",
        sale_bill,
        created_by,
        updated_by
      )
      VALUES (
        $order_number,
        $store_id,
        $party_id,
        $user_id,
        $payment_method,
        $date,
        $subtotal,
        $discount,
        $cash_discount,
        $tax,
        $total_amount,
        $additional_charges,
        $remark,
        $status,
        $type,
        $from,
        false,
        $created_by,
        $updated_by
      )
      RETURNING id, order_number
    `, {
        order_number: nextOrderNumber,
        store_id: order.store_id,
        party_id: order.party_id,
        user_id: order.user_id || null,
        payment_method: order.payment_method || 'cash',
        date: order.date || new Date().toISOString(),
        subtotal: remSubFinal,
        discount: Number(order.discount) || 0,
        cash_discount: Number(order.cash_discount) || 0,
        tax: remTax,
        total_amount: remTotal,
        additional_charges: Array.isArray(order.additional_charges) ? order.additional_charges : [],
        remark: `Remaining from order ${rawBase}`,
        status: remainingOrderStatus,
        type: order.type || 'sale',
        from: order.from || 'web',
        created_by: generatedBy || null,
        updated_by: generatedBy || null,
      });

      await insertOrderItems(db, remainingOrder.id, remainingOrderItems);
      if (BOOKED_STATUSES.includes(remainingOrderStatus)) {
        await inventoryBookForOrder(db, remainingOrder.id);
      }
    }
  }

  await syncOriginalOrderToBilledItems(
    db,
    order.id,
    scannedOrderItems,
    billSubtotal,
    billTotal > 0 ? billTotal : (Number(order.total_amount) || 0),
    { hasScannedBox, hasScannedBreakup },
  );

  await db.query(
    `UPDATE orders
     SET status = 'accept', updated_at = NOW(), updated_by = $2
     WHERE id = $1`,
    [order.id, generatedBy || null],
  );

  const billCharges = billOverride?.additional_charges !== undefined
    ? sanitizeAdditionalCharges(billOverride.additional_charges)
    : sanitizeAdditionalCharges(order.additional_charges || []);

  await syncBillCharges(db, {
    storeId: order.store_id,
    transactionId: transaction.id,
    billType: 'sale',
    charges: billCharges,
    tax: billOverride?.tax ?? order.tax,
    userId: generatedBy || null,
  });

  return {
    transaction_id: transaction.id,
    remaining_order: remainingOrder ? { id: remainingOrder.id, order_number: remainingOrder.order_number } : null,
  };
};

async function markOrderItemsFullyScanned(db, order_id) {
  const columns = await db.queryAll(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'order_items'
  `);
  const columnSet = new Set(columns.map((row) => row.column_name));

  if (!columnSet.has('scanned_quantity')) return;

  if (columnSet.has('scanned_box')) {
    await db.query(`
      UPDATE order_items
      SET
        scanned_quantity = total_quantity,
        scanned_box = box,
        updated_at = NOW()
      WHERE order_id = $1
    `, [order_id]);
    return;
  }

  await db.query(`
    UPDATE order_items
    SET scanned_quantity = total_quantity, updated_at = NOW()
    WHERE order_id = $1
  `, [order_id]);
}

exports.prepareEcommerceOrderForSaleBill = async (db, order_id) => {
  await markOrderItemsFullyScanned(db, order_id);
  await exports.acceptOrder(db, order_id);
};

exports.completeEcommerceOrder = async (db, order_id) => {
  await exports.prepareEcommerceOrderForSaleBill(db, order_id);

  const order = await db.queryOne('SELECT * FROM orders WHERE id = $1', [order_id]);
  if (!order) throw new ServerError('NOT_FOUND', 'Order not found');

  await exports.generateSaleBill(db, order, null);
};
exports.insertOrderItems = insertOrderItems;
exports.inventoryBookForOrder = inventoryBookForOrder;
exports.inventoryUnbookForOrder = inventoryUnbookForOrder;

