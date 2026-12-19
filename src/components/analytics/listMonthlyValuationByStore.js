const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { buildValuation } = require('./getMonthlyValuation');

function monthBounds(year, monthIndex) {
  const start = new Date(Date.UTC(year, monthIndex, 1));
  const end = new Date(Date.UTC(year, monthIndex + 1, 1));
  return { start: start.toISOString(), end: end.toISOString() };
}

const storeValuationSql = `
WITH bounds AS (
  SELECT $1::timestamptz AS start_at, $2::timestamptz AS end_at
),
bill_by_store AS (
  SELECT
    t.store_id,
    COALESCE(SUM(CASE WHEN t.type = 'sale' THEN t.total ELSE 0 END), 0) AS sales,
    COALESCE(SUM(CASE WHEN t.type = 'sale_return' THEN t.total ELSE 0 END), 0) AS sale_returns,
    COALESCE(SUM(CASE WHEN t.type = 'purchase' THEN t.total ELSE 0 END), 0) AS purchases,
    COALESCE(SUM(CASE WHEN t.type = 'purchase_return' THEN t.total ELSE 0 END), 0) AS purchase_returns
  FROM transactions t
  CROSS JOIN bounds b
  WHERE t.is_deleted = FALSE
    AND t.date >= b.start_at
    AND t.date < b.end_at
  GROUP BY t.store_id
),
account_by_store AS (
  SELECT
    a.store_id,
    COALESCE(SUM(CASE WHEN at.category = 'expense' AND at.type = 'debit' THEN at.amount ELSE 0 END), 0) AS expenses,
    COALESCE(SUM(CASE WHEN at.category = 'employee_payment' AND at.type = 'debit' THEN at.amount ELSE 0 END), 0) AS employee_payments,
    COALESCE(SUM(CASE WHEN at.category = 'other' AND at.type = 'debit' THEN at.amount ELSE 0 END), 0) AS other_expenses,
    COALESCE(SUM(CASE WHEN at.category = 'sale' AND at.type = 'credit' THEN at.amount ELSE 0 END), 0) AS account_sale_income
  FROM account_transactions at
  JOIN accounts a ON a.id = at.account_id
  CROSS JOIN bounds b
  WHERE at.date >= b.start_at
    AND at.date < b.end_at
  GROUP BY a.store_id
),
item_margin_by_store AS (
  SELECT
    t.store_id,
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
    AND t.date >= b.start_at
    AND t.date < b.end_at
  GROUP BY t.store_id
),
sale_discounts_by_store AS (
  SELECT
    t.store_id,
    COALESCE(SUM(
      cash_discount + ((sub_total - cash_discount) * discount / 100)
    ), 0) AS discount_total
  FROM transactions t
  CROSS JOIN bounds b
  WHERE t.type = 'sale'
    AND t.is_deleted = FALSE
    AND t.date >= b.start_at
    AND t.date < b.end_at
  GROUP BY t.store_id
)
SELECT
  s.id AS store_id,
  s.name AS store_name,
  COALESCE(bb.sales, 0) AS sales,
  COALESCE(bb.sale_returns, 0) AS sale_returns,
  COALESCE(bb.purchases, 0) AS purchases,
  COALESCE(bb.purchase_returns, 0) AS purchase_returns,
  COALESCE(ab.expenses, 0) AS expenses,
  COALESCE(ab.employee_payments, 0) AS employee_payments,
  COALESCE(ab.other_expenses, 0) AS other_expenses,
  COALESCE(ab.account_sale_income, 0) AS account_sale_income,
  COALESCE(im.gross_item_profit, 0) AS gross_item_profit,
  COALESCE(sd.discount_total, 0) AS discount_total
FROM stores s
LEFT JOIN bill_by_store bb ON bb.store_id = s.id
LEFT JOIN account_by_store ab ON ab.store_id = s.id
LEFT JOIN item_margin_by_store im ON im.store_id = s.id
LEFT JOIN sale_discounts_by_store sd ON sd.store_id = s.id
ORDER BY s.name ASC;
`;

exports.validationSchema = {
  query: Joi.object({
    year: Schema.year().required(),
    month: Schema.month().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { year, month } = req.customQuery;

  try {
    const current = monthBounds(year, month);
    const prevDate = new Date(Date.UTC(year, month - 1, 1));
    const previous = monthBounds(prevDate.getUTCFullYear(), prevDate.getUTCMonth());

    const [currentRows, previousRows] = await Promise.all([
      db.queryAll(storeValuationSql, [current.start, current.end]),
      db.queryAll(storeValuationSql, [previous.start, previous.end]),
    ]);

    const previousByStore = new Map(
      previousRows.map((row) => [row.store_id, buildValuation(row).net]),
    );

    const stores = currentRows.map((row) => {
      const valuation = buildValuation(row);
      const previousNet = previousByStore.get(row.store_id) ?? 0;
      const changePercent = previousNet !== 0
        ? Math.round(((valuation.net - previousNet) / Math.abs(previousNet)) * 10000) / 100
        : (valuation.net !== 0 ? 100 : 0);

      return {
        store_id: row.store_id,
        store_name: row.store_name,
        ...valuation,
        previous_net: previousNet,
        change_percent: changePercent,
      };
    });

    const totals = stores.reduce(
      (acc, store) => {
        acc.income.total += store.income.total;
        acc.income.sales += store.income.sales;
        acc.income.account_sales += store.income.account_sales;
        acc.expense.total += store.expense.total;
        acc.expense.purchases += store.expense.purchases;
        acc.expense.account_expenses += store.expense.account_expenses;
        acc.expense.employee_payments += store.expense.employee_payments;
        acc.expense.other += store.expense.other;
        acc.net += store.net;
        acc.gross_item_profit += store.gross_item_profit;
        return acc;
      },
      {
        income: { total: 0, sales: 0, account_sales: 0 },
        expense: { total: 0, purchases: 0, account_expenses: 0, employee_payments: 0, other: 0 },
        net: 0,
        gross_item_profit: 0,
      },
    );

    Object.keys(totals.income).forEach((key) => {
      totals.income[key] = Math.round(totals.income[key] * 100) / 100;
    });
    Object.keys(totals.expense).forEach((key) => {
      totals.expense[key] = Math.round(totals.expense[key] * 100) / 100;
    });
    totals.net = Math.round(totals.net * 100) / 100;
    totals.gross_item_profit = Math.round(totals.gross_item_profit * 100) / 100;
    totals.is_profit = totals.net >= 0;
    totals.margin_percent = totals.income.total > 0
      ? Math.round((totals.net / totals.income.total) * 10000) / 100
      : 0;

    res.status(200).json({
      year,
      month,
      totals,
      stores,
    });
  } catch (error) {
    next(error);
  }
};
