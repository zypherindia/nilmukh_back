/** Line qty: total_quantity, or box × qty-per-box */
function lineQuantity(item) {
  if (item.total_quantity != null && item.total_quantity !== '') {
    return Number(item.total_quantity) || 0;
  }
  return (Number(item.box) || 0) * (Number(item.box_quantity) || 0);
}

/** Gross bill rate (catalog purchase price). Commission is NOT used for FIFO. */
function lineRate(item) {
  return Number(item.rate) || 0;
}

/** Rate after line % discount — used for FIFO cost. */
function lineRateAfter(item) {
  const rate = lineRate(item);
  const disc = Number(item.discount) || 0;
  return rate * (1 - disc / 100);
}

function round2(value) {
  return Number(Number(value).toFixed(2));
}

/** Line net = qty × rate-after-discount */
function lineNetCost(item) {
  const qty = lineQuantity(item);
  if (qty <= 0) return 0;
  return qty * lineRateAfter(item);
}

function billLineNetTotal(purchasedProducts) {
  return purchasedProducts.reduce((sum, item) => sum + lineNetCost(item), 0);
}

/**
 * Bill-level deduction allocated on line nets.
 * - discountPct: transactions.discount (% of line-net subtotal)
 * - cashDiscount: transactions.cash_discount (flat ₹)
 * Commission / tax / charges are NOT included — they are bill accounting, not FIFO cost.
 */
function billDiscountAmount(lineNetTotal, discountPct = 0, cashDiscount = 0) {
  if (lineNetTotal <= 0) return 0;
  const pctCut = (lineNetTotal * (Number(discountPct) || 0)) / 100;
  return Math.max(0, pctCut + (Number(cashDiscount) || 0));
}

/** Net FIFO cost for one line after bill discount share. */
function lineCostForFifo(item, lineNetTotal, discountPct = 0, cashDiscount = 0) {
  const net = lineNetCost(item);
  if (net <= 0) return 0;
  const billCut = billDiscountAmount(lineNetTotal, discountPct, cashDiscount);
  if (billCut <= 0 || lineNetTotal <= 0) return net;
  return Math.max(0, net - (billCut * net) / lineNetTotal);
}

/**
 * Weighted average FIFO after one purchase line.
 * addCost = TOTAL cost of the incoming line (not per-unit).
 */
function computeWeightedFifoRate(oldQty, oldRate, addQty, addCost) {
  const stockQty = Number(oldQty) || 0;
  const stockRate = Number(oldRate) || 0;
  const inQty = Number(addQty) || 0;
  const inCost = Number(addCost) || 0;

  if (inQty <= 0) return round2(stockRate);
  if (stockQty <= 0) return round2(inCost / inQty);

  return round2((stockRate * stockQty + inCost) / (stockQty + inQty));
}

function normalizeBillOpts(discountOrOpts = 0, cashDiscountOrCurrency = 0, currencyRate = 1) {
  // Prefer opts object: { discount, cash_discount, currency_rate }
  if (discountOrOpts && typeof discountOrOpts === 'object') {
    return {
      discount: Number(discountOrOpts.discount) || 0,
      cash_discount: Number(discountOrOpts.cash_discount ?? discountOrOpts.cashDiscount) || 0,
      currency_rate: Number(
        discountOrOpts.currency_rate
          ?? discountOrOpts.currencyRate
          ?? cashDiscountOrCurrency
          ?? 1,
      ) || 1,
    };
  }
  return {
    discount: Number(discountOrOpts) || 0,
    cash_discount: Number(cashDiscountOrCurrency) || 0,
    currency_rate: Number(currencyRate) || 1,
  };
}

/**
 * Compute FIFO rates line-by-line (weighted avg per product).
 *
 * Cost basis (INR):
 *   foreign rate-after × currency_rate
 *   − proportional share of bill discount (also converted with currency_rate)
 * Commission is ignored.
 *
 * latestPrice = foreign/main bill rate (NOT multiplied by currency).
 */
function computePurchaseFifoByProduct(storeProducts, purchasedProducts, discountOrOpts = 0, cashOrCurrency = 0, currencyRate = 1) {
  const { discount, cash_discount, currency_rate } = normalizeBillOpts(
    discountOrOpts,
    cashOrCurrency,
    currencyRate,
  );
  const fx = Number(currency_rate) > 0 ? Number(currency_rate) : 1;
  const runningState = new Map();
  const perLine = [];
  const lineNetTotal = billLineNetTotal(purchasedProducts);

  const getState = (productId) => {
    if (runningState.has(productId)) return runningState.get(productId);

    const dbProduct = storeProducts.find((p) => p.id === productId);
    if (!dbProduct) return null;

    const state = {
      qty: Number(dbProduct.stock) || 0,
      rate: Number(dbProduct.purchase_fifo_rate ?? dbProduct.purchase_price ?? 0),
      latestPrice: 0,
    };
    runningState.set(productId, state);
    return state;
  };

  for (const item of purchasedProducts) {
    const qty = lineQuantity(item);
    if (qty <= 0) {
      perLine.push(null);
      continue;
    }

    const productId = item.product_id || item.id;
    const state = getState(productId);
    if (!state) {
      perLine.push(null);
      continue;
    }

    // FIFO cost in INR; catalog purchase_price stays foreign
    const lineCostInr = lineCostForFifo(item, lineNetTotal, discount, cash_discount) * fx;
    state.rate = computeWeightedFifoRate(state.qty, state.rate, qty, lineCostInr);
    state.qty += qty;
    state.latestPrice = round2(lineRate(item));
    perLine.push({ fifoRate: state.rate, latestPrice: state.latestPrice });
  }

  const byProduct = new Map();
  for (const [productId, state] of runningState) {
    byProduct.set(productId, {
      fifoRate: state.rate,
      latestPrice: state.latestPrice,
    });
  }
  return { perLine, byProduct };
}

const IN_STOCK_TYPES = new Set(['purchase', 'sale_return', 'stock_receive']);
const OUT_STOCK_TYPES = new Set(['sale', 'purchase_return', 'stock_send']);

/** Replay qty + weighted purchase rate from all bills except excludeTransactionId. */
async function getFifoRunningStateByProduct(db, storeId, productIds, excludeTransactionId) {
  if (!productIds?.length) return new Map();

  const rows = await db.queryAll(`
    SELECT
      ti.product_id,
      t.id AS transaction_id,
      t.type,
      t.discount AS bill_discount,
      t.cash_discount,
      t.currency_rate,
      ti.total_quantity,
      ti.box,
      ti.box_quantity,
      ti.rate,
      ti.discount
    FROM transaction_items ti
    INNER JOIN transactions t ON t.id = ti.transaction_id
    WHERE t.store_id = $1
      AND ti.product_id = ANY($2)
      AND t.is_deleted = FALSE
      AND t.id <> $3
      AND t.type IN ('sale', 'purchase', 'purchase_return', 'sale_return', 'stock_send', 'stock_receive')
    ORDER BY t.created_at ASC, COALESCE(ti.line_serial, 0) ASC, ti.id ASC
  `, [storeId, productIds, excludeTransactionId]);

  const purchaseTxIds = [
    ...new Set(rows.filter((row) => row.type === 'purchase').map((row) => row.transaction_id)),
  ];
  const purchaseBillNetTotal = new Map();
  const purchaseBillOpts = new Map();

  if (purchaseTxIds.length) {
    const billTotals = await db.queryAll(`
      SELECT
        t.id AS transaction_id,
        t.discount AS bill_discount,
        t.cash_discount,
        t.currency_rate,
        SUM(
          COALESCE(NULLIF(ti.total_quantity, 0), COALESCE(ti.box, 0) * COALESCE(ti.box_quantity, 0))
          * COALESCE(ti.rate, 0)
          * (1 - COALESCE(ti.discount, 0) / 100.0)
        )::numeric AS line_net_total
      FROM transaction_items ti
      INNER JOIN transactions t ON t.id = ti.transaction_id
      WHERE t.id = ANY($1)
        AND t.type = 'purchase'
        AND t.is_deleted = FALSE
      GROUP BY t.id, t.discount, t.cash_discount, t.currency_rate
    `, [purchaseTxIds]);

    for (const row of billTotals) {
      purchaseBillNetTotal.set(row.transaction_id, Number(row.line_net_total) || 0);
      purchaseBillOpts.set(row.transaction_id, {
        discount: Number(row.bill_discount) || 0,
        cash_discount: Number(row.cash_discount) || 0,
        currency_rate: Number(row.currency_rate) || 1,
      });
    }
  }

  const state = new Map();

  const getState = (productId) => {
    if (!state.has(productId)) state.set(productId, { qty: 0, rate: 0 });
    return state.get(productId);
  };

  for (const row of rows) {
    const qty = lineQuantity(row);
    if (qty <= 0) continue;

    const s = getState(row.product_id);

    if (IN_STOCK_TYPES.has(row.type)) {
      if (row.type === 'purchase') {
        const opts = purchaseBillOpts.get(row.transaction_id) || {
          discount: 0,
          cash_discount: 0,
          currency_rate: 1,
        };
        const fx = Number(opts.currency_rate) > 0 ? Number(opts.currency_rate) : 1;
        const lineCostInr = lineCostForFifo(
          row,
          purchaseBillNetTotal.get(row.transaction_id) || 0,
          opts.discount,
          opts.cash_discount,
        ) * fx;
        s.rate = computeWeightedFifoRate(s.qty, s.rate, qty, lineCostInr);
      }
      s.qty += qty;
    } else if (OUT_STOCK_TYPES.has(row.type)) {
      s.qty = Math.max(0, s.qty - qty);
    }
  }

  return state;
}

/** After purchase edit: replace stale purchase_fifo_rate with replayed state. */
async function withReplayedFifoState(db, storeId, storeProducts, excludeTransactionId) {
  const productIds = storeProducts.map((p) => p.id);
  const replayed = await getFifoRunningStateByProduct(db, storeId, productIds, excludeTransactionId);

  return storeProducts.map((p) => {
    const s = replayed.get(p.id);
    if (!s) return p;
    return {
      ...p,
      stock: s.qty,
      purchase_fifo_rate: s.rate,
    };
  });
}

async function updatePurchaseRates(
  db,
  storeProducts,
  purchasedProducts,
  storeId,
  discountOrOpts = 0,
  currencyRate = 1,
) {
  const { byProduct } = computePurchaseFifoByProduct(
    storeProducts,
    purchasedProducts,
    discountOrOpts,
    currencyRate,
  );
  const fx = Number(currencyRate) > 0 ? Number(currencyRate) : 1;

  for (const [productId, { fifoRate, latestPrice }] of byProduct) {
    await db.query(`
      UPDATE product_store_details
      SET
        purchase_price     = $1,
        purchase_fifo_rate = $2,
        currency_rate      = $3,
        updated_at         = CURRENT_TIMESTAMP
      WHERE product_id = $4
        AND store_id   = $5
    `, [latestPrice, fifoRate, fx, productId, storeId]);
  }
}

/** @deprecated Commission is no longer applied to FIFO; kept for old scripts. */
function lineCostWithCommission(qty, rate, _commissionAmount, _lineCostTotal) {
  return qty * rate;
}

module.exports = {
  updatePurchaseRates,
  computePurchaseFifoByProduct,
  computeWeightedFifoRate,
  lineQuantity,
  lineRate,
  lineRateAfter,
  lineNetCost,
  lineCostForFifo,
  billLineNetTotal,
  billDiscountAmount,
  lineCostWithCommission,
  getFifoRunningStateByProduct,
  withReplayedFifoState,
};
