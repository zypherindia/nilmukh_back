const {
  normalizeStatusForResponse,
  normalizeStatusForStorage,
} = require('@/components/order/order.service');

/** Customer may change shipping address in Processing / Accept (before AWB / ship). */
function canChangeCustomerOrderShippingAddress(orderLike) {
  if (!orderLike) return false;
  if (orderLike.merged_into_order_id) return false;
  const status = normalizeStatusForStorage(orderLike.status);
  if (status === 'merged') return false;
  if (String(orderLike.dtdc_no || '').trim()) return false;
  return status === 'accept' || status === 'processing';
}

function sumShippingCharges(charges) {
  if (!charges) return 0;
  const list = Array.isArray(charges) ? charges : [];
  return list.reduce((sum, charge) => {
    const name = String(charge?.name || '').toLowerCase();
    if (!name.includes('ship')) return sum;
    return sum + (Number(charge?.amount) || 0);
  }, 0);
}

function mapOrderItems(items) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => ({
    id: item.id,
    product_id: item.product_id,
    product_name: item.product_name,
    product_slug: item.product_slug || null,
    product_image: item.product_image || null,
    quantity: Number(item.quantity) || 0,
    box: Number(item.box) || 0,
    box_quantity: Number(item.box_quantity) || 0,
    rate: Number(item.rate) || 0,
    total: Number(item.total) || 0,
    web_visible: item.web_visible === true || item.web_visible === 't',
  }));
}

/**
 * Map ecommerce `orders` row → customer order payload.
 * - `orders.discount` is a percentage
 * - `orders.cash_discount` stores applied coupon amount
 * - coupon code comes from `coupon_redemptions.code_snapshot` when available
 */
function mapCustomerOrderRow(row) {
  const subtotal = Number(row.subtotal) || 0;
  const discountPercent = Number(row.discount) || 0;
  const cashDiscount = Number(row.cash_discount) || 0;

  const couponCode = row.coupon_code || null;
  const couponFromRedemption = row.coupon_discount != null
    ? Number(row.coupon_discount) || 0
    : null;

  const couponDiscount = couponFromRedemption != null
    ? couponFromRedemption
    : (couponCode || cashDiscount > 0 ? cashDiscount : 0);

  const percentAmount = discountPercent > 0
    ? Number(((subtotal * discountPercent) / 100).toFixed(2))
    : 0;

  // Tier/volume % discount only — coupon is separate
  const discountAmount = percentAmount;

  const shipping = Number(row.shipping_cost) || sumShippingCharges(row.additional_charges) || 0;

  const mapped = {
    id: row.id,
    order_number: row.order_number,
    subtotal,
    shipping,
    discount: discountAmount,
    discount_percent: discountPercent,
    coupon_code: couponCode,
    coupon_discount: couponDiscount,
    tax: Number(row.tax) || 0,
    total_amount: Number(row.total_amount) || 0,
    status: normalizeStatusForResponse(row.status),
    payment_method: row.payment_method,
    shipping_address: row.shipping_address || '',
    customer_address_id: row.customer_address_id || null,
    can_change_shipping_address: canChangeCustomerOrderShippingAddress(row),
    is_gst: Boolean(row.is_gst),
    gst_number: row.gst_number || null,
    company_name: row.company_name || null,
    free_shipping: shipping === 0,
    from: row.from,
    created_at: row.created_at,
    dtdc_no: row.dtdc_no ? String(row.dtdc_no).trim() || null : null,
  };

  if (row.items_count != null) {
    mapped.items_count = Number(row.items_count) || 0;
  }

  // Optional — only when caller still aggregates items (e.g. payment receipt)
  if (row.items != null) {
    mapped.items = mapOrderItems(row.items);
  }

  return mapped;
}

/** Shared SELECT fragments for coupon fields (safe if no redemption row). */
const ORDER_COUPON_SELECT = `
  o.cash_discount,
  o.additional_charges,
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
`;

module.exports = {
  mapOrderItems,
  mapCustomerOrderRow,
  canChangeCustomerOrderShippingAddress,
  ORDER_COUPON_SELECT,
};
