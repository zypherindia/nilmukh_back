#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Recompute FIFO for purchase bills — commission deducted from line cost
 * (same logic as fiforatecalculate.service.js).
 *
 *   node db/scripts/fixPurchaseFifoCommission.js              # dry-run
 *   node db/scripts/fixPurchaseFifoCommission.js --apply
 *   node db/scripts/fixPurchaseFifoCommission.js --apply --store-id=<uuid>
 *   node db/scripts/fixPurchaseFifoCommission.js --apply --transaction-id=<uuid>
 *
 * Env: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
 */
const path = require('path');
const { Pool } = require('pg');

require('dotenv').config({
  path: path.join(__dirname, '../../.env'),
  override: true,
});

const {
  computeWeightedFifoRate,
  lineQuantity,
  lineCostWithCommission,
} = require('../../src/components/transaction/fiforatecalculate.service');

const APPLY = process.argv.includes('--apply');
const storeArg = process.argv.find((a) => a.startsWith('--store-id='));
const txnArg = process.argv.find((a) => a.startsWith('--transaction-id='));
const STORE_ID = storeArg ? storeArg.split('=')[1] : null;
const TRANSACTION_ID = txnArg ? txnArg.split('=')[1] : null;

const IN_STOCK = new Set(['purchase', 'sale_return', 'stock_receive']);
const OUT_STOCK = new Set(['sale', 'purchase_return', 'stock_send']);
const META_FLAG = 'purchase_fifo_commission_deduct_at';

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

function round2(n) {
  return Number(Number(n).toFixed(2));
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
        transaction_id: row.transaction_id,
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

async function main() {
  const client = await pool.connect();

  try {
    const params = [];
    const filters = [
      't.is_deleted = FALSE',
      "t.type = 'purchase'",
      'COALESCE(t.commission_amount, 0) > 0',
    ];

    if (STORE_ID) filters.push(`t.store_id = $${params.push(STORE_ID)}`);
    if (TRANSACTION_ID) filters.push(`t.id = $${params.push(TRANSACTION_ID)}`);

    const { rows: commissionBills } = await client.query(
      `
      SELECT t.id, t.transaction_number, t.commission_amount, t.meta
      FROM transactions t
      WHERE ${filters.join(' AND ')}
      ORDER BY t.created_at ASC
      `,
      params,
    );

    if (!commissionBills.length) {
      console.log('No purchase bills with commission found.');
      return;
    }

    const affectedTxIds = commissionBills.map((b) => b.id);
    const purchaseBillLineCostTotal = await loadPurchaseBillLineCostTotals(client, affectedTxIds);

    const replayParams = [];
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
      [affectedTxIds, ...replayParams],
    );

    const byProduct = new Map();
    for (const row of rows) {
      const key = `${row.store_id}:${row.product_id}`;
      if (!byProduct.has(key)) byProduct.set(key, []);
      byProduct.get(key).push(row);
    }

    const allPurchaseTxIds = [
      ...new Set(rows.filter((r) => r.type === 'purchase').map((r) => r.transaction_id)),
    ];
    const fullBillLineCostTotals = await loadPurchaseBillLineCostTotals(client, allPurchaseTxIds);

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
          {
            fifo: round2(r.purchase_fifo_rate),
            price: round2(r.purchase_price),
          },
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

    const billsToMark = commissionBills.filter((b) => !b.meta?.[META_FLAG]);

    console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY-RUN'}`);
    if (STORE_ID) console.log(`Store filter: ${STORE_ID}`);
    if (TRANSACTION_ID) console.log(`Transaction filter: ${TRANSACTION_ID}`);
    console.log(`Purchase bills with commission: ${commissionBills.length}`);
    console.log(`Products replayed: ${byProduct.size}`);
    console.log(`Transaction lines to update: ${itemUpdates.length}`);
    console.log(`product_store_details to update: ${catalogToWrite.length}`);

    console.log('\nCommission bills:');
    for (const bill of commissionBills.slice(0, 20)) {
      const lineTotal = purchaseBillLineCostTotal.get(bill.id) || 0;
      console.log(
        `  ${bill.transaction_number} | commission ${bill.commission_amount} | line total ${round2(lineTotal)} | fifo base ${round2(lineTotal - Number(bill.commission_amount))}`,
      );
    }
    if (commissionBills.length > 20) {
      console.log(`  ... and ${commissionBills.length - 20} more bills`);
    }

    const preview = itemUpdates.filter((u) => u.type === 'purchase').slice(0, 15);
    if (preview.length) {
      console.log('\nSample purchase line FIFO updates:');
      for (const u of preview) {
        console.log(`  item ${u.id} → fifo ${u.fifo}`);
      }
      if (itemUpdates.length > preview.length) {
        console.log(`  ... and ${itemUpdates.length - preview.length} more lines`);
      }
    }

    if (!itemUpdates.length && !catalogToWrite.length) {
      console.log('\nNothing to fix — FIFO already matches commission logic.');
      return;
    }

    if (!APPLY) {
      console.log('\nDry-run only. Re-run with --apply to write changes.');
      return;
    }

    await client.query('BEGIN');
    const appliedAt = new Date().toISOString();

    for (const u of itemUpdates) {
      await client.query(
        'UPDATE transaction_items SET purchase_fifo_rate = $1 WHERE id = $2',
        [u.fifo, u.id],
      );
    }

    for (const c of catalogToWrite) {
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

    for (const bill of billsToMark) {
      await client.query(
        `
        UPDATE transactions
        SET meta = COALESCE(meta, '{}'::jsonb) || $1::jsonb, updated_at = NOW()
        WHERE id = $2
        `,
        [JSON.stringify({ [META_FLAG]: appliedAt }), bill.id],
      );
    }

    await client.query('COMMIT');
    console.log('\nDone.');
    console.log(`Updated ${itemUpdates.length} transaction line(s).`);
    console.log(`Updated ${catalogToWrite.length} product_store_details row(s).`);
    console.log(`Marked ${billsToMark.length} commission bill(s) as fixed.`);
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
