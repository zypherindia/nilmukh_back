const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { checkParty } = require('@/utils/partyPermission');
const { loadActiveParty } = require('@/utils/partyActive');
const {
  partyTransactionsCte,
  LEDGER_ORDER,
  ledgerListDaySql,
  toCalendarDateParam,
  computeOpeningBalanceBefore,
  computeCurrentLedgerBalance,
  computeUnbunchedOpeningBalance,
} = require('./partyLedgerBunch.service');

// List Party Transactions

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
  }),

  query: Joi.object({
    limit: Schema.pagination.limit(),
    offset: Schema.pagination.offset(),
    type: Joi.string().valid('credit', 'debit').optional(),
    category: Joi.string().valid(
      'party_payment',
      'chain_settlement',
      'sale',
      'purchase',
      'sale_return',
      'purchase_return',
      'stock_send',
      'stock_receive',
      'purchase_commission',
    ).optional(),
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    store_id: Joi.string().uuid().optional(),
    transaction_bunch_id: Schema.uuid().optional(),
    source: Joi.string().valid('web', 'mobile').optional(),
    sort_by: Joi.string()
      .valid('date', 'created_at', 'amount', 'credit', 'debit', 'closing_balance', 'serial_number', 'category')
      .default('created_at'),
    sort_order: Joi.string().valid('asc', 'desc').default('desc'),
  }),
};

/** Filter by payment/bill date in IST (matches Payment date column). */
const LIST_DAY = ledgerListDaySql('twfp');

/** Only payments/returns/settlements adjust row due (not future sales). */
const FUTURE_DUE_FILTER = `(
  fut._type = 'party_payment'
  OR fut.category IN ('sale_return', 'purchase_return')
  OR fut._type = 'chain_settlement'
)`;

/** Calendar day for due bucket (matches Created at in UI). */
const DUE_DAY = `(twrd.created_at AT TIME ZONE 'Asia/Kolkata')::date`;

const SORT_COLUMNS = {
  date: 'twfp.date',
  created_at: 'twfp.created_at',
  amount: 'twfp.amount',
  credit: 'CASE WHEN twfp.type = \'credit\' THEN twfp.amount ELSE 0 END',
  debit: 'CASE WHEN twfp.type = \'debit\' THEN twfp.amount ELSE 0 END',
  closing_balance: 'twfp.closing_balance',
  serial_number: 'twfp.serial_number',
  category: 'twfp.category',
};

exports.controller = async (req, res, next) => {
  const { party_id } = req.params;
  const {
    limit, offset, type, category, from, to, store_id, transaction_bunch_id, source,
    sort_by = 'created_at', sort_order = 'desc',
  } = req.customQuery;

  const sortCol = SORT_COLUMNS[sort_by] || SORT_COLUMNS.created_at;
  const sortDir = sort_order === 'asc' ? 'ASC' : 'DESC';

  

  const db = await Database.getConnection();

  try {
    const party = await loadActiveParty(db, party_id);

    const isBunchView = !!transaction_bunch_id;
    checkParty(req, party.store_id, party.type, isBunchView ? 'bunch.read' : 'read');

    let ledgerOpeningBalance = null;
    if (isBunchView) {
      const bunch = await db.queryOne(
        'SELECT opening_balance FROM transaction_bunches WHERE id = $1 AND party_id = $2',
        [transaction_bunch_id, party_id],
      );
      if (!bunch) throw new ServerError('NOT_FOUND', 'Transaction bunch not found');
      ledgerOpeningBalance = Number(bunch.opening_balance);
    } else {
      ledgerOpeningBalance = await computeUnbunchedOpeningBalance(db, {
        partyId: party_id,
        storeId: store_id,
      });
    }

    const pm = Database.parameter();
    const partyParam = pm.i(party_id);
    const cteOpts = {
      partyParam,
      storeId: store_id,
      pm,
      onlyUnbunched: !isBunchView,
      bunchId: transaction_bunch_id || null,
    };

    const balanceCte = partyTransactionsCte({ cteName: 'all_ledger_transactions', ...cteOpts });
    const displayCte = partyTransactionsCte({ cteName: 'party_transactions', ...cteOpts });

    let balanceBaseValue = ledgerOpeningBalance;
    if (from) {
      balanceBaseValue = await computeOpeningBalanceBefore(db, {
        partyId: party_id,
        storeId: store_id,
        beforeDate: from,
        dayMode: 'list',
      });
    }
    const balanceBase = pm.i(balanceBaseValue);

    let whereClause = 'TRUE ';
    if (type) whereClause += ` AND twfp.type = ${pm.i(type)}`;
    if (category) whereClause += ` AND twfp.category = ${pm.i(category)}`;
    if (from) whereClause += ` AND (${LIST_DAY}) >= ${pm.i(toCalendarDateParam(from))}::date`;
    if (to) whereClause += ` AND (${LIST_DAY}) <= ${pm.i(toCalendarDateParam(to))}::date`;
    if (source) whereClause += ` AND twfp."from" = ${pm.i(source)}`;

    const transactions = await db.queryAll(`
      WITH
        ${balanceCte},
        ${displayCte},

        ledger_with_balance AS (
          SELECT
            alt.id,
            alt._type,
            alt.account_id,
            alt.serial_number,
            alt.type,
            alt.category,
            alt.date,
            alt.amount,
            alt.description,
            alt.created_at,
            alt.created_by,
            alt."from",
            alt.status,
            alt.chain_settlement_id,
            alt.chain_type,
            (${balanceBase} + SUM(
              CASE
                WHEN alt.type = 'credit' THEN alt.amount
                WHEN alt.type = 'debit' THEN -alt.amount
              END
            ) OVER (ORDER BY ${LEDGER_ORDER.replace(/pt\./g, 'alt.')})) as closing_balance
          FROM all_ledger_transactions alt
          LEFT JOIN parties p ON p.id = alt.party_id
        ),

        party_transactions_with_closing_balance AS (
          SELECT
            pt.id,
            pt._type,
            pt.account_id,
            pt.serial_number,
            pt.type,
            pt.category,
            pt.date,
            pt.amount,
            pt.description,
            pt.created_at,
            pt.created_by,
            pt."from",
            pt.status,
            pt.chain_settlement_id,
            pt.chain_type,
            lwb.closing_balance
          FROM party_transactions pt
          INNER JOIN ledger_with_balance lwb
            ON lwb.id = pt.id AND lwb._type = pt._type
        ),

        transactions_with_future_payments AS (
          SELECT
            ptwcb.*,
            COALESCE((
              SELECT SUM(
                CASE
                  WHEN fut.type = 'credit' THEN fut.amount
                  WHEN fut.type = 'debit' THEN -fut.amount
                  ELSE 0
                END
              )
              FROM party_transactions fut
              WHERE (fut.created_at, fut._type, fut.id) > (
                ptwcb.created_at, ptwcb._type, ptwcb.id
              )
              AND ${FUTURE_DUE_FILTER}
            ), 0) AS future_payments_sum
          FROM party_transactions_with_closing_balance ptwcb
        ),

        transactions_with_row_due AS (
          SELECT
            twfp.*,
            LEAST((twfp.closing_balance + twfp.future_payments_sum), 0) AS row_due
          FROM transactions_with_future_payments twfp
        ),

        transactions_with_due AS (
          SELECT
            twrd.*,
            LAST_VALUE(twrd.row_due) OVER (
              PARTITION BY ${DUE_DAY}
              ORDER BY twrd.created_at ASC, twrd._type ASC, twrd.id ASC
              ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
            ) AS due_amount
          FROM transactions_with_row_due twrd
        )

      SELECT
        twfp.*,
        twfp.due_amount,
        json_build_object(
          'id', a.id,
          'name', a.name  
        ) as account
      FROM transactions_with_due twfp
      LEFT JOIN accounts a 
        ON a.id = twfp.account_id 
        AND twfp._type = 'party_payment'
      WHERE ${whereClause}
      ORDER BY ${sortCol} ${sortDir}, twfp.id ${sortDir}
      LIMIT ${pm.i(limit)} OFFSET ${pm.i(offset)}
    `, pm.values);

    if (Number(offset) === 0) {
      const ledgerCurrentBalance = await computeCurrentLedgerBalance(db, {
        partyId: party_id,
        storeId: store_id,
      });

      if (transactions.length) {
        transactions[0].ledger_opening_balance = ledgerOpeningBalance;
        transactions[0].ledger_current_balance = ledgerCurrentBalance;
        if (from) {
          transactions[0].period_opening_balance = balanceBaseValue;
        }
      } else {
        transactions.push({
          id: null,
          _type: 'ledger_meta',
          ledger_opening_balance: ledgerOpeningBalance,
          ledger_current_balance: ledgerCurrentBalance,
          ...(from ? { period_opening_balance: balanceBaseValue } : {}),
        });
      }
    }

    res.status(200).json(transactions);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};