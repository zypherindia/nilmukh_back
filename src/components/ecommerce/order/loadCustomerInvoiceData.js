const ServerError = require('@/utils/serverError');
const { normalizeStatusForStorage } = require('@/components/order/order.service');
const getTransaction = require('@/components/transaction/getTransaction');
const {
  mapTxnLines,
  mapOrderLines,
  sumShippingCharges,
} = require('@/components/ecommerce/order/customerInvoicePdf');

async function resolveSaleTransactionId(db, order) {
  if (order.transaction_id) return order.transaction_id;
  try {
    const byMeta = await db.queryOne(
      `
        SELECT id
        FROM transactions
        WHERE meta->>'order_id' = $1
          AND is_deleted = FALSE
        ORDER BY created_at DESC
        LIMIT 1
      `,
      [order.id],
    );
    return byMeta?.id || null;
  } catch {
    return null;
  }
}

function parseCharges(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Shared invoice payload for Celestia + Eyoliz PDF routes.
 */
async function loadCustomerInvoiceData(db, { order_id, party_id }) {
  const order = await db.queryOne(
    `
      SELECT
        o.id,
        o.order_number,
        o.store_id,
        o.party_id,
        o.status,
        o.subtotal,
        o.discount,
        o.cash_discount,
        o.tax,
        o.total_amount,
        o.additional_charges,
        o.shipping_address,
        o.transaction_id,
        o.sale_bill,
        o.created_at,
        o.date,
        s.name AS store_name,
        p.name AS party_name,
        p.address AS party_address,
        (
          SELECT cr.code_snapshot
          FROM coupon_redemptions cr
          WHERE cr.order_id = o.id
          ORDER BY cr.id DESC
          LIMIT 1
        ) AS coupon_code,
        (
          SELECT cr.discount_amount
          FROM coupon_redemptions cr
          WHERE cr.order_id = o.id
          ORDER BY cr.id DESC
          LIMIT 1
        ) AS coupon_discount
      FROM orders o
      LEFT JOIN stores s ON s.id = o.store_id
      LEFT JOIN parties p ON p.id = o.party_id
      WHERE o.id = $1
        AND o.party_id = $2
        AND o."from" = 'ecommerce'
    `,
    [order_id, party_id],
  );

  if (!order) throw new ServerError('NOT_FOUND', 'Order not found');

  const status = normalizeStatusForStorage(order.status);
  if (['cancelled', 'reject', 'merged'].includes(status)) {
    throw new ServerError('ERROR', 'Invoice is not available for a cancelled order');
  }

  const txnId = await resolveSaleTransactionId(db, order);

  let lines;
  let invoiceNo = order.order_number;
  let subtotal = Number(order.subtotal) || 0;
  let discountPercent = Number(order.discount) || 0;
  let cashDiscount = Number(order.cash_discount) || 0;
  let tax = Number(order.tax) || 0;
  let total = Number(order.total_amount) || 0;
  let date = order.created_at || order.date;
  let storeName = order.store_name;
  let partyName = order.party_name;
  let partyAddress = order.shipping_address || order.party_address || '';
  let additionalCharges = parseCharges(order.additional_charges);
  let couponCode = order.coupon_code || null;
  let couponDiscount = order.coupon_discount != null
    ? Number(order.coupon_discount) || 0
    : (cashDiscount > 0 ? cashDiscount : 0);

  if (txnId) {
    const txn = await getTransaction.getTransactionDetail(db, txnId);
    lines = mapTxnLines(txn.products || []);
    invoiceNo =
      txn.serial_number
      || order.order_number;
    subtotal = Number(txn.sub_total ?? txn.subtotal ?? subtotal) || 0;
    discountPercent = Number(txn.discount ?? discountPercent) || 0;
    cashDiscount = Number(txn.cash_discount ?? cashDiscount) || 0;
    const txnCharges = parseCharges(txn.additional_charges);
    const txnGstCharge = txnCharges.find((c) => {
      const n = String(c?.name || '').toLowerCase();
      const t = String(c?.type || '').toLowerCase();
      return t === 'gst' || n === 'gst' || n === 'tax' || n.includes('gst');
    });
    if (txnGstCharge && Number(txnGstCharge.amount) > 0) {
      tax = Number(txnGstCharge.amount);
    } else if (order.tax != null && Number(order.tax) > 0) {
      tax = Number(order.tax);
    } else {
      const rawTxnTax = Number(txn.tax);
      if (rawTxnTax > 0 && rawTxnTax <= 100) {
        const afterDiscount = Math.max(0, subtotal - (subtotal * discountPercent) / 100 - cashDiscount);
        tax = Number(((afterDiscount * rawTxnTax) / 100).toFixed(2));
      } else if (rawTxnTax > 100) {
        tax = rawTxnTax;
      } else {
        tax = 0;
      }
    }
    total = Number(txn.total ?? total) || 0;
    date = txn.created_at || txn.date || date;
    storeName = txn.store?.name || storeName;
    partyName = txn.party?.name || partyName;
    partyAddress = order.shipping_address || txn.party?.address || partyAddress;
    if (txnCharges.length) additionalCharges = txnCharges;
    if (!couponDiscount && cashDiscount > 0) couponDiscount = cashDiscount;
  } else {
    const items = await db.queryAll(
      `
        SELECT
          COALESCE(NULLIF(TRIM(p.product_title), ''), p.name, 'Product') AS product_name,
          COALESCE(oi.total_quantity, 0) AS total_quantity,
          COALESCE(oi.rate, 0) AS rate,
          COALESCE(oi.discount, 0) AS discount,
          COALESCE(oi.total, 0) AS total
        FROM order_items oi
        LEFT JOIN products p ON p.id = oi.product_id
        WHERE oi.order_id = $1
        ORDER BY oi.created_at ASC
      `,
      [order_id],
    );
    lines = mapOrderLines(items);
  }

  const discountAmount = discountPercent > 0
    ? Number(((subtotal * discountPercent) / 100).toFixed(2))
    : 0;

  return {
    storeName,
    partyName,
    partyAddress,
    invoiceNo,
    orderNumber: order.order_number,
    date,
    lines,
    subtotal,
    discountPercent,
    discountAmount,
    couponCode,
    couponDiscount,
    cashDiscount,
    shipping: sumShippingCharges(additionalCharges),
    additionalCharges,
    tax,
    total,
  };
}

module.exports = { loadCustomerInvoiceData };
