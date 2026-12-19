const Database = require('@/service/database');
const { PARTY_LEDGER_BILL_SQL } = require('@/components/billVerify/billVerify.service');

const LEDGER_ORDER = 'pt.created_at ASC, pt._type ASC, pt.id ASC';
const LIST_DATE = `CASE WHEN pt._type = 'party_payment' THEN pt.created_at ELSE pt.date END`;

/** Payment/bill date in IST — for date picker filter and hisab range. */
function ledgerListDaySql(alias = 'pt') {
  return `(${alias}.date AT TIME ZONE 'Asia/Kolkata')::date`;
}

/** Ledger opening day in IST — party_payment by recorded date (matches running balance order). */
function ledgerOpeningDaySql(alias = 'pt') {
  return `CASE
    WHEN ${alias}._type = 'party_payment' THEN (${alias}.created_at AT TIME ZONE 'Asia/Kolkata')::date
    ELSE (${alias}.date AT TIME ZONE 'Asia/Kolkata')::date
  END`;
}

const LIST_DAY = ledgerListDaySql('pt');
const OPENING_DAY = ledgerOpeningDaySql('pt');

function toCalendarDateParam(date) {
  if (!date) return null;
  const str = String(date).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(parsed);
}

function partyTransactionsCte({
  cteName = 'party_transactions', partyParam, storeId, pm, onlyUnbunched = true, bunchId = null,
}) {
  const storeAccountFilter = storeId
    ? `AND account_id IN (SELECT id FROM accounts WHERE store_id = ${pm.i(storeId, 'storeId')})`
    : '';
  const storeBillFilter = storeId ? `AND t.store_id = ${pm.i(storeId, 'storeId')}` : '';
  const storeCommissionFilter = storeId ? `AND t.store_id = ${pm.i(storeId, 'storeId')}` : '';
  const storeChainFilter = storeId ? `AND csl.store_id = ${pm.i(storeId, 'storeId')}` : '';

  let bunchAccountFilter = '';
  let bunchBillFilter = '';
  let bunchCommissionFilter = '';
  let bunchChainFilter = '';

  if (bunchId) {
    bunchAccountFilter = `AND at.transaction_bunch_id = ${pm.i(bunchId, 'bunchId')}`;
    bunchBillFilter = `AND t.transaction_bunch_id = ${pm.i(bunchId, 'bunchId')}`;
    bunchCommissionFilter = `AND t.transaction_bunch_id = ${pm.i(bunchId, 'bunchId')}`;
    bunchChainFilter = `AND csl.transaction_bunch_id = ${pm.i(bunchId, 'bunchId')}`;
  } else if (onlyUnbunched) {
    bunchAccountFilter = 'AND at.is_transaction_bunch IS NOT TRUE';
    bunchBillFilter = 'AND t.is_transaction_bunch IS NOT TRUE';
    bunchCommissionFilter = 'AND t.is_transaction_bunch IS NOT TRUE';
    bunchChainFilter = 'AND csl.is_transaction_bunch IS NOT TRUE';
  }

  return `
    ${cteName} AS (
      SELECT
        at.id, 'party_payment'::varchar AS _type, at.account_id,
        at.serial_number::text AS serial_number, at.type, at.category, at.date,
        at.amount, at.description, at.created_at, at.created_by,
        at.associated_party_id AS party_id, NULL::varchar AS "from", NULL::varchar AS status,
        NULL::uuid AS chain_settlement_id, NULL::varchar AS chain_type,
        at.transaction_bunch_id, at.is_transaction_bunch
      FROM account_transactions at
      WHERE at.associated_party_id = ${partyParam} AND at.category = 'party_payment'
        ${storeAccountFilter} ${bunchAccountFilter}

      UNION ALL

      SELECT
        t.id, 'transaction'::varchar AS _type, NULL::uuid AS account_id,
        t.transaction_number::text AS serial_number,
        (CASE
          WHEN t.type = 'sale' THEN 'debit' WHEN t.type = 'purchase' THEN 'credit'
          WHEN t.type = 'sale_return' THEN 'credit' WHEN t.type = 'purchase_return' THEN 'debit'
          WHEN t.type = 'stock_send' THEN 'debit' WHEN t.type = 'stock_receive' THEN 'credit'
        END) AS type,
        t.type AS category, t.date, t.total AS amount, t.remark AS description,
        t.created_at, t.created_by, t.party_id, NULL::varchar AS "from", NULL::varchar AS status,
        NULL::uuid AS chain_settlement_id, NULL::varchar AS chain_type,
        t.transaction_bunch_id, t.is_transaction_bunch
      FROM transactions t
      WHERE t.party_id = ${partyParam}
        AND t.is_deleted IS NOT TRUE
        AND t.type IN ('sale','purchase','sale_return','purchase_return','stock_send','stock_receive')
        AND ${PARTY_LEDGER_BILL_SQL} ${storeBillFilter} ${bunchBillFilter}

      UNION ALL

      SELECT
        t.id, 'purchase_commission'::varchar AS _type, NULL::uuid AS account_id,
        t.transaction_number::text AS serial_number, 'credit'::varchar AS type,
        'purchase_commission'::varchar AS category, t.date, t.commission_amount AS amount,
        CONCAT('Commission on purchase ', t.transaction_number,
          CASE WHEN sup.name IS NOT NULL THEN CONCAT(' (', sup.name, ')') ELSE '' END) AS description,
        t.created_at, t.created_by, t.commission_party_id AS party_id,
        NULL::varchar AS "from", NULL::varchar AS status,
        NULL::uuid AS chain_settlement_id, NULL::varchar AS chain_type,
        t.transaction_bunch_id, t.is_transaction_bunch
      FROM transactions t
      LEFT JOIN parties sup ON sup.id = t.party_id
      WHERE t.commission_party_id = ${partyParam} AND t.type = 'purchase'
        AND t.is_deleted IS NOT TRUE
        AND COALESCE(t.commission_amount, 0) > 0 AND t.bill_verified_at IS NOT NULL
        ${storeCommissionFilter} ${bunchCommissionFilter}

      UNION ALL

      SELECT
        csl.id, 'chain_settlement'::varchar AS _type, NULL::uuid AS account_id,
        cs.serial_number::text AS serial_number, csl.type, 'chain_settlement'::varchar AS category,
        cs.created_at AS date, csl.amount AS amount, cs.remark AS description,
        cs.created_at, cs.created_by, csl.party_id, NULL::varchar AS "from", cs.status AS status,
        cs.id AS chain_settlement_id, cs.chain_type::varchar AS chain_type,
        csl.transaction_bunch_id, csl.is_transaction_bunch
      FROM chain_settlement_legs csl
      LEFT JOIN chain_settlements cs ON cs.id = csl.chain_settlement_id
      WHERE csl.party_id = ${partyParam} ${storeChainFilter} ${bunchChainFilter}
    )
  `;
}

async function resolveBunchDateRange(db, { partyId, storeId, dateTo }) {
  const toDay = toCalendarDateParam(dateTo);
  const pm = Database.parameter();
  const partyParam = pm.i(partyId);
  const toParam = pm.i(toDay);
  const cte = partyTransactionsCte({ partyParam, storeId, pm, onlyUnbunched: true });

  const row = await db.queryOne(`
    WITH ${cte}
    SELECT MIN(${LIST_DAY})::text AS date_from
    FROM party_transactions pt
    WHERE (${LIST_DAY}) <= ${toParam}::date
  `, pm.values);

  if (!row?.date_from) return null;
  return { dateFrom: row.date_from, dateTo: toDay };
}

async function computeOpeningBalanceBefore(db, {
  partyId, storeId, beforeDate, usePaymentDate = false, dayMode = 'opening',
}) {
  const party = await db.queryOne('SELECT opening_balance FROM parties WHERE id = $1', [partyId]);
  const pm = Database.parameter();
  const partyParam = pm.i(partyId);
  const beforeDay = toCalendarDateParam(beforeDate);
  const beforeParam = pm.i(beforeDay);
  const dayExpr = dayMode === 'list' ? LIST_DAY : (usePaymentDate ? LIST_DAY : OPENING_DAY);
  const cte = partyTransactionsCte({ partyParam, storeId, pm, onlyUnbunched: false });

  const row = await db.queryOne(`
    WITH ${cte}
    SELECT COALESCE(SUM(
      CASE WHEN pt.type = 'credit' THEN pt.amount WHEN pt.type = 'debit' THEN -pt.amount END
    ), 0) AS net_change
    FROM party_transactions pt
    WHERE (${dayExpr}) < ${beforeParam}::date
  `, pm.values);

  return Number(party.opening_balance) + Number(row?.net_change || 0);
}

async function computeCurrentLedgerBalance(db, { partyId, storeId }) {
  const party = await db.queryOne(
    'SELECT opening_balance FROM parties WHERE id = $1',
    [partyId],
  );
  const pm = Database.parameter();
  const partyParam = pm.i(partyId);
  const cte = partyTransactionsCte({
    partyParam,
    storeId,
    pm,
    onlyUnbunched: false,
  });

  const row = await db.queryOne(`
    WITH ${cte}
    SELECT COALESCE(SUM(
      CASE
        WHEN pt.type = 'credit' THEN pt.amount
        WHEN pt.type = 'debit' THEN -pt.amount
        ELSE 0
      END
    ), 0) AS net_change
    FROM party_transactions pt
  `, pm.values);

  return Number(party?.opening_balance || 0) + Number(row?.net_change || 0);
}

/** Opening for unbunched ledger: last hisab closing, else party opening. */
async function computeUnbunchedOpeningBalance(db, { partyId, storeId }) {
  const party = await db.queryOne('SELECT opening_balance FROM parties WHERE id = $1', [partyId]);
  let sql = `
    SELECT closing_balance
    FROM transaction_bunches
    WHERE party_id = $1
  `;
  const params = [partyId];
  if (storeId) {
    sql += ' AND store_id = $2';
    params.push(storeId);
  }
  sql += ' ORDER BY date_to DESC, created_at DESC LIMIT 1';

  const bunch = await db.queryOne(sql, params);
  if (bunch) return Number(bunch.closing_balance);
  return Number(party?.opening_balance || 0);
}

async function computeBunchSummary(db, { partyId, storeId, dateTo, dateFrom }) {
  const range = dateFrom
    ? {
      dateFrom: toCalendarDateParam(dateFrom),
      dateTo: toCalendarDateParam(dateTo),
    }
    : await resolveBunchDateRange(db, { partyId, storeId, dateTo });

  if (!range) {
    return {
      date_from: null,
      date_to: toCalendarDateParam(dateTo),
      opening_balance: 0,
      closing_balance: 0,
      total_credit: 0,
      total_debit: 0,
      transaction_count: 0,
    };
  }

  const { dateFrom: resolvedFrom, dateTo: resolvedTo } = range;
  const openingBalance = await computeOpeningBalanceBefore(db, {
    partyId, storeId, beforeDate: resolvedFrom, dayMode: 'list',
  });

  const pm = Database.parameter();
  const partyParam = pm.i(partyId);
  const fromParam = pm.i(resolvedFrom);
  const toParam = pm.i(resolvedTo);
  const cte = partyTransactionsCte({ partyParam, storeId, pm, onlyUnbunched: true });

  const totals = await db.queryOne(`
    WITH ${cte}
    SELECT
      COUNT(*)::int AS transaction_count,
      COALESCE(SUM(CASE WHEN pt.type = 'credit' THEN pt.amount ELSE 0 END), 0) AS total_credit,
      COALESCE(SUM(CASE WHEN pt.type = 'debit' THEN pt.amount ELSE 0 END), 0) AS total_debit
    FROM party_transactions pt
    WHERE (${LIST_DAY}) >= ${fromParam}::date AND (${LIST_DAY}) <= ${toParam}::date
  `, pm.values);

  const totalCredit = Number(totals?.total_credit || 0);
  const totalDebit = Number(totals?.total_debit || 0);

  return {
    date_from: resolvedFrom,
    date_to: resolvedTo,
    opening_balance: openingBalance,
    closing_balance: openingBalance + totalCredit - totalDebit,
    total_credit: totalCredit,
    total_debit: totalDebit,
    transaction_count: totals?.transaction_count || 0,
  };
}

function bunchUpdateParams({ bunchId, partyId, storeId, dateFrom, dateTo }) {
  const pm = Database.parameter();
  const bunchParam = pm.i(bunchId);
  const partyParam = pm.i(partyId);
  const fromParam = pm.i(toCalendarDateParam(dateFrom));
  const toParam = pm.i(toCalendarDateParam(dateTo));
  const storeParam = storeId ? pm.i(storeId) : null;
  return { pm, bunchParam, partyParam, fromParam, toParam, storeParam };
}

async function markTransactionsInBunch(db, {
  bunchId, partyId, storeId, dateFrom, dateTo,
}) {
  const accountPm = bunchUpdateParams({ bunchId, partyId, storeId, dateFrom, dateTo });
  await db.query(`
    UPDATE account_transactions
    SET transaction_bunch_id = ${accountPm.bunchParam}, is_transaction_bunch = true
    WHERE associated_party_id = ${accountPm.partyParam} AND category = 'party_payment'
      AND is_transaction_bunch IS NOT TRUE
      AND (date AT TIME ZONE 'Asia/Kolkata')::date >= ${accountPm.fromParam}::date
      AND (date AT TIME ZONE 'Asia/Kolkata')::date <= ${accountPm.toParam}::date
      ${accountPm.storeParam
    ? `AND account_id IN (SELECT id FROM accounts WHERE store_id = ${accountPm.storeParam})`
    : ''}
  `, accountPm.pm.values);

  const billPm = bunchUpdateParams({ bunchId, partyId, storeId, dateFrom, dateTo });
  await db.query(`
    UPDATE transactions t
    SET transaction_bunch_id = ${billPm.bunchParam}, is_transaction_bunch = true
    WHERE is_transaction_bunch IS NOT TRUE
      AND (t.date AT TIME ZONE 'Asia/Kolkata')::date >= ${billPm.fromParam}::date
      AND (t.date AT TIME ZONE 'Asia/Kolkata')::date <= ${billPm.toParam}::date
      ${billPm.storeParam ? `AND store_id = ${billPm.storeParam}` : ''}
      AND (
        (t.party_id = ${billPm.partyParam} AND t.type IN (
          'sale','purchase','sale_return','purchase_return','stock_send','stock_receive'
        ) AND ${PARTY_LEDGER_BILL_SQL})
        OR (t.commission_party_id = ${billPm.partyParam} AND t.type = 'purchase'
          AND COALESCE(t.commission_amount, 0) > 0 AND t.bill_verified_at IS NOT NULL)
      )
  `, billPm.pm.values);

  const chainPm = bunchUpdateParams({ bunchId, partyId, storeId, dateFrom, dateTo });
  await db.query(`
    UPDATE chain_settlement_legs csl
    SET transaction_bunch_id = ${chainPm.bunchParam}, is_transaction_bunch = true
    FROM chain_settlements cs
    WHERE cs.id = csl.chain_settlement_id AND csl.party_id = ${chainPm.partyParam}
      AND csl.is_transaction_bunch IS NOT TRUE
      AND (cs.created_at AT TIME ZONE 'Asia/Kolkata')::date >= ${chainPm.fromParam}::date
      AND (cs.created_at AT TIME ZONE 'Asia/Kolkata')::date <= ${chainPm.toParam}::date
      ${chainPm.storeParam ? `AND csl.store_id = ${chainPm.storeParam}` : ''}
  `, chainPm.pm.values);
}

module.exports = {
  partyTransactionsCte,
  LIST_DATE,
  LIST_DAY,
  OPENING_DAY,
  ledgerListDaySql,
  ledgerOpeningDaySql,
  toCalendarDateParam,
  LEDGER_ORDER,
  resolveBunchDateRange,
  computeOpeningBalanceBefore,
  computeCurrentLedgerBalance,
  computeBunchSummary,
  computeUnbunchedOpeningBalance,
  markTransactionsInBunch,
};
