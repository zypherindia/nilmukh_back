#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Fix old purchase bills for commission-deduct logic (total − commission, not +).
 *
 *   1. Recalculate transactions.total / sub_total
 *   2. Adjust party ledger on verified bills (supplier + commission party)
 *   3. Replay FIFO (commission deducted from line cost)
 *
 *   node db/scripts/fixPurchaseCommissionLogic.js              # dry-run
 *   node db/scripts/fixPurchaseCommissionLogic.js --apply
 *   node db/scripts/fixPurchaseCommissionLogic.js --apply --store-id=<uuid>
 *   node db/scripts/fixPurchaseCommissionLogic.js --apply --transaction-id=<uuid>
 *   node db/scripts/fixPurchaseCommissionLogic.js --apply --skip-fifo
 *
 * Env: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
 */
const path = require('path');
const { Pool } = require('pg');

require('dotenv').config({
  path: path.join(__dirname, '../../.env'),
  override: true,
});

require('module-alias/register');

const { calcBillTotal } = require('../../src/utils/billTotalCalc');
const { partyBalanceDeltas } = require('../../src/components/billVerify/billVerify.service');
const {
  computeWeightedFifoRate,
  lineQuantity,
  lineCostWithCommission,
} = require('../../src/components/transaction/fiforatecalculate.service');

const APPLY = process.argv.includes('--apply');
const SKIP_FIFO = process.argv.includes('--skip-fifo');
const storeArg = process.argv.find((a) => a.startsWith('--store-id='));
const txnArg = process.argv.find((a) => a.startsWith('--transaction-id='));
const STORE_ID = storeArg ? storeArg.split('=')[1] : null;
const TRANSACTION_ID = txnArg ? txnArg.split('=')[1] : null;

const META_FLAG = 'purchase_commission_deduct_fixed_at';
const EPSILON = 0.02;
const IN_STOCK = new Set(['purchase', 'sale_return', 'stock_receive']);
const OUT_STOCK = new Set(['sale', 'purchase_return', 'stock_send']);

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

function addPartyDelta(map, partyId, amount) {
  if (!partyId || !amount) return;
  map.set(partyId, round2((map.get(partyId) || 0) + amount));
}

/** Expected ledger after verify with correct total. */
function expectedVerifiedLedger(bill, correctTotal) {
  return partyBalanceDeltas({
    type: 'purchase',
    party_id: bill.party_id,
    commission_party_id: bill.commission_party_id,
    commission_amount: bill.commission_amount,
    total: correctTotal,
  });
}

/** What verify applied using the stored (wrong) total. */
function actualVerifiedLedger(bill) {
  return partyBalanceDeltas({
    type: 'purchase',
    party_id: bill.party_id,
    commission_party_id: bill.commission_party_id,
    commission_amount: bill.commission_amount,
    total: bill.stored_total,
  });
}

function ledgerCorrectionDeltas(bill, correctTotal) {
  const expected = expectedVerifiedLedger(bill, correctTotal);
  const actual = actualVerifiedLedger(bill);
  const byParty = new Map();

  for (const row of actual) {
    addPartyDelta(byParty, row.partyId, -row.amount);
  }
  for (const row of expected) {
    addPartyDelta(byParty, row.partyId, row.amount);
  }

  return [...byParty.entries()]
    .filter(([, amount]) => Math.abs(amount) > EPSILON)
    .map(([partyId, amount]) => ({ partyId, amount: round2(amount) }));
}

async function loadCommissionPurchaseBills(client) {
  const params = [];
  const filters = [
    't.is_deleted = FALSE',
    "t.type = 'purchase'",
    'COALESCE(t.commission_amount, 0) > 0',
  ];

  if (STORE_ID) filters.push(`t.store_id = $${params.push(STORE_ID)}`);
  if (TRANSACTION_ID) filters.push(`t.id = $${params.push(TRANSACTION_ID)}`);

  const { rows } = await client.query(
    `
    SELECT
      t.id,
      t.store_id,
      t.party_id,
      t.commission_party_id,
      t.commission_amount,
      t.transaction_number,
      t.date,
      t.sub_total,
      t.discount,
      t.cash_discount,
      t.tax,
      t.total AS stored_total,
      t.additional_charges,
      t.currency_rate,
      t.bill_verified_at,
      t.meta,
      p.name AS party_name,
      cp.name AS commission_party_name,
      COALESCE((
        SELECT SUM(ti.total)::numeric
        FROM transaction_items ti
        WHERE ti.transaction_id = t.id
      ), 0) AS items_sub_total
    FROM transactions t
    LEFT JOIN parties p ON p.id = t.party_id
    LEFT JOIN parties cp ON cp.id = t.commission_party_id
    WHERE ${filters.join(' AND ')}
    ORDER BY t.created_at ASC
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

async function loadPurchaseBillLineCostTotals(client, transactionIds) {
  const totals = new Map();
  if (!transactionIds.length) return totals;

  const { rows } = await client.query(
    `
    SELECT
      t.id AS transaction_id,
      SUM(
        COALESCE(NULLIF(ti.total_quantity, 0), COALESCE(ti.box, 0) * COALESCE(ti.box_quantity, 0))
        * COALESCE(ti.rate, 0)
      )::numeric AS line_cost_total
    FROM transaction_items ti
    INNER JOIN transactions t ON t.id = ti.transaction_id
    WHERE t.id = ANY($1::uuid[])
      AND t.type = 'purchase'
      AND t.is_deleted = FALSE
    GROUP BY t.id
    `,
    [transactionIds],
  );

  for (const row of rows) {
    totals.set(row.transaction_id, Number(row.line_cost_total) || 0);
  }
  return totals;
}

function replayProductLines(lines, purchaseBillLineCostTotal) {
  const state = { qty: 0, rate: 0 };
  const updates = [];
  let latestPurchasePrice = 0;

  for (const row of lines) {
    const qty = lineQuantity(row);
    if (qty <= 0) continue;

    const rate = Number(row.rate) || 0;
    let fifo;

    if (row.type === 'purchase') {
      const lineCost = lineCostWithCommission(
        qty,
        rate,
        row.commission_amount,
        purchaseBillLineCostTotal.get(row.transaction_id) || 0,
      );
      fifo = computeWeightedFifoRate(state.qty, state.rate, qty, lineCost);
      state.rate = fifo;
      state.qty += qty;
      latestPurchasePrice = round2(rate);
    } else if (IN_STOCK.has(row.type)) {
      fifo = round2(state.rate);
      state.qty += qty;
    } else if (OUT_STOCK.has(row.type)) {
      fifo = round2(state.rate);
      state.qty = Math.max(0, state.qty - qty);
    } else {
      continue;
    }

    const oldFifo = row.purchase_fifo_rate != null ? round2(row.purchase_fifo_rate) : null;
    if (oldFifo !== fifo) {
      updates.push({
        id: row.item_id,
        fifo,
        product_id: row.product_id,
        store_id: row.store_id,
        type: row.type,
      });
    }
  }

  return {
    updates,
    catalog: {
      product_id: lines[0]?.product_id,
      store_id: lines[0]?.store_id,
      fifoRate: round2(state.rate),
      latestPrice: latestPurchasePrice,
    },
  };
}

async function buildFifoFixes(client, billIds) {
  if (!billIds.length) {
    return { itemUpdates: [], catalogToWrite: [] };
  }

  const replayParams = [billIds];
  let replayStoreFilter = '';
  if (STORE_ID) {
    replayParams.push(STORE_ID);
    replayStoreFilter = `AND t.store_id = $${replayParams.length}`;
  }

  const { rows } = await client.query(
    `
    SELECT
      ti.id AS item_id,
      ti.product_id,
      t.id AS transaction_id,
      t.store_id,
      t.type,
      t.commission_amount,
      ti.total_quantity,
      ti.box,
      ti.box_quantity,
      ti.rate,
      ti.purchase_fifo_rate
    FROM transaction_items ti
    INNER JOIN transactions t ON t.id = ti.transaction_id
    WHERE t.is_deleted = FALSE
      AND t.type IN (
        'sale', 'purchase', 'purchase_return', 'sale_return',
        'stock_send', 'stock_receive'
      )
      AND ti.product_id IN (
        SELECT DISTINCT ti2.product_id
        FROM transaction_items ti2
        WHERE ti2.transaction_id = ANY($1::uuid[])
      )
      ${replayStoreFilter}
    ORDER BY t.store_id, ti.product_id, t.created_at ASC,
      COALESCE(ti.line_serial, 0) ASC, ti.id ASC
    `,
    replayParams,
  );

  const allPurchaseTxIds = [
    ...new Set(rows.filter((r) => r.type === 'purchase').map((r) => r.transaction_id)),
  ];
  const fullBillLineCostTotals = await loadPurchaseBillLineCostTotals(client, allPurchaseTxIds);

  const byProduct = new Map();
  for (const row of rows) {
    const key = `${row.store_id}:${row.product_id}`;
    if (!byProduct.has(key)) byProduct.set(key, []);
    byProduct.get(key).push(row);
  }

  const itemUpdates = [];
  const catalogUpdates = new Map();

  for (const productLines of byProduct.values()) {
    const { updates, catalog } = replayProductLines(productLines, fullBillLineCostTotals);
    itemUpdates.push(...updates);
    if (catalog.product_id && catalog.fifoRate >= 0) {
      catalogUpdates.set(`${catalog.store_id}:${catalog.product_id}`, catalog);
    }
  }

  let catalogToWrite = [...catalogUpdates.values()];
  if (catalogToWrite.length) {
    const storeIds = [...new Set(catalogToWrite.map((c) => c.store_id))];
    const productIds = [...new Set(catalogToWrite.map((c) => c.product_id))];
    const { rows: psdRows } = await client.query(
      `
      SELECT product_id, store_id, purchase_fifo_rate, purchase_price
      FROM product_store_details
      WHERE store_id = ANY($1::uuid[]) AND product_id = ANY($2::uuid[])
      `,
      [storeIds, productIds],
    );
    const psdMap = new Map(
      psdRows.map((r) => [
        `${r.store_id}:${r.product_id}`,
        { fifo: round2(r.purchase_fifo_rate), price: round2(r.purchase_price) },
      ]),
    );
    catalogToWrite = catalogToWrite.filter((c) => {
      const cur = psdMap.get(`${c.store_id}:${c.product_id}`);
      if (!cur) return true;
      if (cur.fifo !== c.fifoRate) return true;
      if (c.latestPrice > 0 && cur.price !== c.latestPrice) return true;
      return false;
    });
  }

  return { itemUpdates, catalogToWrite };
}

async function main() {
  const client = await pool.connect();

  try {
    const bills = await loadCommissionPurchaseBills(client);
    if (!bills.length) {
      console.log('No purchase bills with commission found.');
      return;
    }

    const billFixes = [];
    const partyTotals = new Map();

    for (const bill of bills) {
      const subTotal = Number(bill.items_sub_total) || 0;
      const storedTotal = Number(bill.stored_total) || 0;
      const correctTotal = calcBillTotal('purchase', {
        subTotal,
        discount: bill.discount,
        cash_discount: bill.cash_discount,
        tax: bill.tax,
        additional_charges: bill.additional_charges || [],
        currency_rate: bill.currency_rate,
        commission_amount: bill.commission_amount,
      });

      const needsTotalFix = amountsDiffer(storedTotal, correctTotal);
      const needsSubTotalFix = amountsDiffer(Number(bill.sub_total) || 0, subTotal);
      const ledgerDeltas = bill.bill_verified_at
        ? ledgerCorrectionDeltas(bill, correctTotal)
        : [];

      const needsLedgerFix = ledgerDeltas.length > 0;
      if (!needsTotalFix && !needsSubTotalFix && !needsLedgerFix) continue;

      billFixes.push({
        bill,
        subTotal,
        correctTotal,
        storedTotal,
        ledgerDeltas,
        alreadyFixed: Boolean(bill.meta?.[META_FLAG]),
      });

      for (const { partyId, amount } of ledgerDeltas) {
        addPartyDelta(partyTotals, partyId, amount);
      }
    }

    const fifoFixes = SKIP_FIFO
      ? { itemUpdates: [], catalogToWrite: [] }
      : await buildFifoFixes(client, bills.map((b) => b.id));

    const partyIds = [...partyTotals.keys()];
    const partyNames = await loadPartyNames(client, partyIds);

    console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY-RUN'}`);
    if (STORE_ID) console.log(`Store filter: ${STORE_ID}`);
    if (TRANSACTION_ID) console.log(`Transaction filter: ${TRANSACTION_ID}`);
    if (SKIP_FIFO) console.log('FIFO replay: skipped');
    console.log(`Purchase bills with commission: ${bills.length}`);
    console.log(`Bills needing total/ledger fix: ${billFixes.length}`);
    console.log(`FIFO line updates: ${fifoFixes.itemUpdates.length}`);
    console.log(`product_store_details updates: ${fifoFixes.catalogToWrite.length}`);

    if (!billFixes.length && !fifoFixes.itemUpdates.length && !fifoFixes.catalogToWrite.length) {
      console.log('\nNothing to fix.');
      return;
    }

    if (billFixes.length) {
      console.log('\nBills (total + ledger):');
      for (const fix of billFixes) {
        const { bill, storedTotal, correctTotal, subTotal, ledgerDeltas } = fix;
        const commission = Number(bill.commission_amount) || 0;
        const lineInr = round2(subTotal);
        console.log(
          `  ${bill.transaction_number} | ${bill.party_name || bill.party_id}`
          + ` | verified=${bill.bill_verified_at ? 'yes' : 'no'}`,
        );
        console.log(
          `    lines=${lineInr} commission=${round2(commission)}`
          + ` | total: ${storedTotal} → ${round2(correctTotal)}`,
        );
        if (ledgerDeltas.length) {
          const deltaStr = ledgerDeltas
            .map((d) => {
              const name = partyNames.get(d.partyId) || d.partyId;
              return `${name}: ${d.amount >= 0 ? '+' : ''}${round2(d.amount)}`;
            })
            .join(', ');
          console.log(`    ledger: ${deltaStr}`);
        }
      }
    }

    if (partyTotals.size) {
      console.log('\nParty balance adjustments (net):');
      for (const [partyId, amount] of [...partyTotals.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        console.log(`  ${partyNames.get(partyId) || partyId}: ${amount >= 0 ? '+' : ''}${round2(amount)}`);
      }
    }

    const fifoPreview = fifoFixes.itemUpdates.filter((u) => u.type === 'purchase').slice(0, 10);
    if (fifoPreview.length) {
      console.log('\nSample FIFO line updates:');
      for (const u of fifoPreview) {
        console.log(`  item ${u.id} → fifo ${u.fifo}`);
      }
      if (fifoFixes.itemUpdates.length > fifoPreview.length) {
        console.log(`  ... and ${fifoFixes.itemUpdates.length - fifoPreview.length} more lines`);
      }
    }

    if (!APPLY) {
      console.log('\nDry-run only. Re-run with --apply to write changes.');
      return;
    }

    await client.query('BEGIN');
    const appliedAt = new Date().toISOString();

    for (const fix of billFixes) {
      const { bill, subTotal, correctTotal, storedTotal, ledgerDeltas } = fix;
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
          JSON.stringify({
            [META_FLAG]: appliedAt,
            purchase_commission_fix: {
              old_total: round2(storedTotal),
              new_total: round2(correctTotal),
              commission: round2(bill.commission_amount),
              ledger: ledgerDeltas,
            },
          }),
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

    for (const u of fifoFixes.itemUpdates) {
      await client.query(
        'UPDATE transaction_items SET purchase_fifo_rate = $1 WHERE id = $2',
        [u.fifo, u.id],
      );
    }

    for (const c of fifoFixes.catalogToWrite) {
      if (c.latestPrice > 0) {
        await client.query(
          `
          UPDATE product_store_details
          SET purchase_fifo_rate = $1, purchase_price = $2, updated_at = CURRENT_TIMESTAMP
          WHERE product_id = $3 AND store_id = $4
          `,
          [c.fifoRate, c.latestPrice, c.product_id, c.store_id],
        );
      } else {
        await client.query(
          `
          UPDATE product_store_details
          SET purchase_fifo_rate = $1, updated_at = CURRENT_TIMESTAMP
          WHERE product_id = $2 AND store_id = $3
          `,
          [c.fifoRate, c.product_id, c.store_id],
        );
      }
    }

    await client.query('COMMIT');
    console.log('\nDone.');
    console.log(`Fixed ${billFixes.length} bill(s) (total + ledger).`);
    console.log(`Updated ${partyTotals.size} party balance(s).`);
    console.log(`Updated ${fifoFixes.itemUpdates.length} FIFO line(s).`);
    console.log(`Updated ${fifoFixes.catalogToWrite.length} product_store_details row(s).`);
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
