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

const BILL_VERIFY_TYPES = ['sale', 'purchase', 'sale_return', 'purchase_return'];
const META_FLAG = 'pre_verify_ledger_reversed_at';

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

/** Balance deltas that the OLD bill-save flow applied (not bill-verify). */
function legacyCreatePartyBalanceDeltas(bill) {
  const total = Number(bill.total) || 0;
  const commission = Number(bill.commission_amount) || 0;
  const rows = [];

  switch (bill.type) {
    case 'sale':
      rows.push({ partyId: bill.party_id, amount: -total });
      break;
    case 'purchase':
      rows.push({ partyId: bill.party_id, amount: total });
      if (bill.commission_party_id && commission > 0) {
        rows.push({ partyId: bill.commission_party_id, amount: commission });
      }
      break;
    case 'sale_return':
      rows.push({ partyId: bill.party_id, amount: total });
      break;
    default:
      break;
  }

  return rows;
}

function reverseDeltas(rows) {
  return rows.map(({ partyId, amount }) => ({ partyId, amount: -amount }));
}

async function loadBills(client) {
  const params = [];
  const filters = [
    't.is_deleted = FALSE',
    't.bill_verified_at IS NULL',
    `t.type = ANY($${params.push(BILL_VERIFY_TYPES)})`,
    `COALESCE(t.meta->>'${META_FLAG}', '') = ''`,
  ];

  if (STORE_ID) {
    filters.push(`t.store_id = $${params.push(STORE_ID)}`);
  }
  if (PARTY_ID) {
    filters.push(`(t.party_id = $${params.push(PARTY_ID)} OR t.commission_party_id = $${params.push(PARTY_ID)})`);
  }

  const { rows } = await client.query(
    `
    SELECT
      t.id,
      t.type,
      t.party_id,
      t.total,
      t.commission_party_id,
      t.commission_amount,
      t.transaction_number,
      t.store_id,
      t.date,
      p.name AS party_name
    FROM transactions t
    LEFT JOIN parties p ON p.id = t.party_id
    WHERE ${filters.join(' AND ')}
    ORDER BY t.date ASC, t.created_at ASC
    `,
    params,
  );

  return rows;
}

async function loadPartyNames(client, partyIds) {
  if (!partyIds.length) return new Map();
  const { rows } = await client.query(
    'SELECT id, name FROM parties WHERE id = ANY($1::uuid[])',
    [partyIds],
  );
  return new Map(rows.map((r) => [r.id, r.name]));
}

async function main() {
  const client = await pool.connect();

  try {
    const bills = await loadBills(client);
    const billAdjustments = [];
    const partyTotals = new Map();

    for (const bill of bills) {
      const deltas = reverseDeltas(legacyCreatePartyBalanceDeltas(bill));
      if (!deltas.length) continue;

      billAdjustments.push({ bill, deltas });
      for (const { partyId, amount } of deltas) {
        if (!partyId || amount === 0) continue;
        partyTotals.set(partyId, (partyTotals.get(partyId) || 0) + amount);
      }
    }

    const partyIds = [...partyTotals.keys()];
    const partyNames = await loadPartyNames(client, partyIds);

    console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY-RUN'}`);
    if (STORE_ID) console.log(`Store filter: ${STORE_ID}`);
    if (PARTY_ID) console.log(`Party filter: ${PARTY_ID}`);
    console.log(`Unverified bills to fix: ${billAdjustments.length}`);

    if (!billAdjustments.length) {
      console.log('\nNothing to fix.');
      return;
    }

    console.log('\nBills (reverse save-time ledger):');
    for (const { bill, deltas } of billAdjustments) {
      const deltaStr = deltas
        .map((d) => `${partyNames.get(d.partyId) || d.partyId}: ${d.amount >= 0 ? '+' : ''}${d.amount}`)
        .join(', ');
      console.log(
        `  ${bill.type} ${bill.transaction_number} | ${bill.party_name || bill.party_id} | total ${bill.total} → ${deltaStr}`,
      );
    }

    console.log('\nParty balance adjustments (net):');
    for (const [partyId, amount] of [...partyTotals.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      console.log(`  ${partyNames.get(partyId) || partyId}: ${amount >= 0 ? '+' : ''}${amount}`);
    }

    if (!APPLY) {
      console.log('\nDry-run only. Re-run with --apply to write changes.');
      return;
    }

    await client.query('BEGIN');

    for (const [partyId, amount] of partyTotals.entries()) {
      if (amount === 0) continue;
      await client.query(
        'UPDATE parties SET balance = balance + $1 WHERE id = $2',
        [amount, partyId],
      );
    }

    const appliedAt = new Date().toISOString();
    for (const { bill } of billAdjustments) {
      await client.query(
        `
        UPDATE transactions
        SET
          meta = COALESCE(meta, '{}'::jsonb) || $2::jsonb,
          updated_at = NOW()
        WHERE id = $1
        `,
        [bill.id, JSON.stringify({ [META_FLAG]: appliedAt })],
      );
    }

    await client.query('COMMIT');
    console.log(`\nDone. Reversed save-time ledger on ${billAdjustments.length} bill(s).`);
    console.log(`Updated ${partyTotals.size} party balance(s).`);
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
