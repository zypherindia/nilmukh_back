function purchaseCurrencyMultiplier(currencyRate) {
  const rate = Number(currencyRate) || 1;
  return rate > 1 ? rate : 1;
}

function toPurchaseInrRate(foreignRate, currencyRate) {
  const rate = Number(foreignRate) || 0;
  return Number((rate * purchaseCurrencyMultiplier(currencyRate)).toFixed(2));
}

function calcBillTotal(type, {
  subTotal,
  discount,
  cash_discount,
  tax,
  additional_charges,
  currency_rate = 1,
  commission_amount = 0,
  taxAsAmount = false,
  taxInclusive = false,
}) {
  let amount = Number(subTotal) || 0;
  amount -= (amount * (Number(discount) || 0)) / 100;
  amount -= Number(cash_discount) || 0;
  if (!taxInclusive) {
    if (taxAsAmount) {
      amount += Number(tax) || 0;
    } else {
      amount += (amount * (Number(tax) || 0)) / 100;
    }
  }
  const charges = (additional_charges || []).reduce((a, c) => a + Number(c?.amount || 0), 0);

  if (type === 'purchase') {
    // Line rates are foreign; convert bill amount to INR with currency_rate
    const fx = purchaseCurrencyMultiplier(currency_rate);
    const inr = amount * fx;
    const commission = Number(commission_amount) || 0;
    return Math.max(0, inr + charges - commission);
  }

  return Math.max(0, amount + charges);
}

module.exports = {
  calcBillTotal,
  purchaseCurrencyMultiplier,
  toPurchaseInrRate,
};
