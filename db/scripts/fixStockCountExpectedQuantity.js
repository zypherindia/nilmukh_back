#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Align stock_count expected qty and inventories.stock with transaction-history
 * closing stock (same replay logic as listInventoryTransactions).
 *
 *   node db/scripts/fixStockCountExpectedQuantity.js              # dry-run
 *   node db/scripts/fixStockCountExpectedQuantity.js --apply      # write
 *   node db/scripts/fixStockCountExpectedQuantity.js --apply --incomplete-only
 *   node db/scripts/fixStockCountExpectedQuantity.js --apply --store-id=<uuid>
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
const INCOMPLETE_ONLY = process.argv.includes('--incomplete-only');
const storeArg = process.argv.find((a) => a.startsWith('--store-id='));
const STORE_ID = storeArg ? storeArg.split('=')[1] : null;

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

/** Closing qty replay — mirrors listInventoryTransactions stock_qty_change sum. */
const CLOSING_STOCK_CTE = `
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
      SELECT pc.store_id, pc.product_id, 'in', pc.quantity, NULL, NULL
      FROM product_conversions pc
      UNION ALL
      SELECT pc.store_id, pci.product_id, 'out', (pci.quantity * pc.quantity), NULL, NULL
      FROM product_conversion_items pci
      JOIN product_conversions pc ON pc.id = pci.product_conversion_id
    ) raw
  ),
  closing_stock_by_product AS (
    SELECT
      store_id,
      product_id,
      COALESCE(SUM(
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
        END
      ), 0) AS closing_stock
    FROM combined_transactions
    GROUP BY store_id, product_id
  )
`;

async function main() {
  const client = await pool.connect();

  try {
    const filters = [];
    const params = [];
    if (STORE_ID) {
      params.push(STORE_ID);
      filters.push(`sc.store_id = $${params.length}`);
    }
    if (INCOMPLETE_ONLY) {
      filters.push('sc.is_completed = false');
    }
    const whereExtra = filters.length ? `AND ${filters.join(' AND ')}` : '';

    const { rows: stockCountMismatches } = await client.query(
      `
      WITH ${CLOSING_STOCK_CTE}
      SELECT
        sci.id,
        sci.stock_count_id,
        sc.store_id,
        sc.is_completed,
        sci.product_id,
        p.name AS product_name,
        sci.expected_quantity AS old_expected,
        COALESCE(i.stock, 0) AS old_inventory_stock,
        COALESCE(cs.closing_stock, 0) AS closing_stock
      FROM stock_count_items sci
      INNER JOIN stock_counts sc ON sc.id = sci.stock_count_id
      LEFT JOIN inventories i
        ON i.product_id = sci.product_id AND i.store_id = sc.store_id
      LEFT JOIN closing_stock_by_product cs
        ON cs.store_id = sc.store_id AND cs.product_id = sci.product_id
      LEFT JOIN products p ON p.id = sci.product_id
      WHERE sci.expected_quantity IS DISTINCT FROM COALESCE(cs.closing_stock, 0)
      ${whereExtra}
      ORDER BY sc.date DESC, p.name ASC NULLS LAST
      `,
      params,
    );

    const inventoryParams = STORE_ID ? [STORE_ID] : [];
    const inventoryStoreFilter = STORE_ID ? 'AND i.store_id = $1' : '';
    const { rows: inventoryMismatches } = await client.query(
      `
      WITH ${CLOSING_STOCK_CTE}
      SELECT
        i.store_id,
        i.product_id,
        p.name AS product_name,
        COALESCE(i.stock, 0) AS old_inventory_stock,
        COALESCE(cs.closing_stock, 0) AS closing_stock
      FROM inventories i
      LEFT JOIN closing_stock_by_product cs
        ON cs.store_id = i.store_id AND cs.product_id = i.product_id
      LEFT JOIN products p ON p.id = i.product_id
      WHERE COALESCE(i.stock, 0) IS DISTINCT FROM COALESCE(cs.closing_stock, 0)
      ${inventoryStoreFilter}
      ORDER BY p.name ASC NULLS LAST
      `,
      inventoryParams,
    );

    console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY-RUN'}`);
    console.log(`Filters: ${INCOMPLETE_ONLY ? 'incomplete stock counts only' : 'all stock counts'}${STORE_ID ? `, store ${STORE_ID}` : ''}`);
    console.log(`Stock count items to update: ${stockCountMismatches.length}`);
    console.log(`Inventory rows to update: ${inventoryMismatches.length}`);

    if (!stockCountMismatches.length && !inventoryMismatches.length) {
      console.log('Nothing to fix.');
      return;
    }

    const preview = stockCountMismatches.slice(0, 15);
    for (const row of preview) {
      console.log(
        `  ${row.product_name || row.product_id}`
        + ` expected ${row.old_expected} -> ${row.closing_stock}`
        + ` (inventory was ${row.old_inventory_stock})`
        + (row.is_completed ? ' [completed session]' : ''),
      );
    }
    if (stockCountMismatches.length > preview.length) {
      console.log(`  ... and ${stockCountMismatches.length - preview.length} more stock count rows`);
    }

    if (!APPLY) {
      console.log('\nRe-run with --apply to write changes.');
      return;
    }

    await client.query('BEGIN');

    if (inventoryMismatches.length) {
      const { rowCount: invUpdated } = await client.query(
        `
        WITH ${CLOSING_STOCK_CTE}
        UPDATE inventories i
        SET stock = COALESCE(cs.closing_stock, 0)
        FROM closing_stock_by_product cs
        WHERE cs.store_id = i.store_id
          AND cs.product_id = i.product_id
          AND COALESCE(i.stock, 0) IS DISTINCT FROM COALESCE(cs.closing_stock, 0)
          ${inventoryStoreFilter}
        `,
        inventoryParams,
      );

      const { rowCount: invZeroed } = await client.query(
        `
        WITH ${CLOSING_STOCK_CTE}
        UPDATE inventories i
        SET stock = 0
        WHERE NOT EXISTS (
          SELECT 1 FROM closing_stock_by_product cs
          WHERE cs.store_id = i.store_id AND cs.product_id = i.product_id
        )
          AND COALESCE(i.stock, 0) <> 0
          ${inventoryStoreFilter}
        `,
        inventoryParams,
      );

      console.log(`Updated inventories.stock: ${invUpdated + invZeroed} row(s).`);
    }

    if (stockCountMismatches.length) {
      const ids = stockCountMismatches.map((r) => r.id);
      const { rowCount } = await client.query(
        `
        WITH ${CLOSING_STOCK_CTE}
        UPDATE stock_count_items sci
        SET
          expected_quantity = sub.closing_stock,
          updated_at = NOW()
        FROM (
          SELECT
            sci2.id,
            COALESCE(cs.closing_stock, 0) AS closing_stock
          FROM stock_count_items sci2
          INNER JOIN stock_counts sc ON sc.id = sci2.stock_count_id
          LEFT JOIN closing_stock_by_product cs
            ON cs.store_id = sc.store_id AND cs.product_id = sci2.product_id
          WHERE sci2.id = ANY($1::uuid[])
        ) sub
        WHERE sci.id = sub.id
        `,
        [ids],
      );
      console.log(`Updated stock_count_items.expected_quantity: ${rowCount} row(s).`);
    }

    await client.query('COMMIT');
    console.log('\nDone. Expected qty and inventory stock now match transaction closing stock.');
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
