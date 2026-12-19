const env = require('@/config/env');

const MIN_CHECKOUT_AMOUNT = Number(env.minOrderAmount);
const GST_RATE = 0.03;

function roundMoney(value) {
  return Number((Number(value) || 0).toFixed(2));
}

/** Product prices already include 3% GST. Extract GST; do not add it on top. */
function extractIncludedGst(merchandise) {
  const value = roundMoney(Math.max(0, Number(merchandise) || 0));
  const tax = roundMoney(value * GST_RATE);
  return {
    tax,
    taxable: roundMoney(value - tax),
  };
}

const CART_BENEFIT_TIERS = [
  { amount: 2000, shipping: 180, discountPercent: 0, label: '₹180', reward: 'Shipping ₹180' },
  { amount: 3000, shipping: 240, discountPercent: 0, label: '₹240', reward: 'Shipping ₹240' },
  { amount: 5000, shipping: 0, discountPercent: 0, label: 'FREE', reward: 'Free shipping' },
  { amount: 12000, shipping: 0, discountPercent: 5, label: '5% OFF', reward: '5% OFF + Free shipping' },
  { amount: 25000, shipping: 0, discountPercent: 10, label: '10% OFF', reward: '10% OFF + Free shipping' },
];

function calculateCheckoutTotals(subtotal, { couponDiscount = 0 } = {}) {
  const value = Number((Number(subtotal) || 0).toFixed(2));
  const coupon_discount = Number(Math.max(0, Number(couponDiscount) || 0).toFixed(2));

  let shipping = 0;
  let discountPercent = 0;

  if (value >= 25000) {
    shipping = 0;
    discountPercent = 10;
  } else if (value >= 12000) {
    shipping = 0;
    discountPercent = 5;
  } else if (value >= 5000) {
    shipping = 0;
  } else if (value >= 3000) {
    shipping = 240;
  } else if (value >= 2000) {
    shipping = 180;
  } else {
    shipping = 120;
  }

  const discount = discountPercent > 0
    ? Number(((value * discountPercent) / 100).toFixed(2))
    : 0;

  const merchandise = roundMoney(Math.max(0, value - discount - coupon_discount));
  const { tax, taxable } = extractIncludedGst(merchandise);
  const grand_total = roundMoney(Math.max(0, merchandise + shipping));

  return {
    subtotal: value,
    shipping,
    discount,
    discount_percent: discountPercent,
    coupon_discount,
    tax,
    taxable,
    tax_percent: GST_RATE * 100,
    grand_total,
    free_shipping: value >= 5000,
  };
}

module.exports = {
  MIN_CHECKOUT_AMOUNT,
  CART_BENEFIT_TIERS,
  GST_RATE,
  extractIncludedGst,
  calculateCheckoutTotals,
};
