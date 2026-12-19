#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Fix old bug: inventories.booked was stored as piece qty instead of boxes
 * for active ecommerce/admin orders (accept / out_for_delivery, no sale bill).
 *
 * Recalculates booked as BOX count from order_items.box.
 *
 *   node db/scripts/FixEcommerceBookedBoxes.js                  # dry-run
 *   node db/scripts/FixEcommerceBookedBoxes.js --apply          # write
 *   node db/scripts/FixEcommerceBookedBoxes.js --apply --store-id=<uuid>
 *
 * Env: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (sadhna-back/.env)
 */
const path = require('path');
const { Pool } = require('pg');

require('dotenv').config({
  path: path.join(__dirname, '../../.env'),
  override: true,
});

const APPLY = process.argv.includes('--apply');
const storeArg = process.argv.find((a) => a.startsWith('--store-id='));
const STORE_ID = storeArg ? storeArg.split('=')[1] : null;

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

/** inventories.booked = box count (never qty * box_quantity). */
const ORDER_BOOK_BOXES = `
  COALESCE(
    NULLIF(oi.box, 0),
    CASE
      WHEN COALESCE(NULLIF(oi.box_quantity, 0), 0) > 0
        THEN COALESCE(NULLIF(oi.total_quantity, 0), 0) / NULLIF(oi.box_quantity, 0)
      ELSE COALESCE(NULLIF(oi.total_quantity, 0), 0)
    END,
    0
  )
`;

async function main() {
  const client = await pool.connect();
  try {
    const params = [];
    let storeFilter = '';
    if (STORE_ID) {
      params.push(STORE_ID);
      storeFilter = `AND o.store_id = $${params.length}`;
    }

    const { rows: mismatches } = await client.query(
      `
      WITH expected_booked AS (
        SELECT
          o.store_id,
          oi.product_id,
          SUM(${ORDER_BOOK_BOXES})::numeric AS booked_boxes
        FROM orders o
        INNER JOIN order_items oi ON oi.order_id = o.id
        WHERE o.status IN ('accept', 'out_for_delivery')
          AND o.merged_into_order_id IS NULL
          AND COALESCE(o.sale_bill, false) = false
          ${storeFilter}
        GROUP BY o.store_id, oi.product_id
      )
      SELECT
        i.store_id,
        i.product_id,
        s.name AS store_name,
        COALESCE(NULLIF(TRIM(p.product_title), ''), p.name) AS product_name,
        COALESCE(i.booked, 0) AS old_booked,
        COALESCE(eb.booked_boxes, 0) AS new_booked
      FROM inventories i
      LEFT JOIN expected_booked eb
        ON eb.store_id = i.store_id AND eb.product_id = i.product_id
      LEFT JOIN stores s ON s.id = i.store_id
      LEFT JOIN products p ON p.id = i.product_id
      WHERE COALESCE(i.booked, 0) IS DISTINCT FROM COALESCE(eb.booked_boxes, 0)
        ${STORE_ID ? `AND i.store_id = $1` : ''}
      ORDER BY s.name, product_name
      `,
      params,
    );

    console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY-RUN'}`);
    console.log(`Store: ${STORE_ID || 'all'}`);
    console.log(`Booked mismatches (qty → boxes): ${mismatches.length}`);

    mismatches.slice(0, 40).forEach((r) => {
      console.log(
        `  ${r.store_name || r.store_id} / ${r.product_name || r.product_id}: ${r.old_booked} → ${r.new_booked}`,
      );
    });
    if (mismatches.length > 40) {
      console.log(`  ... and ${mismatches.length - 40} more`);
    }

    if (!mismatches.length) {
      console.log('Nothing to fix.');
      return;
    }

    if (!APPLY) {
      console.log('\nRe-run with --apply to write changes.');
      return;
    }

    await client.query('BEGIN');

    const applyParams = [];
    let applyStore = '';
    if (STORE_ID) {
      applyParams.push(STORE_ID);
      applyStore = `AND i.store_id = $${applyParams.length}`;
    }

    const updated = await client.query(
      `
      WITH expected_booked AS (
        SELECT
          o.store_id,
          oi.product_id,
          SUM(${ORDER_BOOK_BOXES})::numeric AS booked_boxes
        FROM orders o
        INNER JOIN order_items oi ON oi.order_id = o.id
        WHERE o.status IN ('accept', 'out_for_delivery')
          AND o.merged_into_order_id IS NULL
          AND COALESCE(o.sale_bill, false) = false
          ${STORE_ID ? 'AND o.store_id = $1' : ''}
        GROUP BY o.store_id, oi.product_id
      )
      UPDATE inventories i
      SET booked = COALESCE(eb.booked_boxes, 0)
      FROM expected_booked eb
      WHERE eb.store_id = i.store_id
        AND eb.product_id = i.product_id
        AND COALESCE(i.booked, 0) IS DISTINCT FROM COALESCE(eb.booked_boxes, 0)
        ${applyStore}
      `,
      applyParams,
    );

    const zeroed = await client.query(
      `
      WITH expected_booked AS (
        SELECT
          o.store_id,
          oi.product_id
        FROM orders o
        INNER JOIN order_items oi ON oi.order_id = o.id
        WHERE o.status IN ('accept', 'out_for_delivery')
          AND o.merged_into_order_id IS NULL
          AND COALESCE(o.sale_bill, false) = false
          ${STORE_ID ? 'AND o.store_id = $1' : ''}
        GROUP BY o.store_id, oi.product_id
      )
      UPDATE inventories i
      SET booked = 0
      WHERE COALESCE(i.booked, 0) <> 0
        ${applyStore}
        AND NOT EXISTS (
          SELECT 1 FROM expected_booked eb
          WHERE eb.store_id = i.store_id AND eb.product_id = i.product_id
        )
      `,
      applyParams,
    );

    await client.query('COMMIT');
    console.log(`Updated booked rows: ${updated.rowCount || 0}`);
    console.log(`Zeroed orphan booked rows: ${zeroed.rowCount || 0}`);
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
