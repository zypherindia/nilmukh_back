const ServerError = require('@/utils/serverError');
const Database = require('@/service/database');

const LEDGER_ORDER = 'pt.created_at ASC, pt._type ASC, pt.id ASC';
const FUTURE_DUE_FILTER = `(
  fut._type = 'party_payment'
  OR fut.category IN ('sale_return', 'purchase_return')
  OR fut._type = 'chain_settlement'
)`;

function storeFilters(pm, storeId) {
  if (!storeId) return { payments: '', tx: '', chain: '' };
  const sid = pm.i(storeId);
  return {
    payments: `AND account_id IN (SELECT id FROM accounts WHERE store_id = ${sid})`,
    tx: `AND store_id = ${sid}`,
    chain: `AND csl.store_id = ${sid}`,
  };
}

/** Current client due (positive ₹ owed), same logic as party ledger due_amount. */
async function getPartyCurrentDue(db, partyId, storeId = null) {
  const pm = Database.parameter();
  pm.i(partyId);
  const sf = storeFilters(pm, storeId);

  const row = await db.queryOne(`
    WITH party_transactions AS (
      SELECT
        id, 'party_payment'::varchar AS _type, type, category,
        amount, created_at, associated_party_id AS party_id
      FROM account_transactions
      WHERE associated_party_id = $1 AND category = 'party_payment'
      ${sf.payments}

      UNION ALL

      SELECT
        id, 'transaction'::varchar AS _type,
        CASE
          WHEN type = 'sale' THEN 'debit'
          WHEN type = 'sale_return' THEN 'credit'
          ELSE type
        END AS type,
        type AS category, total AS amount, created_at, party_id
      FROM transactions
      WHERE party_id = $1
        AND is_deleted = FALSE
        AND type IN ('sale', 'sale_return')
      ${sf.tx}

      UNION ALL

      SELECT
        csl.id, 'chain_settlement'::varchar AS _type, csl.type,
        'chain_settlement'::varchar AS category, csl.amount,
        cs.created_at, csl.party_id
      FROM chain_settlement_legs csl
      JOIN chain_settlements cs ON cs.id = csl.chain_settlement_id
      WHERE csl.party_id = $1
      ${sf.chain}
    ),
    with_balance AS (
      SELECT
        pt.*,
        p.opening_balance + SUM(
          CASE
            WHEN pt.type = 'credit' THEN pt.amount
            WHEN pt.type = 'debit' THEN -pt.amount
            ELSE 0
          END
        ) OVER (ORDER BY ${LEDGER_ORDER}) AS closing_balance
      FROM party_transactions pt
      JOIN parties p ON p.id = pt.party_id
    ),
    with_future AS (
      SELECT
        wb.*,
        COALESCE((
          SELECT SUM(
            CASE
              WHEN fut.type = 'credit' THEN fut.amount
              WHEN fut.type = 'debit' THEN -fut.amount
              ELSE 0
            END
          )
          FROM party_transactions fut
          WHERE (fut.created_at, fut._type, fut.id) > (wb.created_at, wb._type, wb.id)
            AND ${FUTURE_DUE_FILTER}
        ), 0) AS future_payments_sum
      FROM with_balance wb
    ),
    latest AS (
      SELECT LEAST((closing_balance + future_payments_sum), 0) AS row_due
      FROM with_future
      ORDER BY created_at DESC, _type DESC, id DESC
      LIMIT 1
    )
    SELECT ABS(COALESCE(row_due, 0))::numeric AS due FROM latest
  `, pm.values);

  return Math.max(0, Number(row?.due) || 0);
}

async function hasDueOlderThanDays(db, partyId, dueDays, storeId = null) {
  const params = [partyId, dueDays];
  let storeSql = '';
  if (storeId) {
    params.push(storeId);
    storeSql = `AND store_id = $${params.length}`;
  }

  const row = await db.queryOne(`
    SELECT EXISTS (
      SELECT 1 FROM transactions
      WHERE party_id = $1
        AND type = 'sale'
        AND is_deleted = FALSE
        AND created_at < NOW() - ($2::text || ' days')::interval
        ${storeSql}
    ) AS exists
  `, params);

  return !!row?.exists;
}

/**
 * Block new sale / sale_order when due_limit exceeded or due_days breached.
 */
async function assertCanCreateSaleBill(db, partyId, storeId, billTotal = 0) {
  const party = await db.queryOne(
    'SELECT name, type, due_limit, due_days FROM parties WHERE id = $1',
    [partyId],
  );
  if (!party || party.type !== 'customer') return;

  const dueLimit = Number(party.due_limit) || 0;
  const dueDays = Number(party.due_days) || 0;
  if (dueLimit <= 0 && dueDays <= 0) return;

  const currentDue = await getPartyCurrentDue(db, partyId, storeId);
  const addAmount = Math.max(0, Number(billTotal) || 0);
  const projectedDue = currentDue + addAmount;
  const fmt = (n) => Math.round(n).toLocaleString('en-IN');

  if (dueLimit > 0 && projectedDue > dueLimit) {
    throw new ServerError(
      'ERROR',
      `Cannot create bill for ${party.name}. Outstanding due is ₹${fmt(currentDue)} (limit ₹${fmt(dueLimit)}). Clear old due before creating a new bill.`,
    );
  }

  if (dueDays > 0 && currentDue > 0 && await hasDueOlderThanDays(db, partyId, dueDays, storeId)) {
    throw new ServerError(
      'ERROR',
      `Cannot create bill for ${party.name}. Due of ₹${fmt(currentDue)} is older than ${dueDays} days. Clear old due first.`,
    );
  }
}

module.exports = {
  getPartyCurrentDue,
  assertCanCreateSaleBill,
};
