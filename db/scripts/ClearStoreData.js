#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Delete all operational data for one store (keeps the store row).
 *
 * Usage (from sadhna-back):
 *   node db/scripts/purgeStoreData.js --store-id=<uuid>           # dry-run counts
 *   node db/scripts/purgeStoreData.js --store-id=<uuid> --apply     # execute
 *
 * Env: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
 */
const path = require('path');
const { Pool } = require('pg');

require('dotenv').config({
  path: path.join(__dirname, '../../.env'),
  override: true,
});

const APPLY = process.argv.includes('--apply');
const storeArg = process.argv.find((a) => a.startsWith('--store-id='));
const STORE_ID = storeArg ? storeArg.split('=')[1]?.trim() : null;

if (!STORE_ID) {
  console.error('Usage: node db/scripts/purgeStoreData.js --store-id=<uuid> [--apply]');
  process.exit(1);
}

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

async function tableExists(client, tableName) {
  const { rows } = await client.query(
    'SELECT to_regclass($1) AS reg',
    [`public.${tableName}`],
  );
  return Boolean(rows[0]?.reg);
}

async function runStep(client, sql, params = [STORE_ID]) {
  const trimmed = sql.trim();

  if (APPLY) {
    const result = await client.query(trimmed, params);
    return result.rowCount ?? 0;
  }

  let countSql;

  if (/^UPDATE\s+/i.test(trimmed)) {
    const table = trimmed.match(/^UPDATE\s+(\S+)/i)?.[1];
    const where = trimmed.match(/\sWHERE\s+([\s\S]+)$/i)?.[1];
    if (!table || !where) return 0;
    countSql = `SELECT COUNT(*)::int AS c FROM ${table} WHERE ${where}`;
  } else if (/^DELETE\s+FROM\s+/i.test(trimmed)) {
    countSql = trimmed.replace(/^DELETE\s+FROM\s+/i, 'SELECT COUNT(*)::int AS c FROM ');
  } else {
    return 0;
  }

  const { rows } = await client.query(countSql, params);
  return Number(rows[0]?.c || 0);
}

async function purgeStore(client, storeId) {
  const steps = [];
  const add = (label, sql, params = [storeId]) => steps.push({ label, sql, params });

  add('cart_items', `
    DELETE FROM cart_items
    WHERE cart_id IN (SELECT id FROM carts WHERE store_id = $1)
  `);
  add('payment_transactions', `
    DELETE FROM payment_transactions
    WHERE order_id IN (SELECT id FROM orders WHERE store_id = $1)
       OR cart_id IN (SELECT id FROM carts WHERE store_id = $1)
  `);
  add('order_items', `
    DELETE FROM order_items
    WHERE order_id IN (SELECT id FROM orders WHERE store_id = $1)
  `);
  add('orders', 'DELETE FROM orders WHERE store_id = $1');
  add('carts', 'DELETE FROM carts WHERE store_id = $1');

  add('chain_settlement_legs', `
    DELETE FROM chain_settlement_legs
    WHERE store_id = $1
       OR chain_settlement_id IN (
         SELECT id FROM chain_settlements
         WHERE payer_store_id = $1 OR receiver_store_id = $1
       )
  `);
  add('chain_settlements', `
    DELETE FROM chain_settlements
    WHERE payer_store_id = $1 OR receiver_store_id = $1
  `);

  add('stock_transfers (clear txn refs)', `
    UPDATE stock_transfers
    SET sale_transaction_id = NULL, purchase_transaction_id = NULL
    WHERE sender_store_id = $1 OR receiver_store_id = $1
  `);
  add('transactions (clear refs)', `
    UPDATE transactions
    SET transaction_bunch_id = NULL, stock_transfer_id = NULL
    WHERE store_id = $1
  `);
  add('account_transactions (clear bunch refs)', `
    UPDATE account_transactions
    SET transaction_bunch_id = NULL
    WHERE account_id IN (SELECT id FROM accounts WHERE store_id = $1)
  `);

  add('new_arrival', `
    DELETE FROM new_arrival
    WHERE store_id = $1
       OR transaction_id IN (SELECT id FROM transactions WHERE store_id = $1)
  `);
  add('transaction_history', `
    DELETE FROM transaction_history
    WHERE bill_id IN (SELECT id FROM transactions WHERE store_id = $1)
  `);
  add('transaction_items', `
    DELETE FROM transaction_items
    WHERE transaction_id IN (SELECT id FROM transactions WHERE store_id = $1)
  `);

  add('supplier_transaction_items', `
    DELETE FROM supplier_transaction_items
    WHERE transaction_id IN (SELECT id FROM supplier_transactions WHERE store_id = $1)
  `);
  add('supplier_transaction_history', `
    DELETE FROM supplier_transaction_history
    WHERE supplier_transaction_id IN (
      SELECT id FROM supplier_transactions WHERE store_id = $1
    )
  `);
  add('supplier_transactions', 'DELETE FROM supplier_transactions WHERE store_id = $1');

  add('stock_count_item_variants', `
    DELETE FROM stock_count_item_variants
    WHERE stock_count_item_id IN (
      SELECT sci.id FROM stock_count_items sci
      INNER JOIN stock_counts sc ON sc.id = sci.stock_count_id
      WHERE sc.store_id = $1
    )
  `);
  add('stock_count_items', `
    DELETE FROM stock_count_items
    WHERE stock_count_id IN (SELECT id FROM stock_counts WHERE store_id = $1)
  `);
  add('stock_counts', 'DELETE FROM stock_counts WHERE store_id = $1');

  add('angadiyas', `
    DELETE FROM angadiyas
    WHERE sender_store_id = $1 OR receiver_store_id = $1
  `);
  add('stock_transfers', `
    DELETE FROM stock_transfers
    WHERE sender_store_id = $1 OR receiver_store_id = $1
  `);

  add('transactions', 'DELETE FROM transactions WHERE store_id = $1');
  add('transaction_bunches', 'DELETE FROM transaction_bunches WHERE store_id = $1');

  add('merge_transactions', `
    DELETE FROM merge_transactions
    WHERE party_id IN (
      SELECT id FROM parties
      WHERE store_id = $1 AND type IN ('customer', 'supplier')
    )
  `);
  add('account_transactions', `
    DELETE FROM account_transactions
    WHERE account_id IN (SELECT id FROM accounts WHERE store_id = $1)
  `);

  add('supplier_po_items', `
    DELETE FROM supplier_po_items
    WHERE po_id IN (SELECT id FROM supplier_po WHERE store_id = $1)
  `);
  add('supplier_po', 'DELETE FROM supplier_po WHERE store_id = $1');

  add('party_temp_link_items', `
    DELETE FROM party_temp_link_items
    WHERE party_temp_link_id IN (SELECT id FROM party_temp_link WHERE store_id = $1)
  `);
  add('party_temp_link_parties', `
    DELETE FROM party_temp_link_parties
    WHERE party_temp_link_id IN (SELECT id FROM party_temp_link WHERE store_id = $1)
  `);
  add('party_temp_link', 'DELETE FROM party_temp_link WHERE store_id = $1');

  add('customer_addresses', `
    DELETE FROM customer_addresses
    WHERE party_id IN (
      SELECT id FROM parties
      WHERE store_id = $1 AND type IN ('customer', 'supplier')
    )
  `);

  add('quotation_items', `
    DELETE FROM quotation_items
    WHERE quotation_id IN (
      SELECT id FROM quotations
      WHERE party_id IN (
        SELECT id FROM parties
        WHERE store_id = $1 AND type IN ('customer', 'supplier')
      )
    )
  `);
  add('quotations', `
    DELETE FROM quotations
    WHERE party_id IN (
      SELECT id FROM parties
      WHERE store_id = $1 AND type IN ('customer', 'supplier')
    )
  `);

  add('notifications', 'DELETE FROM notifications WHERE store_id = $1');
  add('whatsapp_activity_log', 'DELETE FROM whatsapp_activity_log WHERE store_id = $1');
  add('notes', 'DELETE FROM notes WHERE store_id = $1');
  add('reminders', 'DELETE FROM reminders WHERE store_id = $1');

  add('employee_attendance', `
    DELETE FROM employee_attendance
    WHERE employee_id IN (SELECT id FROM employees WHERE store_id = $1)
  `);
  add('employees', 'DELETE FROM employees WHERE store_id = $1');

  add('supplier_sessions', `
    DELETE FROM supplier_sessions
    WHERE party_id IN (
      SELECT id FROM parties
      WHERE store_id = $1 AND type IN ('customer', 'supplier')
    )
  `);

  if (await tableExists(client, 'product_related_products')) {
    add('product_related_products', `
      DELETE FROM product_related_products
      WHERE product_id IN (SELECT product_id FROM product_store_details WHERE store_id = $1)
         OR related_product_id IN (SELECT product_id FROM product_store_details WHERE store_id = $1)
    `);
  }

  add('product_party_price', `
    DELETE FROM product_party_price
    WHERE product_id IN (SELECT product_id FROM product_store_details WHERE store_id = $1)
       OR party_id IN (
         SELECT id FROM parties WHERE store_id = $1 AND type IN ('customer', 'supplier')
       )
  `);
  add('product_schema_items', `
    DELETE FROM product_schema_items
    WHERE product_id IN (SELECT product_id FROM product_store_details WHERE store_id = $1)
       OR product_schema_id IN (
         SELECT id FROM product_schemas
         WHERE product_id IN (SELECT product_id FROM product_store_details WHERE store_id = $1)
       )
  `);
  add('product_schemas', `
    DELETE FROM product_schemas
    WHERE product_id IN (SELECT product_id FROM product_store_details WHERE store_id = $1)
  `);
  add('product_conversion_items', `
    DELETE FROM product_conversion_items
    WHERE product_conversion_id IN (SELECT id FROM product_conversions WHERE store_id = $1)
       OR product_id IN (SELECT product_id FROM product_store_details WHERE store_id = $1)
  `);
  add('product_conversions', 'DELETE FROM product_conversions WHERE store_id = $1');

  add('barcodes', `
    DELETE FROM barcodes
    WHERE product_id IN (SELECT product_id FROM product_store_details WHERE store_id = $1)
  `);
  add('inventory_transactions', 'DELETE FROM inventory_transactions WHERE store_id = $1');
  add('inventories', 'DELETE FROM inventories WHERE store_id = $1');
  add('product_launches', `
    DELETE FROM product_launches
    WHERE product_id IN (SELECT product_id FROM product_store_details WHERE store_id = $1)
  `);
  add('product_images', `
    DELETE FROM product_images
    WHERE product_id IN (SELECT product_id FROM product_store_details WHERE store_id = $1)
  `);

  add('products (clear sub_category refs)', `
    UPDATE products
    SET sub_category_id = NULL
    WHERE sub_category_id IN (SELECT id FROM product_categories WHERE store_id = $1)
  `);
  add('products (reassign category refs)', `
    UPDATE products p
    SET category_id = sub.fallback_category_id
    FROM (
      SELECT DISTINCT ON (p2.id)
        p2.id AS product_id,
        pc.id AS fallback_category_id
      FROM products p2
      INNER JOIN product_store_details psd ON psd.product_id = p2.id
      INNER JOIN product_categories pc ON pc.store_id = psd.store_id
      WHERE p2.category_id IN (SELECT id FROM product_categories WHERE store_id = $1)
        AND psd.store_id <> $1
      ORDER BY p2.id, pc.created_at NULLS LAST
    ) sub
    WHERE p.id = sub.product_id
  `);
  add('products (clear unit refs)', `
    UPDATE products
    SET unit_id = NULL
    WHERE unit_id IN (SELECT id FROM product_units WHERE store_id = $1)
  `);

  add('product_store_details', 'DELETE FROM product_store_details WHERE store_id = $1');

  add('products (orphaned)', `
    DELETE FROM products p
    WHERE NOT EXISTS (
      SELECT 1 FROM product_store_details psd WHERE psd.product_id = p.id
    )
  `, []);

  add('product_categories (clear parent refs)', `
    UPDATE product_categories
    SET parent_id = NULL
    WHERE store_id = $1
  `);
  add('product_category_images', `
    DELETE FROM product_category_images
    WHERE product_category_id IN (SELECT id FROM product_categories WHERE store_id = $1)
  `);
  add('product_categories', 'DELETE FROM product_categories WHERE store_id = $1');
  add('product_units', 'DELETE FROM product_units WHERE store_id = $1');
  add('product_variants', 'DELETE FROM product_variants WHERE store_id = $1');

  add('accounts', 'DELETE FROM accounts WHERE store_id = $1');

  add('party_numbers', `
    DELETE FROM party_numbers
    WHERE store_id = $1
       OR party_id IN (
         SELECT id FROM parties
         WHERE store_id = $1 AND type IN ('customer', 'supplier')
       )
  `);
  add('parties (customers/suppliers)', `
    DELETE FROM parties
    WHERE store_id = $1 AND type IN ('customer', 'supplier')
  `);

  const summary = [];
  for (const step of steps) {
    try {
      const affected = await runStep(client, step.sql, step.params);
      if (affected > 0) summary.push({ label: step.label, affected });
    } catch (error) {
      error.message = `${step.label}: ${error.message}`;
      throw error;
    }
  }

  return summary;
}

async function main() {
  const client = await pool.connect();

  try {
    const { rows } = await client.query(
      'SELECT id, name FROM stores WHERE id = $1',
      [STORE_ID],
    );

    if (!rows.length) {
      console.error(`Store not found: ${STORE_ID}`);
      process.exit(1);
    }

    const store = rows[0];
    console.log(`\n${APPLY ? 'APPLY' : 'DRY-RUN'} — purge: ${store.name} (${store.id})\n`);

    if (APPLY) await client.query('BEGIN');

    const summary = await purgeStore(client, STORE_ID);

    if (!summary.length) {
      console.log('Nothing to delete.');
    } else {
      summary.forEach((row) => console.log(`  ${row.label}: ${row.affected}`));
    }

    if (APPLY) {
      await client.query('COMMIT');
      console.log('\nDone. Store kept; clients, suppliers, products, bills, accounts cleared.');
    } else {
      console.log('\nDry-run only. Add --apply to delete.');
    }
  } catch (error) {
    if (APPLY) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        /* ignore */
      }
    }
    console.error('\nFailed:', error.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
