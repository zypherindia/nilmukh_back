#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Backfill completed_at + profit_loss_total for finished stock count sessions.
 *
 *   node db/scripts/backfillStockCountProfitLoss.js           # dry-run
 *   node db/scripts/backfillStockCountProfitLoss.js --apply   # write
 */
const path = require('path');
const { Pool } = require('pg');
const { sumLinePnL } = require('../../src/components/stock-counts/stockCountPnL.service');

require('dotenv').config({ path: path.join(__dirname, '../../.env'), override: true });

const APPLY = process.argv.includes('--apply');

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

async function main() {
  const client = await pool.connect();
  try {
    const sessions = await client.query(`
      SELECT id, store_id, date, updated_at, completed_at, profit_loss_total
      FROM stock_counts
      WHERE is_completed = true
        AND (profit_loss_total IS NULL OR completed_at IS NULL)
      ORDER BY date ASC
    `);

    console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY-RUN'}`);
    console.log(`Sessions to backfill: ${sessions.rows.length}`);

    for (const sc of sessions.rows) {
      const { rows: items } = await client.query(
        `
        SELECT
          sci.expected_quantity,
          sci.expected_boxes,
          sci.actual_quantity,
          sci.actual_boxes,
          COALESCE(NULLIF(psd.purchase_fifo_rate, 0), psd.purchase_price, 0) AS purchase_fifo_rate,
          COALESCE(psd.purchase_price, 0) AS purchase_price
        FROM stock_count_items sci
        LEFT JOIN product_store_details psd
          ON psd.product_id = sci.product_id AND psd.store_id = $2 AND psd.is_active = true
        WHERE sci.stock_count_id = $1
        `,
        [sc.id, sc.store_id],
      );

      const { profit_loss_total: pnl } = sumLinePnL(items.map((item) => ({
        expected_quantity: item.expected_quantity,
        expected_boxes: item.expected_boxes,
        actual_quantity: item.actual_quantity,
        actual_boxes: item.actual_boxes,
        purchase_fifo_rate: item.purchase_fifo_rate,
        purchase_price: item.purchase_price,
      })));
      const rounded = Math.round(pnl * 100) / 100;
      const completedAt = sc.completed_at || sc.updated_at;

      console.log(`  ${sc.id} | P/L ${rounded}`);

      if (APPLY) {
        await client.query(
          `
          UPDATE stock_counts
          SET profit_loss_total = $2, completed_at = COALESCE(completed_at, $3)
          WHERE id = $1
          `,
          [sc.id, rounded, completedAt],
        );
      }
    }

    if (!APPLY && sessions.rows.length) {
      console.log('\nDry-run only. Re-run with --apply to write.');
    } else if (APPLY) {
      console.log('\nDone.');
    }
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
