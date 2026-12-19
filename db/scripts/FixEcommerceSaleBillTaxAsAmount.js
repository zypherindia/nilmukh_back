/**
 * Fix old ecommerce sale bills where `tax` was applied as a PERCENTAGE
 * instead of the stored flat GST amount.
 *
 * Ecommerce orders store:
 *   discount      = percent (e.g. 10)
 *   cash_discount = coupon amount
 *   tax           = GST amount (e.g. 30.00), NOT percent
 *
 * Bug: bill total used `(afterDiscount * tax / 100)` instead of `+ tax`.
 *
 * Usage:
 *   node db/scripts/FixEcommerceSaleBillTaxAsAmount.js
 *   node db/scripts/FixEcommerceSaleBillTaxAsAmount.js --apply
 *   node db/scripts/FixEcommerceSaleBillTaxAsAmount.js --store-id=<uuid>
 *   node db/scripts/FixEcommerceSaleBillTaxAsAmount.js --order-id=<uuid>
 *   node db/scripts/FixEcommerceSaleBillTaxAsAmount.js --transaction-id=<uuid>
 *   node db/scripts/FixEcommerceSaleBillTaxAsAmount.js --apply --force
 *
 * Default: dry-run (no writes). Pass --apply to update.
 * --force: also rewrite rows already marked fixed in meta.
 */
const path = require('path');
const { Pool } = require('pg');

require('dotenv').config({
  path: path.join(__dirname, '../../.env'),
  override: true,
});

const { calcBillTotal } = require('../../src/utils/billTotalCalc');

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');
const storeArg = process.argv.find((a) => a.startsWith('--store-id='));
const orderArg = process.argv.find((a) => a.startsWith('--order-id='));
const txnArg = process.argv.find((a) => a.startsWith('--transaction-id='));
const STORE_ID = storeArg ? storeArg.split('=')[1] : null;
const ORDER_ID = orderArg ? orderArg.split('=')[1] : null;
const TRANSACTION_ID = txnArg ? txnArg.split('=')[1] : null;

const META_FLAG = 'ecommerce_tax_amount_fixed_at';
const EPSILON = 0.02;

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function amountsDiffer(a, b) {
  return Math.abs(round2(a) - round2(b)) > EPSILON;
}

function sumCharges(charges) {
  if (!Array.isArray(charges)) return 0;
  return charges.reduce((s, c) => s + (Number(c?.amount) || 0), 0);
}

/** Correct ecommerce total: tax is a flat amount. */
function correctTotal({
  subTotal,
  discount,
  cash_discount,
  tax,
  additional_charges,
}) {
  return round2(calcBillTotal('sale', {
    subTotal,
    discount,
    cash_discount,
    tax,
    additional_charges: additional_charges || [],
    taxAsAmount: true,
  }));
}

/** Buggy total: tax treated as percent (what generateSaleBill used before the fix). */
function buggyPercentTotal({
  subTotal,
  discount,
  cash_discount,
  tax,
  additional_charges,
}) {
  return round2(calcBillTotal('sale', {
    subTotal,
    discount,
    cash_discount,
    tax,
    additional_charges: additional_charges || [],
    taxAsAmount: false,
  }));
}

async function loadRows(client) {
  const params = [];
  const filters = [
    `o."from" = 'ecommerce'`,
    'COALESCE(o.sale_bill, false) = true',
    'o.transaction_id IS NOT NULL',
    't.is_deleted = FALSE',
    `t.type = 'sale'`,
  ];

  if (STORE_ID) filters.push(`o.store_id = $${params.push(STORE_ID)}`);
  if (ORDER_ID) filters.push(`o.id = $${params.push(ORDER_ID)}`);
  if (TRANSACTION_ID) filters.push(`t.id = $${params.push(TRANSACTION_ID)}`);

  const { rows } = await client.query(
    `
    SELECT
      o.id AS order_id,
      o.order_number,
      o.store_id,
      o.party_id,
      o.subtotal AS order_subtotal,
      o.discount AS order_discount,
      o.cash_discount AS order_cash_discount,
      o.tax AS order_tax,
      o.total_amount AS order_total,
      o.additional_charges AS order_charges,
      o.transaction_id,
      t.transaction_number,
      t.sub_total AS txn_sub_total,
      t.discount AS txn_discount,
      t.cash_discount AS txn_cash_discount,
      t.tax AS txn_tax,
      t.total AS txn_total,
      t.additional_charges AS txn_charges,
      t.meta,
      p.name AS party_name,
      COALESCE((
        SELECT SUM(ti.total)::numeric
        FROM transaction_items ti
        WHERE ti.transaction_id = t.id
      ), 0) AS items_sub_total
    FROM orders o
    INNER JOIN transactions t ON t.id = o.transaction_id
    LEFT JOIN parties p ON p.id = o.party_id
    WHERE ${filters.join(' AND ')}
    ORDER BY o.date ASC NULLS LAST, o.created_at ASC
    `,
    params,
  );

  return rows;
}

async function main() {
  const client = await pool.connect();

  try {
    const rows = await loadRows(client);
    const fixes = [];
    let partyNet = new Map();

    for (const row of rows) {
      const alreadyFixed = Boolean(row.meta?.[META_FLAG]);
      if (alreadyFixed && !FORCE) continue;

      // Prefer transaction header numbers (what the bill shows); fall back to order.
      const subTotal = round2(
        Number(row.txn_sub_total) > 0
          ? row.txn_sub_total
          : (Number(row.items_sub_total) > 0 ? row.items_sub_total : row.order_subtotal),
      );
      const discount = Number(row.txn_discount ?? row.order_discount) || 0;
      const cashDiscount = Number(row.txn_cash_discount ?? row.order_cash_discount) || 0;
      const tax = Number(row.txn_tax ?? row.order_tax) || 0;
      const charges = row.txn_charges?.length
        ? row.txn_charges
        : (row.order_charges || []);

      const inputs = {
        subTotal,
        discount,
        cash_discount: cashDiscount,
        tax,
        additional_charges: charges,
      };

      const expected = correctTotal(inputs);
      const asPercent = buggyPercentTotal(inputs);
      const storedTxnTotal = round2(row.txn_total);
      const storedOrderTotal = round2(row.order_total);

      const txnNeedsFix = amountsDiffer(storedTxnTotal, expected);
      const orderNeedsFix = amountsDiffer(storedOrderTotal, expected);

      // Skip clean rows (already correct as amount).
      if (!txnNeedsFix && !orderNeedsFix) continue;

      // Prefer fixing rows that look like the percent bug, or any mismatch vs amount formula.
      const looksLikePercentBug = !amountsDiffer(storedTxnTotal, asPercent)
        || !amountsDiffer(storedOrderTotal, asPercent);

      if (!looksLikePercentBug && !txnNeedsFix && !orderNeedsFix) continue;

      const partyDelta = round2(-(expected - storedTxnTotal)); // sale: balance -= total
      fixes.push({
        row,
        subTotal,
        expected,
        asPercent,
        storedTxnTotal,
        storedOrderTotal,
        txnNeedsFix,
        orderNeedsFix,
        partyDelta,
        alreadyFixed,
        looksLikePercentBug,
      });

      if (row.party_id && Math.abs(partyDelta) > EPSILON) {
        partyNet.set(
          row.party_id,
          round2((partyNet.get(row.party_id) || 0) + partyDelta),
        );
      }
    }

    console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY-RUN'}${FORCE ? ' (force)' : ''}`);
    if (STORE_ID) console.log(`Store filter: ${STORE_ID}`);
    if (ORDER_ID) console.log(`Order filter: ${ORDER_ID}`);
    if (TRANSACTION_ID) console.log(`Transaction filter: ${TRANSACTION_ID}`);
    console.log(`Ecommerce sale bills scanned: ${rows.length}`);
    console.log(`Bills needing fix: ${fixes.length}`);

    if (!fixes.length) {
      console.log('\nNothing to fix.');
      return;
    }

    console.log('\nBills:');
    for (const fix of fixes) {
      const { row } = fix;
      console.log(
        `  order ${row.order_number} → txn ${row.transaction_number} | ${row.party_name || row.party_id}`,
      );
      console.log(
        `    tax=${round2(row.txn_tax ?? row.order_tax)} (amount) | sub=${fix.subTotal} | charges=${round2(sumCharges(row.txn_charges || row.order_charges))}`,
      );
      console.log(
        `    txn total: ${fix.storedTxnTotal} → ${fix.expected}`
        + (fix.looksLikePercentBug ? `  [was percent-calc ≈ ${fix.asPercent}]` : ''),
      );
      if (fix.orderNeedsFix) {
        console.log(`    order total_amount: ${fix.storedOrderTotal} → ${fix.expected}`);
      }
      if (Math.abs(fix.partyDelta) > EPSILON) {
        console.log(
          `    party balance Δ: ${fix.partyDelta >= 0 ? '+' : ''}${fix.partyDelta}`,
        );
      }
      if (fix.alreadyFixed) console.log('    (re-apply via --force)');
    }

    console.log('\nParty balance adjustments (net):');
    if (!partyNet.size) {
      console.log('  (none)');
    } else {
      for (const [partyId, amount] of [...partyNet.entries()].sort((a, b) =>
        a[0].localeCompare(b[0]))) {
        console.log(`  ${partyId}: ${amount >= 0 ? '+' : ''}${amount}`);
      }
    }

    if (!APPLY) {
      console.log('\nDry-run only. Re-run with --apply to write changes.');
      return;
    }

    await client.query('BEGIN');
    const appliedAt = new Date().toISOString();

    for (const fix of fixes) {
      const { row, expected, txnNeedsFix, orderNeedsFix } = fix;

      if (txnNeedsFix) {
        await client.query(
          `
          UPDATE transactions
          SET
            total = $1,
            meta = COALESCE(meta, '{}'::jsonb) || $2::jsonb,
            updated_at = NOW()
          WHERE id = $3
          `,
          [
            expected,
            JSON.stringify({ [META_FLAG]: appliedAt }),
            row.transaction_id,
          ],
        );
      } else {
        await client.query(
          `
          UPDATE transactions
          SET meta = COALESCE(meta, '{}'::jsonb) || $1::jsonb, updated_at = NOW()
          WHERE id = $2
          `,
          [JSON.stringify({ [META_FLAG]: appliedAt }), row.transaction_id],
        );
      }

      if (orderNeedsFix) {
        await client.query(
          `
          UPDATE orders
          SET total_amount = $1, updated_at = NOW()
          WHERE id = $2
          `,
          [expected, row.order_id],
        );
      }
    }

    for (const [partyId, amount] of partyNet.entries()) {
      if (Math.abs(amount) <= EPSILON) continue;
      await client.query(
        'UPDATE parties SET balance = balance + $1 WHERE id = $2',
        [amount, partyId],
      );
    }

    await client.query('COMMIT');
    console.log(`\nDone. Fixed ${fixes.length} ecommerce sale bill(s).`);
    console.log(`Updated ${partyNet.size} party balance(s).`);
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
