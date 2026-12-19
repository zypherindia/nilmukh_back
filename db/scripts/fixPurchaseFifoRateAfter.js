#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Recompute FIFO using rate-after + bill discount (NO commission deduction).
 *
 * Flow:
 *   FIFO cost/unit = rate × (1 − lineDiscount%)
 *                  − share of (bill% discount + cash_discount) on line nets
 *   purchase_price (catalog) stays the main bill rate
 *
 *   node db/scripts/fixPurchaseFifoRateAfter.js              # dry-run
 *   node db/scripts/fixPurchaseFifoRateAfter.js --apply
 *   node db/scripts/fixPurchaseFifoRateAfter.js --apply --store-id=<uuid>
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
  lineRate,
  lineCostForFifo,
} = require('../../src/components/transaction/fiforatecalculate.service');

const APPLY = process.argv.includes('--apply');
const storeArg = process.argv.find((a) => a.startsWith('--store-id='));
const STORE_ID = storeArg ? storeArg.split('=')[1] : null;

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
  return Number(Number(n).toFixed(2));
}

async function loadPurchaseBillMeta(client, transactionIds) {
  const netTotal = new Map();
  const opts = new Map();
  if (!transactionIds.length) return { netTotal, opts };

  const { rows } = await client.query(
    `
    SELECT
      t.id AS transaction_id,
      t.discount AS bill_discount,
      t.cash_discount,
      SUM(
        COALESCE(NULLIF(ti.total_quantity, 0), COALESCE(ti.box, 0) * COALESCE(ti.box_quantity, 0))
        * COALESCE(ti.rate, 0)
        * (1 - COALESCE(ti.discount, 0) / 100.0)
      )::numeric AS line_net_total
    FROM transaction_items ti
    INNER JOIN transactions t ON t.id = ti.transaction_id
    WHERE t.id = ANY($1::uuid[])
      AND t.type = 'purchase'
      AND t.is_deleted = FALSE
    GROUP BY t.id, t.discount, t.cash_discount
    `,
    [transactionIds],
  );

  for (const row of rows) {
    netTotal.set(row.transaction_id, Number(row.line_net_total) || 0);
    opts.set(row.transaction_id, {
      discount: Number(row.bill_discount) || 0,
      cash_discount: Number(row.cash_discount) || 0,
    });
  }
  return { netTotal, opts };
}

function replayProductLines(lines, purchaseBillNetTotal, purchaseBillOpts) {
  const state = { qty: 0, rate: 0 };
  const updates = [];
  let latestPurchasePrice = 0;

  for (const row of lines) {
    const qty = lineQuantity(row);
    if (qty <= 0) continue;

    let fifo;

    if (row.type === 'purchase') {
      const billOpts = purchaseBillOpts.get(row.transaction_id) || {
        discount: 0,
        cash_discount: 0,
      };
      const lineCost = lineCostForFifo(
        row,
        purchaseBillNetTotal.get(row.transaction_id) || 0,
        billOpts.discount,
        billOpts.cash_discount,
      );
      fifo = computeWeightedFifoRate(state.qty, state.rate, qty, lineCost);
      state.rate = fifo;
      state.qty += qty;
      latestPurchasePrice = round2(lineRate(row));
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
  const stats = { items: 0, catalog: 0 };

  try {
    const params = [];
    let storeFilter = '';
    if (STORE_ID) {
      params.push(STORE_ID);
      storeFilter = `AND t.store_id = $${params.length}`;
    }

    const { rows } = await client.query(
      `
      SELECT
        ti.id AS item_id,
        ti.product_id,
        t.store_id,
        t.id AS transaction_id,
        t.type,
        ti.total_quantity,
        ti.box,
        ti.box_quantity,
        ti.rate,
        ti.discount,
        ti.purchase_fifo_rate
      FROM transaction_items ti
      INNER JOIN transactions t ON t.id = ti.transaction_id
      WHERE t.is_deleted = FALSE
        AND t.type IN (
          'sale', 'purchase', 'purchase_return', 'sale_return',
          'stock_send', 'stock_receive'
        )
        ${storeFilter}
      ORDER BY t.store_id, ti.product_id, t.created_at ASC,
        COALESCE(ti.line_serial, 0) ASC, ti.id ASC
      `,
      params,
    );

    const purchaseTxIds = [
      ...new Set(rows.filter((r) => r.type === 'purchase').map((r) => r.transaction_id)),
    ];
    const { netTotal, opts } = await loadPurchaseBillMeta(client, purchaseTxIds);

    const byProduct = new Map();
    for (const row of rows) {
      const key = `${row.store_id}:${row.product_id}`;
      if (!byProduct.has(key)) byProduct.set(key, []);
      byProduct.get(key).push(row);
    }

    const itemUpdates = [];
    const catalogUpdates = new Map();

    for (const productLines of byProduct.values()) {
      const { updates, catalog } = replayProductLines(productLines, netTotal, opts);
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

    stats.items = itemUpdates.length;
    stats.catalog = catalogToWrite.length;

    console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY-RUN'}${STORE_ID ? ` (store ${STORE_ID})` : ''}`);
    console.log(`Products replayed: ${byProduct.size}`);
    console.log(`Transaction lines to update: ${stats.items}`);
    console.log(`product_store_details to update: ${stats.catalog}`);

    for (const u of itemUpdates.slice(0, 15)) {
      console.log(`  item ${u.id} → fifo ${u.fifo}`);
    }
    if (itemUpdates.length > 15) {
      console.log(`  ... and ${itemUpdates.length - 15} more lines`);
    }

    if (!itemUpdates.length && !catalogToWrite.length) {
      console.log('Nothing to fix.');
      return;
    }

    if (!APPLY) {
      console.log('\nRe-run with --apply to write changes.');
      return;
    }

    await client.query('BEGIN');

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

    await client.query('COMMIT');
    console.log('\nDone.');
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
