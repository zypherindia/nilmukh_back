function toNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function effectiveRate(row) {
  const fifo = toNum(row.purchase_fifo_rate);
  if (fifo > 0) return fifo;
  return toNum(row.purchase_price);
}

/** Variance × valuation rate (FIFO, else purchase price). Positive = gain, negative = loss. */
function linePnL(row) {
  const expectedQty = toNum(row.expected_quantity);
  const expectedBoxes = toNum(row.expected_boxes);
  const actualQty = toNum(row.actual_quantity);
  const actualBoxes = toNum(row.actual_boxes);
  const rate = effectiveRate(row);

  const remainingQty = actualQty - expectedQty;
  const remainingBoxes = actualBoxes - expectedBoxes;
  const pnlAmount = remainingQty * rate;
  const expectedValue = expectedQty * rate;

  let pnlPercent = 0;
  if (expectedValue > 0) {
    pnlPercent = (pnlAmount / expectedValue) * 100;
  } else if (pnlAmount !== 0) {
    pnlPercent = pnlAmount > 0 ? 100 : -100;
  }

  return {
    remaining_quantity: remainingQty,
    remaining_boxes: remainingBoxes,
    fifo_rate: rate,
    pnl_amount: Math.round(pnlAmount * 100) / 100,
    pnl_percent: Math.round(pnlPercent * 100) / 100,
    expected_value: Math.round(expectedValue * 100) / 100,
  };
}

function sumLinePnL(rows) {
  return rows.reduce(
    (acc, row) => {
      const line = linePnL(row);
      acc.profit_loss_total += line.pnl_amount;
      acc.expected_value_total += line.expected_value;
      return acc;
    },
    { profit_loss_total: 0, expected_value_total: 0 },
  );
}

module.exports = {
  linePnL,
  sumLinePnL,
  effectiveRate,
};
