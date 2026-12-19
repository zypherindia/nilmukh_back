const Joi = require('joi');
const Schema = require('@/config/validationSchema');

const getStoreMetaSqlStmt = `
WITH
total_customers as (
  SELECT
    COUNT(*)::integer as total_customers,
    COALESCE(SUM(balance), 0) as total_customer_balance
  FROM parties
  WHERE store_id = $1 AND type = 'customer'
),
total_suppliers as (
  SELECT
    COUNT(*)::integer as total_suppliers,
    COALESCE(SUM(balance), 0) as total_supplier_balance
  FROM parties
  WHERE store_id = $1 AND type = 'supplier'
),
total_store_clients as (
  SELECT
    COUNT(*)::integer as total_store_clients,
    COALESCE(SUM(balance), 0) as total_store_client_balance
  FROM parties
  WHERE store_id = $1 AND type = 'store'
),
total_products as (
  SELECT COUNT(*)::integer as total_products
  FROM product_store_details
  WHERE store_id = $1 AND is_active = true
),
total_accounts as (
  SELECT
    COUNT(*)::integer as total_accounts,
    COALESCE(SUM(balance), 0) as total_account_balance
  FROM accounts
  WHERE store_id = $1 AND name NOT LIKE '%VATAV%'
),
total_account_expenses as (
  SELECT
    COUNT(*)::integer as total_expense_transactions,
    COALESCE(SUM(at.amount), 0) as total_expense_amount
  FROM account_transactions at
  INNER JOIN accounts a ON a.id = at.account_id
  WHERE a.store_id = $1 AND at.category = 'expense'
),
total_stock_value as (
  SELECT
    COALESCE(SUM(i.stock * psd.purchase_price), 0) as total_stock_value
  FROM inventories i
  LEFT JOIN product_store_details psd ON psd.product_id = i.product_id AND psd.store_id = i.store_id AND psd.is_active = true
  WHERE i.store_id = $1
),
total_employees as (
  SELECT
    COUNT(*)::integer as total_employees,
    COALESCE(SUM(balance), 0) as total_employee_balance
  FROM employees
  WHERE store_id = $1
),
total_sale as (
  SELECT
    COUNT(*)::integer as total_sale_transactions,
    COALESCE(SUM(total), 0) as total_sale_amount
  FROM transactions
  WHERE store_id = $1 AND type = 'sale'
),
total_purchase as (
  SELECT
    COUNT(*)::integer as total_purchase_transactions,
    COALESCE(SUM(total), 0) as total_purchase_amount
  FROM transactions
  WHERE store_id = $1 AND type = 'purchase'
),
total_stock_transfers as (
  SELECT
    COUNT(*)::integer as total_stock_transfers,
    COUNT(*) FILTER (WHERE status = 'pending')::integer as pending_stock_transfers
  FROM stock_transfers
  WHERE sender_store_id = $1 OR receiver_store_id = $1
),
total_stock_receive_from_transfer as (
  SELECT
    COALESCE(SUM(sub_total), 0) as total_stock_receive_transfer_subtotal,
    COALESCE(SUM(total), 0) as total_stock_receive_transfer_total
  FROM transactions
  WHERE store_id = $1
    AND type = 'stock_receive'
    AND stock_transfer_id IS NOT NULL
),
total_reminders as (
  SELECT COUNT(*)::integer as total_reminders
  FROM reminders
  WHERE store_id = $1
),
total_notes as (
  SELECT COUNT(*)::integer as total_notes
  FROM notes
  WHERE store_id = $1
),
total_profit_by_item as (
  SELECT
    COALESCE(
      SUM(
        (
          (ti.rate * ti.total_quantity) -
          ((ti.rate * ti.total_quantity) * ti.discount / 100)
        ) -
        (COALESCE(ti.purchase_fifo_rate, 0) * ti.total_quantity)
      ),
      0
    ) as total_profit_by_item
  FROM transactions t
  JOIN transaction_items ti ON ti.transaction_id = t.id
  WHERE t.type = 'sale' AND t.store_id = $1
),
total_discount as (
  SELECT
    COALESCE(SUM(cash_discount + ((sub_total - cash_discount) * discount / 100)), 0) as total_cash_discount
  FROM transactions
  WHERE store_id = $1 AND type = 'sale'
)

SELECT
  *
FROM
  total_customers,
  total_suppliers,
  total_store_clients,
  total_products,
  total_accounts,
  total_account_expenses,
  total_stock_value,
  total_employees,
  total_sale,
  total_purchase,
  total_stock_transfers,
  total_stock_receive_from_transfer,
  total_reminders,
  total_notes,
  total_profit_by_item,
  total_discount;
`;

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id } = req.params;

  const metaData = await db.queryOne(getStoreMetaSqlStmt, [store_id]);

  metaData.total_mu_charges = metaData.total_stock_receive_transfer_total - metaData.total_stock_receive_transfer_subtotal;
  metaData.total_profit = metaData.total_profit_by_item - metaData.total_cash_discount  - metaData.total_expense_amount;

  res.status(200).json(metaData);
};
