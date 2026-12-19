#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Reconcile inventories with transaction history + active order reservations.
 *
 * Aligns:
 *   - inventories.stock          → closing qty from all movements (matches InventoryTransactionsTab)
 *   - inventories.stock_boxes      → closing boxes from all movements
 *   - inventories.booked           → active orders (accept / out_for_delivery, no sale bill)
 *
 * List page (Qty / Boxes / Booked / Available) and detail transaction closing row use the same rules.
 *
 *   node db/scripts/fixInventoryBooked.js                         # dry-run (all checks)
 *   node db/scripts/fixInventoryBooked.js --apply                 # fix stock + boxes + booked
 *   node db/scripts/fixInventoryBooked.js --apply --booked-only     # booked only
 *   node db/scripts/fixInventoryBooked.js --apply --store-id=<uuid>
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
const BOOKED_ONLY = process.argv.includes('--booked-only');
const storeArg = process.argv.find((a) => a.startsWith('--store-id='));
const STORE_ID = storeArg ? storeArg.split('=')[1] : null;

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

/** Piece/qty per order line — for reference / stock replay only */
const ORDER_LINE_UNITS = `
  COALESCE(
    NULLIF(oi.total_quantity, 0),
    COALESCE(NULLIF(oi.box, 0), 0) * COALESCE(NULLIF(oi.box_quantity, 0), 1),
    0
  )
`;

/** Booked = box count for ALL orders (do not multiply by box_quantity). */
const ORDER_BOOK_UNITS = `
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

/**
 * Closing stock replay — mirrors listInventoryTransactions.js
 * (inventory_transactions + bills + conversions).
 */
const INVENTORY_REPLAY_CTE = `
  combined_transactions AS (
    SELECT store_id, product_id, type, quantity, qty_per_box, boxes
    FROM (
      SELECT store_id, product_id, type, quantity, qty_per_box, boxes
      FROM inventory_transactions
      UNION ALL
      SELECT
        t.store_id,
        ti.product_id,
        CASE
          WHEN t.type IN ('sale', 'purchase_return', 'stock_send') THEN 'out'
          ELSE 'in'
        END,
        ti.total_quantity,
        ti.box_quantity::int,
        ti.box::int
      FROM transactions t
      JOIN transaction_items ti ON ti.transaction_id = t.id
      WHERE t.is_deleted = FALSE
        AND t.type IN (
          'sale', 'purchase_return', 'stock_send',
          'purchase', 'sale_return', 'stock_receive'
        )
      UNION ALL
      SELECT pc.store_id, pc.product_id, 'in', pc.quantity, NULL::int, NULL::int
      FROM product_conversions pc
      UNION ALL
      SELECT
        pc.store_id,
        pci.product_id,
        'out',
        (pci.quantity * pc.quantity),
        NULL::int,
        NULL::int
      FROM product_conversion_items pci
      JOIN product_conversions pc ON pc.id = pci.product_conversion_id
    ) raw
  ),
  movements AS (
    SELECT
      store_id,
      product_id,
      CASE
        WHEN type = 'in' THEN COALESCE(
          NULLIF(quantity, 0),
          COALESCE(NULLIF(boxes, 0), 0) * COALESCE(NULLIF(qty_per_box, 0), 1),
          0
        )
        ELSE -COALESCE(
          NULLIF(quantity, 0),
          COALESCE(NULLIF(boxes, 0), 0) * COALESCE(NULLIF(qty_per_box, 0), 1),
          0
        )
      END AS stock_qty_change,
      CASE
        WHEN type = 'in' THEN COALESCE(NULLIF(boxes, 0), 0)
        ELSE -COALESCE(NULLIF(boxes, 0), 0)
      END AS stock_boxes_change
    FROM combined_transactions
  ),
  closing_by_product AS (
    SELECT
      store_id,
      product_id,
      COALESCE(SUM(stock_qty_change), 0) AS closing_stock,
      COALESCE(SUM(stock_boxes_change), 0) AS closing_stock_boxes
    FROM movements
    GROUP BY store_id, product_id
  )
`;

const EXPECTED_BOOKED_CTE = `
  expected_booked AS (
    SELECT
      o.store_id,
      oi.product_id,
      SUM(${ORDER_BOOK_UNITS})::numeric AS booked_units
    FROM orders o
    INNER JOIN order_items oi ON oi.order_id = o.id
    WHERE o.status IN ('accept', 'out_for_delivery')
      AND o.merged_into_order_id IS NULL
      AND COALESCE(o.sale_bill, false) = false
    GROUP BY o.store_id, oi.product_id
  )
`;

const REPLAY_AND_BOOKED_CTE = `
  ${INVENTORY_REPLAY_CTE},
  ${EXPECTED_BOOKED_CTE}
`;

function storeFilter(alias, params) {
  if (!STORE_ID) return '';
  params.push(STORE_ID);
  return `AND ${alias}.store_id = $${params.length}`;
}

function printPreview(label, rows, formatRow) {
  if (!rows.length) return;
  const preview = rows.slice(0, 25);
  for (const row of preview) {
    console.log(`  [${label}] ${formatRow(row)}`);
  }
  if (rows.length > preview.length) {
    console.log(`  ... and ${rows.length - preview.length} more ${label} row(s)`);
  }
}

async function main() {
  const client = await pool.connect();

  try {
    const bookedParams = [];
    const bookedStoreFilterInv = storeFilter('i', bookedParams);

    const { rows: bookedMismatches } = await client.query(
      `
      WITH ${EXPECTED_BOOKED_CTE}
      SELECT
        i.store_id,
        s.name AS store_name,
        i.product_id,
        p.name AS product_name,
        COALESCE(i.booked, 0) AS old_booked,
        COALESCE(eb.booked_units, 0) AS new_booked
      FROM inventories i
      LEFT JOIN expected_booked eb
        ON eb.store_id = i.store_id AND eb.product_id = i.product_id
      LEFT JOIN stores s ON s.id = i.store_id
      LEFT JOIN products p ON p.id = i.product_id
      WHERE COALESCE(i.booked, 0) IS DISTINCT FROM COALESCE(eb.booked_units, 0)
      ${bookedStoreFilterInv}
      ORDER BY s.name ASC NULLS LAST, p.name ASC NULLS LAST
      `,
      bookedParams,
    );

    let stockMismatches = [];
    let boxesMismatches = [];
    let missingInventoryRows = [];

    if (!BOOKED_ONLY) {
      const stockParams = [];
      const stockStoreFilter = storeFilter('i', stockParams);
      const { rows: stockRows } = await client.query(
        `
        WITH ${INVENTORY_REPLAY_CTE}
        SELECT
          i.store_id,
          s.name AS store_name,
          i.product_id,
          p.name AS product_name,
          COALESCE(i.stock, 0) AS old_stock,
          COALESCE(cb.closing_stock, 0) AS new_stock
        FROM inventories i
        LEFT JOIN closing_by_product cb
          ON cb.store_id = i.store_id AND cb.product_id = i.product_id
        LEFT JOIN stores s ON s.id = i.store_id
        LEFT JOIN products p ON p.id = i.product_id
        WHERE COALESCE(i.stock, 0) IS DISTINCT FROM COALESCE(cb.closing_stock, 0)
        ${stockStoreFilter}
        ORDER BY s.name ASC NULLS LAST, p.name ASC NULLS LAST
        `,
        stockParams,
      );
      stockMismatches = stockRows;

      const boxesParams = [];
      const boxesStoreFilter = storeFilter('i', boxesParams);
      const { rows: boxesRows } = await client.query(
        `
        WITH ${INVENTORY_REPLAY_CTE}
        SELECT
          i.store_id,
          s.name AS store_name,
          i.product_id,
          p.name AS product_name,
          COALESCE(i.stock_boxes, 0) AS old_stock_boxes,
          COALESCE(cb.closing_stock_boxes, 0) AS new_stock_boxes
        FROM inventories i
        LEFT JOIN closing_by_product cb
          ON cb.store_id = i.store_id AND cb.product_id = i.product_id
        LEFT JOIN stores s ON s.id = i.store_id
        LEFT JOIN products p ON p.id = i.product_id
        WHERE COALESCE(i.stock_boxes, 0) IS DISTINCT FROM COALESCE(cb.closing_stock_boxes, 0)
        ${boxesStoreFilter}
        ORDER BY s.name ASC NULLS LAST, p.name ASC NULLS LAST
        `,
        boxesParams,
      );
      boxesMismatches = boxesRows;

      const missingParams = [];
      const missingStoreFilter = storeFilter('cb', missingParams);
      const { rows: missingRows } = await client.query(
        `
        WITH ${REPLAY_AND_BOOKED_CTE}
        SELECT
          cb.store_id,
          s.name AS store_name,
          cb.product_id,
          p.name AS product_name,
          COALESCE(cb.closing_stock, 0) AS closing_stock,
          COALESCE(cb.closing_stock_boxes, 0) AS closing_stock_boxes,
          COALESCE(eb.booked_units, 0) AS booked_units
        FROM closing_by_product cb
        INNER JOIN product_store_details psd
          ON psd.product_id = cb.product_id
          AND psd.store_id = cb.store_id
          AND psd.is_active = true
        LEFT JOIN expected_booked eb
          ON eb.store_id = cb.store_id AND eb.product_id = cb.product_id
        LEFT JOIN stores s ON s.id = cb.store_id
        LEFT JOIN products p ON p.id = cb.product_id
        WHERE NOT EXISTS (
          SELECT 1 FROM inventories i
          WHERE i.store_id = cb.store_id AND i.product_id = cb.product_id
        )
        AND (
          COALESCE(cb.closing_stock, 0) <> 0
          OR COALESCE(cb.closing_stock_boxes, 0) <> 0
          OR COALESCE(eb.booked_units, 0) <> 0
        )
        ${missingStoreFilter}
        ORDER BY s.name ASC NULLS LAST, p.name ASC NULLS LAST
        `,
        missingParams,
      );
      missingInventoryRows = missingRows;
    }

    const orderCountParams = [];
    const orderStoreFilter = storeFilter('o', orderCountParams);
    const { rows: activeOrders } = await client.query(
      `
      SELECT COUNT(DISTINCT o.id)::int AS order_count
      FROM orders o
      WHERE o.status IN ('accept', 'out_for_delivery')
        AND o.merged_into_order_id IS NULL
        AND COALESCE(o.sale_bill, false) = false
        ${orderStoreFilter}
      `,
      orderCountParams,
    );

    console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY-RUN'}`);
    console.log(`Scope: ${BOOKED_ONLY ? 'booked only' : 'stock + stock_boxes + booked'}`);
    console.log(`Store filter: ${STORE_ID || 'all stores'}`);
    console.log(`Active orders for booked: ${activeOrders[0]?.order_count ?? 0}`);
    console.log(`Booked mismatches: ${bookedMismatches.length}`);
    if (!BOOKED_ONLY) {
      console.log(`Stock (qty) mismatches: ${stockMismatches.length}`);
      console.log(`Stock (boxes) mismatches: ${boxesMismatches.length}`);
      console.log(`Missing inventory rows to insert: ${missingInventoryRows.length}`);
    }

    const hasWork = bookedMismatches.length > 0
      || stockMismatches.length > 0
      || boxesMismatches.length > 0
      || missingInventoryRows.length > 0;

    if (!hasWork) {
      console.log('Nothing to fix — inventory matches transaction history and active orders.');
      return;
    }

    printPreview(
      'booked',
      bookedMismatches,
      (r) => `${r.store_name || r.store_id} / ${r.product_name || r.product_id}: ${r.old_booked} -> ${r.new_booked}`,
    );
    if (!BOOKED_ONLY) {
      printPreview(
        'stock',
        stockMismatches,
        (r) => `${r.store_name || r.store_id} / ${r.product_name || r.product_id}: ${r.old_stock} -> ${r.new_stock}`,
      );
      printPreview(
        'boxes',
        boxesMismatches,
        (r) => `${r.store_name || r.store_id} / ${r.product_name || r.product_id}: ${r.old_stock_boxes} -> ${r.new_stock_boxes}`,
      );
      printPreview(
        'insert',
        missingInventoryRows,
        (r) => `${r.store_name || r.store_id} / ${r.product_name || r.product_id}: stock=${r.closing_stock}, boxes=${r.closing_stock_boxes}, booked=${r.booked_units}`,
      );
    }

    if (!APPLY) {
      console.log('\nRe-run with --apply to write changes.');
      return;
    }

    await client.query('BEGIN');

    let bookedUpdated = 0;
    let bookedZeroed = 0;

    const bookedApplyParams = [];
    const bookedApplyStoreFilter = storeFilter('i', bookedApplyParams);
    const bookedApplyResult = await client.query(
      `
      WITH ${EXPECTED_BOOKED_CTE}
      UPDATE inventories i
      SET booked = COALESCE(eb.booked_units, 0)
      FROM expected_booked eb
      WHERE eb.store_id = i.store_id
        AND eb.product_id = i.product_id
        AND COALESCE(i.booked, 0) IS DISTINCT FROM COALESCE(eb.booked_units, 0)
        ${bookedApplyStoreFilter}
      `,
      bookedApplyParams,
    );
    bookedUpdated = bookedApplyResult.rowCount || 0;

    const zeroBookedParams = [];
    const zeroBookedStoreFilter = storeFilter('i', zeroBookedParams);
    const zeroBookedResult = await client.query(
      `
      WITH ${EXPECTED_BOOKED_CTE}
      UPDATE inventories i
      SET booked = 0
      WHERE COALESCE(i.booked, 0) <> 0
        AND NOT EXISTS (
          SELECT 1
          FROM expected_booked eb
          WHERE eb.store_id = i.store_id AND eb.product_id = i.product_id
        )
        ${zeroBookedStoreFilter}
      `,
      zeroBookedParams,
    );
    bookedZeroed = zeroBookedResult.rowCount || 0;

    console.log(`Updated inventories.booked: ${bookedUpdated + bookedZeroed} row(s).`);

    if (!BOOKED_ONLY) {
      const stockApplyParams = [];
      const stockApplyStoreFilter = storeFilter('i', stockApplyParams);
      const stockApplyResult = await client.query(
        `
        WITH ${INVENTORY_REPLAY_CTE}
        UPDATE inventories i
        SET stock = COALESCE(cb.closing_stock, 0)
        FROM closing_by_product cb
        WHERE cb.store_id = i.store_id
          AND cb.product_id = i.product_id
          AND COALESCE(i.stock, 0) IS DISTINCT FROM COALESCE(cb.closing_stock, 0)
          ${stockApplyStoreFilter}
        `,
        stockApplyParams,
      );

      const stockZeroParams = [];
      const stockZeroStoreFilter = storeFilter('i', stockZeroParams);
      const stockZeroResult = await client.query(
        `
        WITH ${INVENTORY_REPLAY_CTE}
        UPDATE inventories i
        SET stock = 0
        WHERE NOT EXISTS (
          SELECT 1 FROM closing_by_product cb
          WHERE cb.store_id = i.store_id AND cb.product_id = i.product_id
        )
          AND COALESCE(i.stock, 0) <> 0
          ${stockZeroStoreFilter}
        `,
        stockZeroParams,
      );

      const boxesApplyParams = [];
      const boxesApplyStoreFilter = storeFilter('i', boxesApplyParams);
      const boxesApplyResult = await client.query(
        `
        WITH ${INVENTORY_REPLAY_CTE}
        UPDATE inventories i
        SET stock_boxes = COALESCE(cb.closing_stock_boxes, 0)
        FROM closing_by_product cb
        WHERE cb.store_id = i.store_id
          AND cb.product_id = i.product_id
          AND COALESCE(i.stock_boxes, 0) IS DISTINCT FROM COALESCE(cb.closing_stock_boxes, 0)
          ${boxesApplyStoreFilter}
        `,
        boxesApplyParams,
      );

      const boxesZeroParams = [];
      const boxesZeroStoreFilter = storeFilter('i', boxesZeroParams);
      const boxesZeroResult = await client.query(
        `
        WITH ${INVENTORY_REPLAY_CTE}
        UPDATE inventories i
        SET stock_boxes = 0
        WHERE NOT EXISTS (
          SELECT 1 FROM closing_by_product cb
          WHERE cb.store_id = i.store_id AND cb.product_id = i.product_id
        )
          AND COALESCE(i.stock_boxes, 0) <> 0
          ${boxesZeroStoreFilter}
        `,
        boxesZeroParams,
      );

      const insertParams = [];
      const insertStoreFilter = storeFilter('cb', insertParams);
      const insertResult = await client.query(
        `
        WITH ${REPLAY_AND_BOOKED_CTE}
        INSERT INTO inventories (store_id, product_id, stock, stock_boxes, booked)
        SELECT
          cb.store_id,
          cb.product_id,
          COALESCE(cb.closing_stock, 0),
          COALESCE(cb.closing_stock_boxes, 0),
          COALESCE(eb.booked_units, 0)
        FROM closing_by_product cb
        INNER JOIN product_store_details psd
          ON psd.product_id = cb.product_id
          AND psd.store_id = cb.store_id
          AND psd.is_active = true
        LEFT JOIN expected_booked eb
          ON eb.store_id = cb.store_id AND eb.product_id = cb.product_id
        WHERE NOT EXISTS (
          SELECT 1 FROM inventories i
          WHERE i.store_id = cb.store_id AND i.product_id = cb.product_id
        )
        AND (
          COALESCE(cb.closing_stock, 0) <> 0
          OR COALESCE(cb.closing_stock_boxes, 0) <> 0
          OR COALESCE(eb.booked_units, 0) <> 0
        )
        ${insertStoreFilter}
        `,
        insertParams,
      );

      console.log(`Updated inventories.stock: ${(stockApplyResult.rowCount || 0) + (stockZeroResult.rowCount || 0)} row(s).`);
      console.log(`Updated inventories.stock_boxes: ${(boxesApplyResult.rowCount || 0) + (boxesZeroResult.rowCount || 0)} row(s).`);
      console.log(`Inserted missing inventory rows: ${insertResult.rowCount || 0}.`);
    }

    await client.query('COMMIT');
    console.log('Done. Refresh inventory list — Qty/Boxes should match transaction closing; Booked/Available from active orders.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
