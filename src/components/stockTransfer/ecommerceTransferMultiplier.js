/** Same as chain settlement: non-ecom → ecom = ×10, ecom → non-ecom = ÷10. */
const ECOMMERCE_TRANSFER_MULTIPLIER = 10;

/** Same as chain settlement leg: ecom store = 0.1, else 1. */
function storeAmountMultiplier(store) {
  return Boolean(store?.is_ecommarce) ? 0.1 : 1;
}

function resolveEcommerceTransferMultiplier(senderStore, receiverStore) {
  const senderEcom = Boolean(senderStore?.is_ecommarce);
  const receiverEcom = Boolean(receiverStore?.is_ecommarce);

  if (!senderEcom && receiverEcom) return ECOMMERCE_TRANSFER_MULTIPLIER;
  if (senderEcom && !receiverEcom) return 0.1;
  return 1;
}

function scaleAmount(value, multiplier) {
  const m = Number(multiplier);
  if (!m || m === 1) return Number(value) || 0;
  return Math.round((Number(value) || 0) * m * 100) / 100;
}

function scalePrices(prices = {}, multiplier) {
  return {
    purchase_price: scaleAmount(prices.purchase_price, multiplier),
    wholes_saller_price: scaleAmount(prices.wholes_saller_price, multiplier),
    retailer_price: scaleAmount(prices.retailer_price, multiplier),
    resailer_price: scaleAmount(prices.resailer_price, multiplier),
  };
}

module.exports = {
  ECOMMERCE_TRANSFER_MULTIPLIER,
  storeAmountMultiplier,
  resolveEcommerceTransferMultiplier,
  scaleAmount,
  scalePrices,
};
