const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { partyPerm } = require('@/utils/partyPermission');
const { loadActiveParty } = require('@/utils/partyActive');
const {
  partyTransactionsCte,
  LEDGER_ORDER,
  ledgerListDaySql,
  toCalendarDateParam,
  computeUnbunchedOpeningBalance,
} = require('./partyLedgerBunch.service');

exports.validationSchema = {
  params: Joi.object({ party_id: Schema.uuid().required() }),
  query: Joi.object({
    type: Joi.string().valid('credit', 'debit').optional(),
    category: Joi.string().valid(
      'party_payment', 'chain_settlement', 'sale', 'purchase',
      'sale_return', 'purchase_return', 'stock_send', 'stock_receive', 'purchase_commission',
    ).optional(),
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    store_id: Joi.string().uuid().optional(),
    source: Joi.string().valid('web', 'mobile').optional(),
  }),
};

const FUTURE_DUE_FILTER = `(
  fut._type = 'party_payment'
  OR fut.category IN ('sale_return', 'purchase_return')
  OR fut._type = 'chain_settlement'
)`;

const LIST_DAY = ledgerListDaySql('twfp');
const DUE_DAY = `(twrd.created_at AT TIME ZONE 'Asia/Kolkata')::date`;

const getPartyTransactionsForExport = async (db, {
  party_id, type, category, from, to, store_id, user,
}) => {
  const party = await loadActiveParty(db, party_id, 'store_id, type, opening_balance');
  user.permissionCheck(party.store_id, partyPerm(party.type, 'read'));

  const pm = Database.parameter();
  const partyParam = pm.i(party_id);

  const ledgerOpeningBalance = await computeUnbunchedOpeningBalance(db, {
    partyId: party_id,
    storeId: store_id,
  });
  const cteOpts = {
    partyParam,
    storeId: store_id,
    pm,
    onlyUnbunched: true,
    bunchId: null,
  };
  const balanceCte = partyTransactionsCte({ cteName: 'all_ledger_transactions', ...cteOpts });
  const displayCte = partyTransactionsCte({ cteName: 'party_transactions', ...cteOpts });
  const balanceBase = pm.i(ledgerOpeningBalance);

  let whereClause = 'TRUE';
  if (type) whereClause += ` AND twfp.type = ${pm.i(type)}`;
  if (category) whereClause += ` AND twfp.category = ${pm.i(category)}`;
  if (from) whereClause += ` AND (${LIST_DAY}) >= ${pm.i(toCalendarDateParam(from))}::date`;
  if (to) whereClause += ` AND (${LIST_DAY}) <= ${pm.i(toCalendarDateParam(to))}::date`;

  return db.queryAll(`
    WITH
      ${balanceCte},
      ${displayCte},
      ledger_with_balance AS (
        SELECT
          alt.id, alt._type, alt.account_id, alt.serial_number, alt.type, alt.category,
          alt.date, alt.amount, alt.description, alt.created_at, alt.created_by,
          alt."from", alt.status, alt.chain_settlement_id, alt.chain_type,
          (${balanceBase} + SUM(
            CASE WHEN alt.type = 'credit' THEN alt.amount WHEN alt.type = 'debit' THEN -alt.amount END
          ) OVER (ORDER BY ${LEDGER_ORDER.replace(/pt\./g, 'alt.')})) AS closing_balance
        FROM all_ledger_transactions alt
      ),
      party_transactions_with_closing_balance AS (
        SELECT pt.*, lwb.closing_balance
        FROM party_transactions pt
        INNER JOIN ledger_with_balance lwb ON lwb.id = pt.id AND lwb._type = pt._type
      ),
      transactions_with_future_payments AS (
        SELECT ptwcb.*,
          COALESCE((
            SELECT SUM(CASE WHEN fut.type = 'credit' THEN fut.amount WHEN fut.type = 'debit' THEN -fut.amount END)
            FROM party_transactions fut
            WHERE (fut.created_at, fut._type, fut.id) > (ptwcb.created_at, ptwcb._type, ptwcb.id)
              AND ${FUTURE_DUE_FILTER}
          ), 0) AS future_payments_sum
        FROM party_transactions_with_closing_balance ptwcb
      ),
      transactions_with_row_due AS (
        SELECT twfp.*, LEAST((twfp.closing_balance + twfp.future_payments_sum), 0) AS row_due
        FROM transactions_with_future_payments twfp
      ),
      transactions_with_due AS (
        SELECT twrd.*,
          LAST_VALUE(twrd.row_due) OVER (
            PARTITION BY ${DUE_DAY}
            ORDER BY twrd.created_at ASC, twrd._type ASC, twrd.id ASC
            ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
          ) AS due_amount
        FROM transactions_with_row_due twrd
      )
    SELECT twfp.*, twfp.due_amount,
      json_build_object('id', a.id, 'name', a.name) AS account
    FROM transactions_with_due twfp
    LEFT JOIN accounts a ON a.id = twfp.account_id AND twfp._type = 'party_payment'
    WHERE ${whereClause}
    ORDER BY (${LIST_DAY}) DESC, twfp.created_at DESC, twfp.id DESC
  `, pm.values);
};

exports.getPartyTransactionsForExport = getPartyTransactionsForExport;

exports.controller = async (req, res, next) => {
  const { party_id } = req.params;
  const db = await Database.getConnection();
  try {
    const transactions = await getPartyTransactionsForExport(db, {
      party_id,
      ...req.customQuery,
      user: req.user,
    });
    res.status(200).json(transactions);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
