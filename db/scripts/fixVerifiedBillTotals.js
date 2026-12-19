const path = require('path');
const { Pool } = require('pg');

require('dotenv').config({
  path: path.join(__dirname, '../../.env'),
  override: true,
});

const { calcBillTotal } = require('../../src/utils/billTotalCalc');

const APPLY = process.argv.includes('--apply');
const storeArg = process.argv.find((a) => a.startsWith('--store-id='));
const partyArg = process.argv.find((a) => a.startsWith('--party-id='));
const txnArg = process.argv.find((a) => a.startsWith('--transaction-id='));
const STORE_ID = storeArg ? storeArg.split('=')[1] : null;
const PARTY_ID = partyArg ? partyArg.split('=')[1] : null;
const TRANSACTION_ID = txnArg ? txnArg.split('=')[1] : null;

const BILL_VERIFY_TYPES = ['sale', 'purchase', 'sale_return', 'purchase_return'];
const META_FLAG = 'verified_bill_total_fixed_at';
const EPSILON = 0.02;

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function amountsDiffer(a, b) {
  return Math.abs(round2(a) - round2(b)) > EPSILON;
}

function partyDeltaForTotalChange(bill, oldTotal, newTotal) {
  const diff = round2(newTotal) - round2(oldTotal);
  if (Math.abs(diff) <= EPSILON) return [];

  switch (bill.type) {
    case 'sale':
      return [{ partyId: bill.party_id, amount: -diff }];
    case 'purchase':
      return [{ partyId: bill.party_id, amount: diff }];
    case 'sale_return':
      return [{ partyId: bill.party_id, amount: diff }];
    case 'purchase_return':
      return [{ partyId: bill.party_id, amount: -diff }];
    default:
      return [];
  }
}

async function loadBills(client) {
  const params = [];
  const filters = [
    't.is_deleted = FALSE',
    't.bill_verified_at IS NOT NULL',
    `t.type = ANY($${params.push(BILL_VERIFY_TYPES)})`,
  ];

  if (STORE_ID) filters.push(`t.store_id = $${params.push(STORE_ID)}`);
  if (PARTY_ID) {
    filters.push(`(t.party_id = $${params.push(PARTY_ID)} OR t.commission_party_id = $${params.push(PARTY_ID)})`);
  }
  if (TRANSACTION_ID) filters.push(`t.id = $${params.push(TRANSACTION_ID)}`);

  const { rows } = await client.query(
    `
    SELECT
      t.id,
      t.type,
      t.store_id,
      t.party_id,
      t.transaction_number,
      t.date,
      t.sub_total,
      t.discount,
      t.cash_discount,
      t.tax,
      t.total,
      t.additional_charges,
      t.currency_rate,
      t.commission_party_id,
      t.commission_amount,
      t.bill_verified_at,
      t.meta,
      p.name AS party_name,
      COALESCE((
        SELECT SUM(ti.total)::numeric
        FROM transaction_items ti
        WHERE ti.transaction_id = t.id
      ), 0) AS items_sub_total
    FROM transactions t
    LEFT JOIN parties p ON p.id = t.party_id
    WHERE ${filters.join(' AND ')}
    ORDER BY t.bill_verified_at ASC, t.date ASC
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
    const fixes = [];
    const partyTotals = new Map();

    for (const bill of bills) {
      const subTotal = Number(bill.items_sub_total) || 0;
      const correctTotal = calcBillTotal(bill.type, {
        subTotal,
        discount: bill.discount,
        cash_discount: bill.cash_discount,
        tax: bill.tax,
        additional_charges: bill.additional_charges || [],
        currency_rate: bill.currency_rate,
        commission_amount: bill.commission_amount,
      });

      const storedTotal = Number(bill.total) || 0;
      const storedSubTotal = Number(bill.sub_total) || 0;
      const needsTotalFix = amountsDiffer(storedTotal, correctTotal);
      const needsSubTotalFix = amountsDiffer(storedSubTotal, subTotal);

      if (!needsTotalFix && !needsSubTotalFix) continue;

      const deltas = partyDeltaForTotalChange(bill, storedTotal, correctTotal);
      fixes.push({
        bill,
        subTotal,
        correctTotal,
        storedTotal,
        storedSubTotal,
        deltas,
        alreadyFixed: Boolean(bill.meta?.[META_FLAG]),
      });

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
    if (TRANSACTION_ID) console.log(`Transaction filter: ${TRANSACTION_ID}`);
    console.log(`Verified bills needing fix: ${fixes.length}`);

    if (!fixes.length) {
      console.log('\nNothing to fix.');
      return;
    }

    console.log('\nBills:');
    for (const fix of fixes) {
      const { bill, storedTotal, correctTotal, storedSubTotal, subTotal } = fix;
      const rate = Number(bill.currency_rate) || 1;
      const charges = (bill.additional_charges || []).reduce((s, c) => s + Number(c?.amount || 0), 0);
      console.log(
        `  ${bill.type} ${bill.transaction_number} | ${bill.party_name || bill.party_id}`,
      );
      console.log(
        `    sub_total: ${storedSubTotal} → ${round2(subTotal)} | total: ${storedTotal} → ${round2(correctTotal)} | rate=${rate} charges=${round2(charges)}`,
      );
      if (fix.deltas.length) {
        const deltaStr = fix.deltas
          .map((d) => `${partyNames.get(d.partyId) || d.partyId}: ${d.amount >= 0 ? '+' : ''}${round2(d.amount)}`)
          .join(', ');
        console.log(`    party balance: ${deltaStr}`);
      }
    }

    console.log('\nParty balance adjustments (net):');
    for (const [partyId, amount] of [...partyTotals.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      console.log(`  ${partyNames.get(partyId) || partyId}: ${amount >= 0 ? '+' : ''}${round2(amount)}`);
    }

    if (!APPLY) {
      console.log('\nDry-run only. Re-run with --apply to write changes.');
      return;
    }

    await client.query('BEGIN');
    const appliedAt = new Date().toISOString();

    for (const fix of fixes) {
      const { bill, subTotal, correctTotal } = fix;
      await client.query(
        `
        UPDATE transactions
        SET
          sub_total = $1,
          total = $2,
          meta = COALESCE(meta, '{}'::jsonb) || $3::jsonb,
          updated_at = NOW()
        WHERE id = $4
        `,
        [
          round2(subTotal),
          round2(correctTotal),
          JSON.stringify({ [META_FLAG]: appliedAt }),
          bill.id,
        ],
      );
    }

    for (const [partyId, amount] of partyTotals.entries()) {
      if (!amount) continue;
      await client.query(
        'UPDATE parties SET balance = balance + $1 WHERE id = $2',
        [round2(amount), partyId],
      );
    }

    await client.query('COMMIT');
    console.log(`\nDone. Fixed ${fixes.length} verified bill(s).`);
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
