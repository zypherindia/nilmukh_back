const Joi = require('joi');
const Schema = require('@/config/validationSchema');

function monthBounds(year, monthIndex) {
  const start = new Date(Date.UTC(year, monthIndex, 1));
  const end = new Date(Date.UTC(year, monthIndex + 1, 1));
  return { start: start.toISOString(), end: end.toISOString() };
}

const valuationSql = `
WITH bounds AS (
  SELECT $1::timestamptz AS start_at, $2::timestamptz AS end_at
),
bill_flows AS (
  SELECT
    COALESCE(SUM(CASE WHEN t.type = 'sale' THEN t.total ELSE 0 END), 0) AS sales,
    COALESCE(SUM(CASE WHEN t.type = 'sale_return' THEN t.total ELSE 0 END), 0) AS sale_returns,
    COALESCE(SUM(CASE WHEN t.type = 'purchase' THEN t.total ELSE 0 END), 0) AS purchases,
    COALESCE(SUM(CASE WHEN t.type = 'purchase_return' THEN t.total ELSE 0 END), 0) AS purchase_returns
  FROM transactions t
  CROSS JOIN bounds b
  WHERE t.is_deleted = FALSE
    AND ($3::uuid IS NULL OR t.store_id = $3::uuid)
    AND t.date >= b.start_at
    AND t.date < b.end_at
),
account_flows AS (
  SELECT
    COALESCE(SUM(CASE WHEN at.category = 'expense' AND at.type = 'debit' THEN at.amount ELSE 0 END), 0) AS expenses,
    COALESCE(SUM(CASE WHEN at.category = 'employee_payment' AND at.type = 'debit' THEN at.amount ELSE 0 END), 0) AS employee_payments,
    COALESCE(SUM(CASE WHEN at.category = 'other' AND at.type = 'debit' THEN at.amount ELSE 0 END), 0) AS other_expenses,
    COALESCE(SUM(CASE WHEN at.category = 'sale' AND at.type = 'credit' THEN at.amount ELSE 0 END), 0) AS account_sale_income
  FROM account_transactions at
  JOIN accounts a ON a.id = at.account_id
  CROSS JOIN bounds b
  WHERE ($3::uuid IS NULL OR a.store_id = $3::uuid)
    AND at.date >= b.start_at
    AND at.date < b.end_at
),
item_margin AS (
  SELECT
    COALESCE(SUM(
      (
        (ti.rate * ti.total_quantity)
        - ((ti.rate * ti.total_quantity) * ti.discount / 100)
      )
      - (COALESCE(ti.purchase_fifo_rate, 0) * ti.total_quantity)
    ), 0) AS gross_item_profit
  FROM transactions t
  JOIN transaction_items ti ON ti.transaction_id = t.id
  CROSS JOIN bounds b
  WHERE t.type = 'sale'
    AND t.is_deleted = FALSE
    AND ($3::uuid IS NULL OR t.store_id = $3::uuid)
    AND t.date >= b.start_at
    AND t.date < b.end_at
),
sale_discounts AS (
  SELECT
    COALESCE(SUM(
      cash_discount + ((sub_total - cash_discount) * discount / 100)
    ), 0) AS discount_total
  FROM transactions t
  CROSS JOIN bounds b
  WHERE t.type = 'sale'
    AND t.is_deleted = FALSE
    AND ($3::uuid IS NULL OR t.store_id = $3::uuid)
    AND t.date >= b.start_at
    AND t.date < b.end_at
)
SELECT
  bf.sales,
  bf.sale_returns,
  bf.purchases,
  bf.purchase_returns,
  af.expenses,
  af.employee_payments,
  af.other_expenses,
  af.account_sale_income,
  im.gross_item_profit,
  sd.discount_total
FROM bill_flows bf, account_flows af, item_margin im, sale_discounts sd;
`;

function buildValuation(row) {
  const sales = Number(row?.sales || 0);
  const saleReturns = Number(row?.sale_returns || 0);
  const purchases = Number(row?.purchases || 0);
  const purchaseReturns = Number(row?.purchase_returns || 0);
  const expenses = Number(row?.expenses || 0);
  const employeePayments = Number(row?.employee_payments || 0);
  const otherExpenses = Number(row?.other_expenses || 0);
  const accountSaleIncome = Number(row?.account_sale_income || 0);
  const grossItemProfit = Number(row?.gross_item_profit || 0);
  const discountTotal = Number(row?.discount_total || 0);

  const netSales = sales - saleReturns;
  const netPurchases = purchases - purchaseReturns;

  const income = {
    sales: netSales,
    account_sales: accountSaleIncome,
    gross_item_profit: Math.round((grossItemProfit - discountTotal) * 100) / 100,
    total: Math.round((netSales + accountSaleIncome) * 100) / 100,
  };

  const expense = {
    purchases: netPurchases,
    account_expenses: expenses,
    employee_payments: employeePayments,
    other: otherExpenses,
    total: Math.round((netPurchases + expenses + employeePayments + otherExpenses) * 100) / 100,
  };

  const net = Math.round((income.total - expense.total) * 100) / 100;
  const marginPercent = income.total > 0
    ? Math.round((net / income.total) * 10000) / 100
    : 0;

  return {
    income,
    expense,
    net,
    is_profit: net >= 0,
    margin_percent: marginPercent,
    gross_item_profit: income.gross_item_profit,
  };
}

exports.validationSchema = {
  query: Joi.object({
    year: Schema.year().required(),
    month: Schema.month().required(),
    store_id: Schema.uuid().optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { year, month, store_id: storeId } = req.customQuery;

  try {
    const current = monthBounds(year, month);
    const prevDate = new Date(Date.UTC(year, month - 1, 1));
    const previous = monthBounds(prevDate.getUTCFullYear(), prevDate.getUTCMonth());

    const [currentRow, previousRow] = await Promise.all([
      db.queryOne(valuationSql, [current.start, current.end, storeId || null]),
      db.queryOne(valuationSql, [previous.start, previous.end, storeId || null]),
    ]);

    const valuation = buildValuation(currentRow);
    const prevValuation = buildValuation(previousRow);

    const changePercent = prevValuation.net !== 0
      ? Math.round(((valuation.net - prevValuation.net) / Math.abs(prevValuation.net)) * 10000) / 100
      : (valuation.net !== 0 ? 100 : 0);

    res.status(200).json({
      year,
      month,
      store_id: storeId || null,
      ...valuation,
      previous_net: prevValuation.net,
      change_percent: changePercent,
    });
  } catch (error) {
    next(error);
  }
};

exports.buildValuation = buildValuation;
