/**
 * Reset all transaction bunch data so rows show again on the Transactions tab.
 * Keeps transaction_bunches table/columns — only clears data and flags.
 *
 * Usage (from sadhna-back):
 *   node db/scripts/resetTransactionBunches.js              # dry-run
 *   node db/scripts/resetTransactionBunches.js --apply      # execute
 *   node db/scripts/resetTransactionBunches.js --apply --party-id=<uuid>
 *   node db/scripts/resetTransactionBunches.js --apply --store-id=<uuid>
 */
const path = require('path');
const { Pool } = require('pg');

require('dotenv').config({
  path: path.join(__dirname, '../../.env'),
  override: true,
});

const APPLY = process.argv.includes('--apply');
const storeArg = process.argv.find((a) => a.startsWith('--store-id='));
const partyArg = process.argv.find((a) => a.startsWith('--party-id='));
const STORE_ID = storeArg ? storeArg.split('=')[1] : null;
const PARTY_ID = partyArg ? partyArg.split('=')[1] : null;

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

function bunchFilter(alias, params) {
  const parts = [];
  if (PARTY_ID) {
    params.push(PARTY_ID);
    parts.push(`${alias}.party_id = $${params.length}`);
  }
  if (STORE_ID) {
    params.push(STORE_ID);
    parts.push(`${alias}.store_id = $${params.length}`);
  }
  return parts.length ? `WHERE ${parts.join(' AND ')}` : '';
}

function linkedFilter(tableAlias, bunchAlias, params) {
  const parts = ['TRUE'];
  if (PARTY_ID) {
    params.push(PARTY_ID);
    parts.push(`${bunchAlias}.party_id = $${params.length}`);
  }
  if (STORE_ID) {
    params.push(STORE_ID);
    parts.push(`${bunchAlias}.store_id = $${params.length}`);
  }
  return parts.join(' AND ');
}

async function countRows(client, sql, params) {
  const row = await client.query(sql, params);
  return Number(row.rows[0]?.count || 0);
}

async function main() {
  const client = await pool.connect();
  try {
    const bunchParams = [];
    const bunchWhere = bunchFilter('tb', bunchParams);

    const bunches = await countRows(
      client,
      `SELECT COUNT(*)::int AS count FROM transaction_bunches tb ${bunchWhere}`,
      bunchParams,
    );

    const atParams = [];
    const atCount = await countRows(client, `
      SELECT COUNT(*)::int AS count
      FROM account_transactions at
      INNER JOIN transaction_bunches tb ON tb.id = at.transaction_bunch_id
      WHERE ${linkedFilter('at', 'tb', atParams)}
    `, atParams);

    const tParams = [];
    const tCount = await countRows(client, `
      SELECT COUNT(*)::int AS count
      FROM transactions t
      INNER JOIN transaction_bunches tb ON tb.id = t.transaction_bunch_id
      WHERE ${linkedFilter('t', 'tb', tParams)}
    `, tParams);

    const cslParams = [];
    const cslCount = await countRows(client, `
      SELECT COUNT(*)::int AS count
      FROM chain_settlement_legs csl
      INNER JOIN transaction_bunches tb ON tb.id = csl.transaction_bunch_id
      WHERE ${linkedFilter('csl', 'tb', cslParams)}
    `, cslParams);

    console.log('Transaction bunch reset (dry-run unless --apply)');
    if (PARTY_ID) console.log(`  party_id: ${PARTY_ID}`);
    if (STORE_ID) console.log(`  store_id: ${STORE_ID}`);
    console.log(`  transaction_bunches rows to delete: ${bunches}`);
    console.log(`  account_transactions to unbunch: ${atCount}`);
    console.log(`  transactions to unbunch: ${tCount}`);
    console.log(`  chain_settlement_legs to unbunch: ${cslCount}`);

    if (!APPLY) {
      console.log('\nDry-run only. Re-run with --apply to write changes.');
      return;
    }

    await client.query('BEGIN');

    const resetAtParams = [];
    await client.query(`
      UPDATE account_transactions at
      SET transaction_bunch_id = NULL, is_transaction_bunch = FALSE
      FROM transaction_bunches tb
      WHERE tb.id = at.transaction_bunch_id
        AND ${linkedFilter('at', 'tb', resetAtParams)}
    `, resetAtParams);

    const resetTParams = [];
    await client.query(`
      UPDATE transactions t
      SET transaction_bunch_id = NULL, is_transaction_bunch = FALSE
      FROM transaction_bunches tb
      WHERE tb.id = t.transaction_bunch_id
        AND ${linkedFilter('t', 'tb', resetTParams)}
    `, resetTParams);

    const resetCslParams = [];
    await client.query(`
      UPDATE chain_settlement_legs csl
      SET transaction_bunch_id = NULL, is_transaction_bunch = FALSE
      FROM transaction_bunches tb
      WHERE tb.id = csl.transaction_bunch_id
        AND ${linkedFilter('csl', 'tb', resetCslParams)}
    `, resetCslParams);

    const deleteParams = [];
    const deleteWhere = bunchFilter('tb', deleteParams);
    await client.query(`DELETE FROM transaction_bunches tb ${deleteWhere}`, deleteParams);

    // Clear any stray flags left without a bunch row
    const orphanAt = PARTY_ID ? 'AND associated_party_id = $1' : '';
    const orphanAtParams = PARTY_ID ? [PARTY_ID] : [];
    await client.query(`
      UPDATE account_transactions
      SET transaction_bunch_id = NULL, is_transaction_bunch = FALSE
      WHERE (is_transaction_bunch IS TRUE OR transaction_bunch_id IS NOT NULL)
      ${orphanAt}
    `, orphanAtParams);

    const orphanT = PARTY_ID ? 'AND (party_id = $1 OR commission_party_id = $1)' : '';
    const orphanTParams = PARTY_ID ? [PARTY_ID] : [];
    await client.query(`
      UPDATE transactions
      SET transaction_bunch_id = NULL, is_transaction_bunch = FALSE
      WHERE (is_transaction_bunch IS TRUE OR transaction_bunch_id IS NOT NULL)
      ${orphanT}
    `, orphanTParams);

    const orphanCsl = PARTY_ID ? 'AND party_id = $1' : '';
    const orphanCslParams = PARTY_ID ? [PARTY_ID] : [];
    await client.query(`
      UPDATE chain_settlement_legs
      SET transaction_bunch_id = NULL, is_transaction_bunch = FALSE
      WHERE (is_transaction_bunch IS TRUE OR transaction_bunch_id IS NOT NULL)
      ${orphanCsl}
    `, orphanCslParams);

    await client.query('COMMIT');
    console.log('\nDone. All matching bunches cleared; transactions visible on Transactions tab again.');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      /* ignore */
    }
    console.error(err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
