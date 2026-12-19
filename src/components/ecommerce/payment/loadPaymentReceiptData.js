const ServerError = require('@/utils/serverError');
const {
  mapCustomerOrderRow,
  ORDER_COUPON_SELECT,
} = require('@/components/ecommerce/order/mapCustomerOrder');
const {
  mapOrderLines,
  sumShippingCharges,
} = require('@/components/ecommerce/order/customerInvoicePdf');

function parseJson(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return {};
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

function extractPaymentDetails(gatewayResponse) {
  const gateway = parseJson(gatewayResponse);
  const payment = gateway.payment && typeof gateway.payment === 'object'
    ? gateway.payment
    : {};

  return {
    method: payment.method || gateway.method || null,
    bank: payment.bank || null,
    wallet: payment.wallet || null,
    vpa: payment.vpa || null,
    contact: payment.contact || null,
    email: payment.email || null,
  };
}

function formatPaymentMethodLabel(details) {
  if (!details?.method) return 'Online';
  const method = String(details.method).toLowerCase();
  if (method === 'netbanking') {
    return details.bank ? `Net Banking (${details.bank})` : 'Net Banking';
  }
  if (method === 'upi') {
    return details.vpa ? `UPI (${details.vpa})` : 'UPI';
  }
  if (method === 'wallet') {
    return details.wallet ? `Wallet (${details.wallet})` : 'Wallet';
  }
  if (method === 'card') return 'Card';
  return details.method;
}

async function loadPaymentReceiptData(db, { order_id, party_id }) {
  const row = await db.queryOne(
    `
      SELECT
        pt.id AS payment_transaction_id,
        pt.razorpay_order_id,
        pt.razorpay_payment_id,
        pt.amount AS paid_amount,
        pt.currency,
        pt.payment_method,
        pt.status AS payment_status,
        pt.gateway_response,
        pt.created_at AS payment_started_at,
        pt.updated_at AS paid_at,
        o.id AS order_id,
        o.order_number,
        o.subtotal,
        o.discount,
        o.tax,
        o.total_amount,
        o.additional_charges,
        o.shipping_address,
        o.created_at AS order_created_at,
        s.name AS store_name,
        p.name AS party_name,
        p.phone_number AS party_phone,
        ${ORDER_COUPON_SELECT},
        COALESCE(
          json_agg(
            json_build_object(
              'product_name', COALESCE(NULLIF(TRIM(pr.product_title), ''), pr.name, 'Product'),
              'total_quantity', COALESCE(oi.total_quantity, 0),
              'rate', COALESCE(oi.rate, 0),
              'discount', COALESCE(oi.discount, 0),
              'total', COALESCE(oi.total, 0)
            )
            ORDER BY oi.created_at ASC
          ) FILTER (WHERE oi.id IS NOT NULL),
          '[]'::json
        ) AS items
      FROM payment_transactions pt
      INNER JOIN orders o ON o.id = pt.order_id
      LEFT JOIN stores s ON s.id = o.store_id
      LEFT JOIN parties p ON p.id = pt.party_id
      LEFT JOIN order_items oi ON oi.order_id = o.id
      LEFT JOIN products pr ON pr.id = oi.product_id
      WHERE pt.order_id = $1
        AND pt.party_id = $2
        AND o."from" = 'ecommerce'
        AND pt.status = 'success'
        AND pt.payment_verified = true
        AND pt.order_created = true
      GROUP BY pt.id, o.id, s.name, p.name, p.phone_number
    `,
    [order_id, party_id],
  );

  if (!row) {
    throw new ServerError('NOT_FOUND', 'Payment receipt not found');
  }

  if (row.coupon_discount == null && Number(row.cash_discount) > 0) {
    row.coupon_discount = row.cash_discount;
  }

  const order = mapCustomerOrderRow(row);
  const paymentDetails = extractPaymentDetails(row.gateway_response);
  const subtotal = Number(order.subtotal) || 0;
  const discountPercent = Number(row.discount) || 0;
  const discountAmount = discountPercent > 0
    ? Number(((subtotal * discountPercent) / 100).toFixed(2))
    : 0;
  const couponDiscount = Number(order.coupon_discount) || 0;
  const cashDiscount = Number(row.cash_discount) || 0;
  const additionalCharges = parseCharges(row.additional_charges);

  return {
    storeName: row.store_name,
    partyName: row.party_name || '—',
    partyAddress: row.shipping_address || '',
    partyPhone: row.party_phone || paymentDetails.contact || null,
    receiptNo: row.order_number,
    orderNumber: row.order_number,
    date: row.paid_at || row.order_created_at,
    lines: mapOrderLines(Array.isArray(row.items) ? row.items : []),
    subtotal,
    discountPercent,
    discountAmount,
    couponCode: order.coupon_code || null,
    couponDiscount,
    cashDiscount,
    shipping: order.shipping || sumShippingCharges(additionalCharges),
    additionalCharges,
    tax: Number(order.tax) || 0,
    total: Number(row.paid_amount) || Number(order.total_amount) || 0,
    currency: row.currency || 'INR',
    paymentStatus: row.payment_status,
    paymentMethod: formatPaymentMethodLabel(paymentDetails),
    paidAt: row.paid_at,
  };
}

module.exports = {
  loadPaymentReceiptData,
};
