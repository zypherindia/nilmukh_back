/**
 * Seed realistic data across ALL database tables for a Women's Imitation &
 * Demi-Fine Jewellery business (inspired by Palmonas / Zeraki), including 120
 * products across Women-only categories, 20 subcategories, and real HTTPS images.
 *
 * Safe by default (dry-run). Pass --apply to write to PostgreSQL.
 *
 * Usage (from nilmukh_back/):
 *   node db/scripts/seedAllData.js                  # dry-run preview
 *   node db/scripts/seedAllData.js --apply          # insert data into DB
 *   node db/scripts/seedAllData.js --apply --confirm-prod
 *
 * Optional env overrides:
 *   DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, DB_SSL (true|false)
 *   ADMIN_PHONE (default: 1234567890), ADMIN_PASSWORD (default: admin@123)
 */
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const {
  CATEGORY_TYPES,
  CATEGORIES,
  PRODUCTS,
} = require('./seedCatalogData');

require('dotenv').config({
  path: path.join(__dirname, '../../.env'),
  override: true,
});

const APPLY = process.argv.includes('--apply');
const CONFIRM_PROD = process.argv.includes('--confirm-prod');

function resolveSsl() {
  if (process.env.DB_SSL === 'true') return { rejectUnauthorized: false };
  if (process.env.DB_SSL === 'false') return false;
  const host = String(process.env.DB_HOST || '').toLowerCase();
  const env = String(process.env.NODE_ENV || 'local').toLowerCase();
  if (env === 'local' || env === 'dev' || host === 'localhost' || host === '127.0.0.1') {
    return false;
  }
  return { rejectUnauthorized: false };
}

function createPool() {
  return new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: resolveSsl(),
  });
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function shortId() {
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

async function loadSchema(client) {
  const { rows: tableRows } = await client.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `);

  const { rows: colRows } = await client.query(`
    SELECT table_name, column_name, data_type, udt_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
    ORDER BY table_name, ordinal_position
  `);

  const tables = new Set(tableRows.map((r) => r.table_name));
  const columns = new Map();
  for (const row of colRows) {
    if (!columns.has(row.table_name)) columns.set(row.table_name, new Set());
    columns.get(row.table_name).add(row.column_name);
  }

  return {
    tables,
    hasTable: (t) => tables.has(t),
    hasCol: (t, c) => Boolean(columns.get(t)?.has(c)),
    filterData: (t, obj) => {
      const cols = columns.get(t);
      if (!cols) return {};
      const out = {};
      for (const [k, v] of Object.entries(obj)) {
        if (cols.has(k) && v !== undefined) out[k] = v;
      }
      return out;
    },
  };
}

/**
 * Insert a row using only columns present in the live table schema.
 */
async function insertRow(client, schema, table, data, { onConflict = '', returning = 'id' } = {}) {
  if (!schema.hasTable(table)) return null;
  const filtered = schema.filterData(table, data);
  const keys = Object.keys(filtered);
  if (!keys.length) return null;

  const colsSql = keys.map(quoteIdent).join(', ');
  const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
  const values = keys.map((k) => filtered[k]);
  const conflictSql = onConflict ? ` ${onConflict}` : '';
  const returningSql = returning ? ` RETURNING ${returning}` : '';

  const sql = `INSERT INTO ${quoteIdent(table)} (${colsSql}) VALUES (${placeholders})${conflictSql}${returningSql}`;
  const { rows } = await client.query(sql, values);
  return rows[0] || null;
}

const DEFAULT_PERMISSIONS = [
  'product.create', 'product.read', 'product.update', 'product.delete',
  'category.create', 'category.read', 'category.update', 'category.delete', 'category.status.update',
  'category_type.create', 'category_type.read', 'category_type.update', 'category_type.delete',
  'party.create', 'party.read', 'party.update', 'party.delete',
  'transaction.create', 'transaction.read', 'transaction.update', 'transaction.delete',
  'order.create', 'order.read', 'order.update', 'order.delete',
  'account.create', 'account.read', 'account.update',
  'inventory.read', 'inventory.update',
  'employee.create', 'employee.read', 'employee.update',
  'coupon.create', 'coupon.read', 'coupon.update', 'coupon.delete',
  'report.read',
];

async function printDryRunSummary(client, schema) {
  console.log('\nDRY-RUN — No changes written to the database.');
  console.log(`Live public tables detected: ${schema.tables.size}`);
  console.log('\nPlanned seed data:');
  console.log(`  stores                   : 2 (1 Ecommerce Flagship + 1 Wholesale Branch)`);
  console.log(`  users                    : 4 (root admin + manager + sales + accountant)`);
  console.log(`  accounts                 : 6 (3 per store)`);
  console.log(`  category_types           : ${CATEGORY_TYPES.length} per store (${CATEGORY_TYPES.map((c) => c.name).join(', ')})`);
  console.log(`  product_categories       : ${CATEGORIES.length} parent + ${CATEGORIES.reduce((s, c) => s + c.subcategories.length, 0)} sub per store`);
  console.log(`  product_category_images  : ${CATEGORIES.length} per store (real HTTPS images)`);
  console.log(`  product_units            : 6 per store`);
  console.log(`  product_variants         : 16 per store`);
  console.log(`  products (reset + seed)  : clears old products, then inserts ${PRODUCTS.length} categorized items`);
  console.log(`  product_store_details    : ${PRODUCTS.length * 2} (pricing for both stores, show_on_web=true)`);
  console.log(`  product_images           : ${PRODUCTS.length * 2} (2 real HTTPS photos per product)`);
  console.log(`  inventory_transactions   : ${PRODUCTS.length * 2} (auto-updates inventories via trigger)`);
  console.log(`  barcodes                 : 30`);
  console.log(`  party_categories         : 6`);
  console.log(`  parties                  : 12 (suppliers, wholesalers, retailers, resellers, customers)`);
  console.log(`  customer_addresses       : 6`);
  console.log(`  product_party_price      : 20`);
  console.log(`  product_launches         : 12`);
  console.log(`  new_arrival              : 12`);
  console.log(`  notifications            : 36`);
  console.log(`  employees                : 6 + 30 attendance entries`);
  console.log(`  account_transactions     : 10`);
  console.log(`  transactions & items     : 8 bills (purchase & sale) + history logs`);
  console.log(`  supplier_po & items      : 2 purchase orders`);
  console.log(`  quotations & items       : 2 quotations`);
  console.log(`  carts & cart_items       : 2 active ecommerce carts`);
  console.log(`  orders & order_items     : 6 ecommerce orders + payment_transactions`);
  console.log(`  reviews & review_media   : 10 reviews + media photos`);
  console.log(`  notes & reminders        : 6 notes + 6 reminders`);
  console.log(`  stock_counts & items     : 1 audit + 15 items`);
  console.log(`  angadiyas                : 2`);
  if (schema.hasTable('coupons')) {
    console.log(`  coupons                  : 3 (WELCOME10, FESTIVE500, WHOLESALE15)`);
  }
  console.log(`  meta                     : 3`);
  console.log('\nRe-run with --apply to insert all records.');

  const { rows } = await client.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`);
  console.log(`\nExisting tables in DB (${rows.length}):`);
  console.log('  ' + rows.map((r) => r.tablename).join(', '));
}

async function seedAll(client, schema) {
  const stats = {};
  const bump = (table, count = 1) => {
    stats[table] = (stats[table] || 0) + count;
  };

  // 1. States & Cities (fallback if empty)
  if (schema.hasTable('states')) {
    const { rows: stCount } = await client.query('SELECT COUNT(*)::int AS c FROM states');
    if (stCount[0].c === 0) {
      const sampleStates = ['Gujarat', 'Maharashtra', 'Delhi', 'Rajasthan', 'Karnataka'];
      for (const name of sampleStates) {
        const st = await insertRow(client, schema, 'states', { name }, { onConflict: 'ON CONFLICT DO NOTHING', returning: 'id' });
        if (st) bump('states');
        if (st && schema.hasTable('cities')) {
          const cityMap = {
            Gujarat: ['Surat', 'Ahmedabad', 'Vadodara'],
            Maharashtra: ['Mumbai', 'Pune'],
            Delhi: ['New Delhi'],
            Rajasthan: ['Jaipur'],
            Karnataka: ['Bengaluru'],
          };
          for (const cityName of cityMap[name] || []) {
            await insertRow(client, schema, 'cities', { name: cityName, state_id: st.id }, { onConflict: 'ON CONFLICT DO NOTHING', returning: 'id' });
            bump('cities');
          }
        }
      }
    }
  }

  // 2. Stores
  const storeDefs = [
    {
      name: 'Nilmukh Flagship Ecommerce',
      prefix: 'NM',
      address: 'Ring Road Textile Market, Surat, Gujarat 395002',
      phone_number: '9876500001',
      is_ecommarce: true,
    },
    {
      name: 'Nilmukh Wholesale Hub',
      prefix: 'NW',
      address: 'CG Road, Navrangpura, Ahmedabad, Gujarat 380009',
      phone_number: '9876500002',
      is_ecommarce: false,
    },
  ];

  const { rows: existingStores } = await client.query(
    'SELECT id, name, prefix, is_ecommarce FROM stores ORDER BY is_ecommarce DESC, created_at ASC',
  );
  const stores = [...existingStores];
  const existingStoreIds = new Set(stores.map((s) => s.id));

  for (let sIdx = 0; sIdx < storeDefs.length && stores.length < 2; sIdx += 1) {
    const def = storeDefs[sIdx];
    const alreadyPresent = stores.some(
      (s) => s.name === def.name || (sIdx === 0 && s.is_ecommarce),
    );
    if (!alreadyPresent) {
      const created = await insertRow(client, schema, 'stores', def, { returning: 'id, name, prefix, is_ecommarce' });
      if (!existingStoreIds.has(created.id)) {
        stores.push(created);
        existingStoreIds.add(created.id);
        bump('stores');
      }
    }
  }
  const primaryStore = stores.find((s) => s.is_ecommarce) || stores[0];
  const secondaryStore = stores.find((s) => s.id !== primaryStore.id) || stores[0];

  // 3. Users
  const adminPhone = process.env.ADMIN_PHONE || '1234567890';
  const adminPasswordHash = await bcrypt.hash(process.env.ADMIN_PASSWORD || 'admin@123', 10);
  const staffPasswordHash = await bcrypt.hash('staff@123', 10);

  const userDefs = [
    { name: 'root', phone_number: adminPhone, email: `${adminPhone}@nilmukh.com`, password: adminPasswordHash, is_root_user: true, type: 'manager' },
    { name: 'Aarav Patel', phone_number: '9876511111', email: 'aarav.manager@nilmukh.com', password: staffPasswordHash, is_root_user: false, type: 'manager' },
    { name: 'Priya Shah', phone_number: '9876522222', email: 'priya.sales@nilmukh.com', password: staffPasswordHash, is_root_user: false, type: 'manager' },
    { name: 'Rohan Mehta', phone_number: '9876533333', email: 'rohan.accounts@nilmukh.com', password: staffPasswordHash, is_root_user: false, type: 'scanner' },
  ];

  const users = [];
  for (const def of userDefs) {
    const { rows: existing } = await client.query('SELECT id, name, phone_number FROM users WHERE phone_number = $1 LIMIT 1', [def.phone_number]);
    if (existing[0]) {
      users.push(existing[0]);
    } else {
      const created = await insertRow(client, schema, 'users', def, { returning: 'id, name, phone_number' });
      users.push(created);
      bump('users');
    }
  }
  const adminUser = users[0];

  // 4. User Permissions
  if (schema.hasTable('user_permissions')) {
    for (const user of users) {
      for (const store of stores) {
        await insertRow(
          client,
          schema,
          'user_permissions',
          {
            user_id: user.id,
            store_id: store.id,
            permissions: DEFAULT_PERMISSIONS,
          },
          { onConflict: 'ON CONFLICT DO NOTHING', returning: 'user_id' },
        );
        bump('user_permissions');
      }
    }
  }

  // 5. Accounts (per store) + primary_account_id
  const accountsByStore = new Map();
  for (const store of stores) {
    const defs = [
      { name: 'Main Cash Counter', type: 'cash', opening_balance: 250000, balance: 250000, description: 'Primary cash drawer' },
      { name: 'HDFC Current Account', type: 'bank', bank: 'HDFC Bank', branch: 'Ring Road', account_number: '50200012345678', ifsc_code: 'HDFC0001234', holder_name: store.name, opening_balance: 1200000, balance: 1200000, description: 'Main business bank account' },
      { name: 'Razorpay UPI Settlement', type: 'upi', upi_id: 'nilmukh@hdfcbank', opening_balance: 150000, balance: 150000, description: 'Online ecommerce payments' },
    ];
    const list = [];
    for (const def of defs) {
      const { rows: existing } = await client.query('SELECT id, name FROM accounts WHERE store_id = $1 AND name = $2 LIMIT 1', [store.id, def.name]);
      if (existing[0]) {
        list.push(existing[0]);
      } else {
        const acc = await insertRow(
          client,
          schema,
          'accounts',
          { ...def, store_id: store.id, created_by: adminUser.id, updated_by: adminUser.id },
          { returning: 'id, name' },
        );
        list.push(acc);
        bump('accounts');
      }
    }
    accountsByStore.set(store.id, list);

    if (schema.hasCol('stores', 'primary_account_id') && list[1]) {
      await client.query('UPDATE stores SET primary_account_id = $1 WHERE id = $2 AND primary_account_id IS NULL', [list[1].id, store.id]);
    }
  }

  // 6. Category Types (per store)
  const categoryTypeIds = new Map(); // key: `${store.id}:${typeName}`
  if (schema.hasTable('category_types')) {
    for (const store of stores) {
      for (const ct of CATEGORY_TYPES) {
        const { rows: existing } = await client.query(
          'SELECT id FROM category_types WHERE store_id = $1 AND lower(trim(name)) = lower(trim($2)) LIMIT 1',
          [store.id, ct.name],
        );
        let id = existing[0]?.id;
        if (!id) {
          const row = await insertRow(
            client,
            schema,
            'category_types',
            { store_id: store.id, name: ct.name, description: ct.description },
            { returning: 'id' },
          );
          id = row.id;
          bump('category_types');
        }
        categoryTypeIds.set(`${store.id}:${ct.name}`, id);
      }
    }
  }

  // 7. Product Categories & Subcategories + Category Images
  const categoryMap = new Map(); // `${store.id}:${slug}` -> id
  for (const store of stores) {
    for (const cat of CATEGORIES) {
      let parentId;
      const { rows: existingParent } = await client.query(
        `SELECT id FROM product_categories
         WHERE store_id = $1
           AND (
             (lower(trim(name)) = lower(trim($2)) AND parent_id IS NULL)
             OR lower(trim(COALESCE(prefix, ''))) = lower(trim($3))
             ${schema.hasCol('product_categories', 'slug') ? "OR lower(trim(COALESCE(slug, ''))) = lower(trim($4))" : ''}
           )
         LIMIT 1`,
        schema.hasCol('product_categories', 'slug')
          ? [store.id, cat.name, cat.prefix, cat.slug]
          : [store.id, cat.name, cat.prefix],
      );
      if (existingParent[0]) {
        parentId = existingParent[0].id;
        await client.query(
          `UPDATE product_categories
           SET name = $1,
               is_active = true,
               product_type = COALESCE(product_type, $2::product_type),
               category_type_id = COALESCE(category_type_id, $3)
           WHERE id = $4`,
          [cat.name, cat.product_type, categoryTypeIds.get(`${store.id}:${cat.type}`) || null, parentId],
        );
      } else {
        const created = await insertRow(
          client,
          schema,
          'product_categories',
          {
            store_id: store.id,
            name: cat.name,
            description: cat.description,
            slug: cat.slug,
            prefix: cat.prefix,
            product_type: cat.product_type,
            category_type_id: categoryTypeIds.get(`${store.id}:${cat.type}`) || null,
            seo_title: `${cat.name} | Wholesale & Retail Collection`,
            seo_description: cat.description,
            is_active: true,
          },
          { returning: 'id' },
        );
        parentId = created.id;
        bump('product_categories');
      }
      categoryMap.set(`${store.id}:${cat.slug}`, parentId);

      // Category image (unique constraint on image column globally, so make store-specific URL param)
      if (schema.hasTable('product_category_images') && cat.image) {
        const imgUrl = store.id === primaryStore.id
          ? cat.image
          : `${cat.image}&store=${String(store.prefix || store.id).toLowerCase()}`;
        await insertRow(
          client,
          schema,
          'product_category_images',
          {
            product_category_id: parentId,
            image: imgUrl,
            is_primary: true,
          },
          { onConflict: 'ON CONFLICT DO NOTHING', returning: 'id' },
        );
        bump('product_category_images');
      }

      for (const sub of cat.subcategories) {
        let subId;
        const { rows: existingSub } = await client.query(
          `SELECT id FROM product_categories
           WHERE store_id = $1
             AND (
               (lower(trim(name)) = lower(trim($2)) AND parent_id = $3)
               OR lower(trim(COALESCE(prefix, ''))) = lower(trim($4))
               ${schema.hasCol('product_categories', 'slug') ? "OR lower(trim(COALESCE(slug, ''))) = lower(trim($5))" : ''}
             )
           LIMIT 1`,
          schema.hasCol('product_categories', 'slug')
            ? [store.id, sub.name, parentId, sub.prefix, sub.slug]
            : [store.id, sub.name, parentId, sub.prefix],
        );
        if (existingSub[0]) {
          subId = existingSub[0].id;
          await client.query(
            'UPDATE product_categories SET name = $1, parent_id = $2, is_active = true WHERE id = $3',
            [sub.name, parentId, subId],
          );
        } else {
          const createdSub = await insertRow(
            client,
            schema,
            'product_categories',
            {
              store_id: store.id,
              parent_id: parentId,
              name: sub.name,
              description: `${sub.name} under ${cat.name}`,
              slug: sub.slug,
              prefix: sub.prefix,
              seo_title: `${sub.name} | ${cat.name}`,
              seo_description: `Explore our latest ${sub.name.toLowerCase()} collection.`,
              is_active: true,
            },
            { returning: 'id' },
          );
          subId = createdSub.id;
          bump('product_categories');
        }
        categoryMap.set(`${store.id}:${sub.slug}`, subId);
      }
    }
  }

  // 8. Product Units
  const unitDefs = [
    { name: 'Piece', qty: 1, description: 'Single piece unit' },
    { name: 'Pair', qty: 2, description: 'Pair of 2 pieces' },
    { name: 'Pack of 3', qty: 3, description: '3-piece combo pack' },
    { name: 'Set of 4', qty: 4, description: '4-piece assorted set' },
    { name: 'Box of 6', qty: 6, description: 'Wholesale box of 6 pieces' },
    { name: 'Box of 12', qty: 12, description: 'Master carton of 12 pieces' },
  ];
  const unitIdsByStore = new Map();
  if (schema.hasTable('product_units')) {
    for (const store of stores) {
      const ids = [];
      for (const u of unitDefs) {
        const { rows: existing } = await client.query(
          'SELECT id FROM product_units WHERE store_id = $1 AND name = $2 LIMIT 1',
          [store.id, u.name],
        );
        if (existing[0]) {
          ids.push(existing[0].id);
        } else {
          const row = await insertRow(client, schema, 'product_units', { store_id: store.id, ...u }, { returning: 'id' });
          ids.push(row.id);
          bump('product_units');
        }
      }
      unitIdsByStore.set(store.id, ids);
    }
  }

  // 9. Product Variants (jewellery finishes, tones & bangle/ring sizes)
  const variantNames = [
    '18K Gold', 'Yellow Gold', 'Rose Gold', 'Antique Gold', 'Silver Rhodium',
    'Oxidised Silver', 'Pearl Gold', 'Black Enamel', 'Emerald Green', 'Ruby Red',
    'Free Size', 'Adjustable', '2.4', '2.6', '2.8', '16 in',
  ];
  if (schema.hasTable('product_variants')) {
    for (const store of stores) {
      for (const name of variantNames) {
        const { rows: existing } = await client.query(
          'SELECT id FROM product_variants WHERE store_id = $1 AND lower(trim(name)) = lower(trim($2)) LIMIT 1',
          [store.id, name],
        );
        if (!existing[0]) {
          await insertRow(
            client,
            schema,
            'product_variants',
            { store_id: store.id, name, description: `Standard variant ${name}` },
            { returning: 'id' },
          );
          bump('product_variants');
        }
      }
    }
  }

/**
 * Remove all existing products and dependent rows safely so stale/uncategorized
 * products are cleared before regenerating the categorized catalog.
 */
async function resetOldProducts(client, schema, bump) {
  if (!schema.hasTable('products')) return;

  if (schema.hasCol('products', 'associated_product_id')) {
    await client.query('UPDATE products SET associated_product_id = NULL WHERE associated_product_id IS NOT NULL');
  }

  const productDependentTables = [
    'review_media',
    'reviews',
    'order_items',
    'cart_items',
    'transaction_items',
    'quotation_items',
    'supplier_po_items',
    'stock_count_items',
    'stock_product_varients',
    'product_change_logs',
    'product_party_price',
    'product_launches',
    'new_arrival',
    'barcodes',
    'inventory_transactions',
    'inventories',
    'product_images',
    'product_store_details',
  ];

  for (const table of productDependentTables) {
    if (!schema.hasTable(table)) continue;
    await client.query(`DELETE FROM ${quoteIdent(table)}`);
  }

  if (schema.hasTable('notifications') && schema.hasCol('notifications', 'product_id')) {
    await client.query('DELETE FROM notifications WHERE product_id IS NOT NULL');
  }

  // Fallback for any other live table with a foreign key referencing products(id)
  const { rows: fkRows } = await client.query(`
    SELECT DISTINCT tc.relname AS table_name, a.attname AS column_name
    FROM pg_constraint c
    JOIN pg_class tc ON tc.oid = c.conrelid
    JOIN pg_namespace tn ON tn.oid = tc.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.contype = 'f'
      AND tn.nspname = 'public'
      AND c.confrelid = 'public.products'::regclass
      AND tc.relname <> 'products'
  `);

  for (const fk of fkRows) {
    await client.query(
      `DELETE FROM ${quoteIdent(fk.table_name)} WHERE ${quoteIdent(fk.column_name)} IS NOT NULL`,
    );
  }

  const { rowCount } = await client.query('DELETE FROM products');
  if (rowCount > 0) bump('products_removed', rowCount);
}

  // 10. Remove old products, then regenerate 120 categorized products + store details + images + stock + barcodes
  await resetOldProducts(client, schema, bump);

  const seededProducts = [];
  for (let i = 0; i < PRODUCTS.length; i += 1) {
    const p = PRODUCTS[i];
    const primaryCatId = categoryMap.get(`${primaryStore.id}:${p.category_slug}`);
    const primarySubCatId = categoryMap.get(`${primaryStore.id}:${p.sub_category_slug}`);
    const defaultUnitId = unitIdsByStore.get(primaryStore.id)?.[4] || null; // Box of 6

    if (!primaryCatId) {
      throw new Error(`Missing category mapping for slug "${p.category_slug}" on primary store`);
    }

    const created = await insertRow(
      client,
      schema,
      'products',
      {
        name: p.sku_name,
        sku: p.sku_name,
        supplier_code: p.supplier_code,
        model: p.model,
        description: p.description,
        category_id: primaryCatId,
        sub_category_id: primarySubCatId || null,
        is_raw_product: false,
        unit_id: defaultUnitId,
        qty: p.qty,
        product_title: p.product_title,
        short_description: p.short_description,
        long_description: p.long_description,
        slug: p.slug,
        highlights: JSON.stringify(p.highlights),
        specifications: JSON.stringify(p.specifications),
        seo_title: p.seo_title,
        seo_description: p.seo_description,
        meta: JSON.stringify({
          supplier_code: p.supplier_code,
          model: p.model,
          variant: p.variant,
        }),
      },
      { returning: 'id' },
    );
    const productId = created.id;
    const isNew = true;
    bump('products');

    seededProducts.push({ ...p, id: productId });

    // Store-specific pricing, category, unit, variant & web visibility
    for (const store of stores) {
      const branchBump = store.id === primaryStore.id ? 0 : 20;
      const storeCatId = categoryMap.get(`${store.id}:${p.category_slug}`) || primaryCatId;
      const storeUnitId = unitIdsByStore.get(store.id)?.[4] || defaultUnitId;
      await insertRow(
        client,
        schema,
        'product_store_details',
        {
          product_id: productId,
          store_id: store.id,
          category_id: storeCatId,
          unit_id: storeUnitId,
          variant: p.variant,
          purchase_price: p.purchase_price,
          purchase_fifo_rate: p.purchase_price,
          wholes_saller_price: p.wholes_saller_price + branchBump,
          retailer_price: p.retailer_price + branchBump,
          resailer_price: p.resailer_price + branchBump,
          price: p.retailer_price + branchBump,
          currency_rate: 1,
          is_active: true,
          show_on_web: true,
          created_by: adminUser.id,
          updated_by: adminUser.id,
        },
        {
          onConflict: `ON CONFLICT (product_id, store_id) DO UPDATE SET
            category_id = EXCLUDED.category_id,
            unit_id = EXCLUDED.unit_id,
            variant = EXCLUDED.variant,
            is_active = EXCLUDED.is_active,
            show_on_web = EXCLUDED.show_on_web`,
          returning: 'id',
        },
      );
      bump('product_store_details');
    }

    // Product images (2 unique HTTPS Unsplash URLs per product)
    if (isNew && schema.hasTable('product_images')) {
      for (let imgIdx = 0; imgIdx < p.images.length; imgIdx += 1) {
        await insertRow(
          client,
          schema,
          'product_images',
          {
            product_id: productId,
            image: p.images[imgIdx],
            is_primary: imgIdx === 0,
            sequence_no: imgIdx + 1,
          },
          { onConflict: 'ON CONFLICT DO NOTHING', returning: 'id' },
        );
        bump('product_images');
      }
    }

    // Initial stock via inventory_transactions + direct inventories upsert
    if (isNew && schema.hasTable('inventory_transactions')) {
      for (const store of stores) {
        const stockQty = store.id === primaryStore.id ? p.initial_stock : Math.max(15, Math.floor(p.initial_stock * 0.6));
        await insertRow(
          client,
          schema,
          'inventory_transactions',
          {
            store_id: store.id,
            product_id: productId,
            type: 'in',
            quantity: stockQty,
            boxes: stockQty,
            qty_per_box: 1,
            remark: 'Initial opening stock seed',
            created_by: adminUser.id,
          },
          { returning: 'id' },
        );
        bump('inventory_transactions');

        if (schema.hasTable('inventories')) {
          await client.query(
            `
              INSERT INTO inventories (store_id, product_id, stock, stock_boxes)
              VALUES ($1, $2, $3, $3)
              ON CONFLICT (store_id, product_id) DO UPDATE
              SET stock = GREATEST(inventories.stock, EXCLUDED.stock),
                  stock_boxes = GREATEST(inventories.stock_boxes, EXCLUDED.stock_boxes)
            `,
            [store.id, productId, stockQty],
          );
          bump('inventories');
        }
      }
    }

    // Sample barcodes for first 30 products
    if (isNew && i < 30 && schema.hasTable('barcodes')) {
      await insertRow(
        client,
        schema,
        'barcodes',
        {
          product_id: productId,
          code: `SEED-${1001 + i}`,
          quantity: p.qty,
          created_by: adminUser.id,
          updated_by: adminUser.id,
        },
        { returning: 'id' },
      );
      bump('barcodes');
    }
  }

  // 11. Party Categories
  const partyCatDefs = [
    { name: 'Supplier', description: 'Imitation jewellery manufacturers, casting & plating vendors' },
    { name: 'Wholesaler', description: 'Bulk B2B jewellery wholesale buyers' },
    { name: 'Retailer', description: 'Boutique and imitation jewellery showroom owners' },
    { name: 'Reseller', description: 'Social commerce & Instagram jewellery resellers' },
    { name: 'Ecommerce Customer', description: 'Direct online storefront buyers' },
    { name: 'VIP Customer', description: 'High-value repeat customers' },
  ];
  const partyCatMap = new Map();
  if (schema.hasTable('party_categories')) {
    for (const pc of partyCatDefs) {
      const { rows: existing } = await client.query('SELECT id FROM party_categories WHERE name = $1 LIMIT 1', [pc.name]);
      if (existing[0]) {
        partyCatMap.set(pc.name, existing[0].id);
      } else {
        const row = await insertRow(client, schema, 'party_categories', pc, { returning: 'id' });
        partyCatMap.set(pc.name, row.id);
        bump('party_categories');
      }
    }
  }

  // 12. Parties (Jewellery Suppliers, Wholesalers, Retailers, Resellers, Customers)
  const partyDefs = [
    { name: 'Jaipur Kundan Crafts', phone: '9825010001', role: 'Supplier', address: 'Johari Bazar, Jaipur, Rajasthan', discount: 0, opening: 0, courier: 'VRL Logistics', lead: 'wholesale' },
    { name: 'Rajkot Gold Imitation Hub', phone: '9825010002', role: 'Supplier', address: 'Soni Bazar, Rajkot, Gujarat', discount: 0, opening: 0, courier: 'Gati KWE', lead: 'wholesale' },
    { name: 'Malad Demi-Fine Casting', phone: '9825010003', role: 'Supplier', address: 'Malad West, Mumbai, Maharashtra', discount: 0, opening: 0, courier: 'SafeExpress', lead: 'wholesale' },
    { name: 'Shree Ganesh Jewellers', phone: '9825020001', role: 'Wholesaler', address: 'Manek Chowk, Ahmedabad', discount: 5, opening: 25000, courier: 'BlueDart', lead: 'wholesale' },
    { name: 'Zaveri Fashion Ornaments', phone: '9825020002', role: 'Wholesaler', address: 'Zaveri Bazar, Mumbai', discount: 7, opening: 45000, courier: 'Delhivery', lead: 'wholesale' },
    { name: 'Apsara Boutique Pune', phone: '9825030001', role: 'Retailer', address: 'FC Road, Pune, Maharashtra', discount: 3, opening: 12000, courier: 'DTDC', lead: 'retail' },
    { name: 'Lakshmi Pearls Bengaluru', phone: '9825030002', role: 'Retailer', address: 'Commercial Street, Bengaluru', discount: 4, opening: 18000, courier: 'BlueDart', lead: 'retail' },
    { name: 'Neha Glam Reseller', phone: '9825040001', role: 'Reseller', address: 'Malviya Nagar, Jaipur', discount: 2, opening: 5000, courier: 'Delhivery', lead: 'online' },
    { name: 'Ananya Verma', phone: '9825050001', role: 'Ecommerce Customer', address: 'Indiranagar, Bengaluru 560038', discount: 0, opening: 0, courier: 'Delhivery', lead: 'online' },
    { name: 'Kavya Malhotra', phone: '9825050002', role: 'Ecommerce Customer', address: 'Saket, New Delhi 110017', discount: 0, opening: 0, courier: 'BlueDart', lead: 'online' },
    { name: 'Meera Joshi', phone: '9825050003', role: 'VIP Customer', address: 'Bandra West, Mumbai 400050', discount: 5, opening: 0, courier: 'BlueDart', lead: 'online' },
    { name: 'Devika Nair', phone: '9825050004', role: 'Ecommerce Customer', address: 'Satellite Road, Ahmedabad 380015', discount: 0, opening: 0, courier: 'Delhivery', lead: 'online' },
  ];

  const parties = [];
  for (const def of partyDefs) {
    const { rows: existing } = await client.query(
      'SELECT id, name, phone_number FROM parties WHERE store_id = $1 AND phone_number = $2 LIMIT 1',
      [primaryStore.id, def.phone],
    );
    let party = existing[0];
    if (!party) {
      party = await insertRow(
        client,
        schema,
        'parties',
        {
          store_id: primaryStore.id,
          name: def.name,
          phone_number: def.phone,
          address: def.address,
          discount: def.discount,
          opening_balance: def.opening,
          balance: def.opening,
          type: def.role === 'Supplier' ? 'supplier' : 'customer',
          deal_type:
            def.role === 'Supplier'
              ? 'supplier'
              : def.role === 'Wholesaler'
                ? 'wholes_seller'
                : def.role === 'Reseller'
                  ? 'reseller'
                  : 'retailer',
          category_id: partyCatMap.get(def.role) || null,
          courier: JSON.stringify(def.courier),
          lead_type: def.lead,
          priority_type: 'a',
          app_allow: true,
          meta: JSON.stringify({ role: def.role, gstin: `24AAAC${shortId()}1Z5` }),
          created_by: adminUser.id,
          updated_by: adminUser.id,
        },
        { returning: 'id, name, phone_number' },
      );
      bump('parties');
    }
    parties.push({ ...party, role: def.role, address: def.address });

    if (schema.hasTable('party_numbers')) {
      await insertRow(
        client,
        schema,
        'party_numbers',
        { store_id: primaryStore.id, party_id: party.id, number: def.phone, created_by: adminUser.id, updated_by: adminUser.id },
        { onConflict: 'ON CONFLICT DO NOTHING', returning: 'id' },
      );
      bump('party_numbers');
    }
  }

  const suppliers = parties.filter((p) => p.role === 'Supplier');
  const customers = parties.filter((p) => ['Wholesaler', 'Retailer', 'Reseller', 'Ecommerce Customer', 'VIP Customer'].includes(p.role));
  const ecomCustomers = parties.filter((p) => ['Ecommerce Customer', 'VIP Customer'].includes(p.role));

  // 13. Customer Addresses
  const customerAddresses = [];
  if (schema.hasTable('customer_addresses')) {
    for (const c of customers.slice(0, 6)) {
      const { rows: existingAddr } = await client.query(
        'SELECT id FROM customer_addresses WHERE party_id = $1 ORDER BY is_default DESC, created_at ASC LIMIT 1',
        [c.id],
      );
      if (existingAddr[0]) {
        customerAddresses.push({ id: existingAddr[0].id, party_id: c.id });
        continue;
      }

      const addr = await insertRow(
        client,
        schema,
        'customer_addresses',
        {
          party_id: c.id,
          full_name: c.name,
          phone_number: c.phone_number,
          address_line1: c.address,
          city: 'Surat',
          state: 'Gujarat',
          pincode: '395002',
          country: 'India',
          is_default: true,
        },
        { onConflict: 'ON CONFLICT DO NOTHING', returning: 'id' },
      );
      if (addr) {
        customerAddresses.push({ id: addr.id, party_id: c.id });
        bump('customer_addresses');
      }
    }
  }

  // 14. Product Party Prices (supplier special rates)
  if (schema.hasTable('product_party_price') && suppliers.length) {
    for (let i = 0; i < 20 && i < seededProducts.length; i += 1) {
      const prod = seededProducts[i];
      const sup = suppliers[i % suppliers.length];
      await insertRow(
        client,
        schema,
        'product_party_price',
        {
          product_id: prod.id,
          product_ids: [prod.id],
          party_id: sup.id,
          store_id: primaryStore.id,
          price: prod.purchase_price,
          purchase_price: prod.purchase_price,
        },
        { onConflict: 'ON CONFLICT DO NOTHING', returning: 'id' },
      );
      bump('product_party_price');
    }
  }

  // 15. Product Launches, New Arrivals & Notifications
  const now = new Date();
  for (let i = 0; i < 12 && i < seededProducts.length; i += 1) {
    const prod = seededProducts[i];
    if (schema.hasTable('product_launches')) {
      const launch = await insertRow(client, schema, 'product_launches', { product_id: prod.id }, { returning: 'id' });
      bump('product_launches');

      if (launch && schema.hasTable('notifications')) {
        for (const prio of ['a', 'b', 'c']) {
          const visibleFrom = new Date(now.getTime() - 24 * 60 * 60 * 1000);
          const visibleUpto = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
          await insertRow(
            client,
            schema,
            'notifications',
            {
              product_launch_id: launch.id,
              priority_type: prio,
              title: `New Arrival: ${prod.product_title}`,
              body: `Now live in ${prod.category_name} — ${prod.short_description}`,
              visible_from: visibleFrom,
              visible_upto: visibleUpto,
              product_id: prod.id,
          product_ids: [prod.id],
              store_id: primaryStore.id,
            },
            { returning: 'id' },
          );
          bump('notifications');
        }
      }
    }

    if (schema.hasTable('new_arrival')) {
      await insertRow(
        client,
        schema,
        'new_arrival',
        {
          product_id: prod.id,
          product_ids: [prod.id],
          priority_type: ['a', 'b', 'c'][i % 3],
          title: prod.product_title,
          body: prod.short_description,
          visible_from: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
          visible_upto: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
          store_id: primaryStore.id,
        },
        { returning: 'id' },
      );
      bump('new_arrival');
    }
  }

  // 16. Employees & Attendance
  const employeeDefs = [
    { name: 'Vikram Solanki', phone: '9898000001', job_title: 'Store Supervisor', daily_salary: 850 },
    { name: 'Kiran Desai', phone: '9898000002', job_title: 'Sales Executive', daily_salary: 650 },
    { name: 'Suresh Yadav', phone: '9898000003', job_title: 'Warehouse Assistant', daily_salary: 550 },
    { name: 'Pooja Parmar', phone: '9898000004', job_title: 'Packing Coordinator', daily_salary: 500 },
    { name: 'Manish Rathod', phone: '9898000005', job_title: 'Billing Operator', daily_salary: 700 },
    { name: 'Hetal Gohil', phone: '9898000006', job_title: 'Quality Inspector', daily_salary: 600 },
  ];
  const employees = [];
  if (schema.hasTable('employees')) {
    for (let i = 0; i < employeeDefs.length; i += 1) {
      const e = employeeDefs[i];
      const storeId = i < 4 ? primaryStore.id : secondaryStore.id;
      const emp = await insertRow(
        client,
        schema,
        'employees',
        {
          store_id: storeId,
          name: e.name,
          phone_number: e.phone,
          address: 'Surat, Gujarat',
          job_title: e.job_title,
          balance: e.daily_salary * 5,
          daily_salary: e.daily_salary,
          created_by: adminUser.id,
          updated_by: adminUser.id,
        },
        { returning: 'id' },
      );
      if (emp) {
        employees.push({ ...e, id: emp.id });
        bump('employees');

        if (schema.hasTable('employee_attendance')) {
          for (let d = 0; d < 5; d += 1) {
            const attDate = new Date(now.getTime() - d * 86400000).toISOString().slice(0, 10);
            await insertRow(
              client,
              schema,
              'employee_attendance',
              {
                employee_id: emp.id,
                date: attDate,
                day_count: 1,
                day_salary: e.daily_salary,
                remark: 'Full shift present',
                created_by: adminUser.id,
              },
              { onConflict: 'ON CONFLICT DO NOTHING', returning: 'employee_id' },
            );
            bump('employee_attendance');
          }
        }
      }
    }
  }

  // 17. Account Transactions
  const mainAccounts = accountsByStore.get(primaryStore.id) || [];
  if (schema.hasTable('account_transactions') && mainAccounts.length) {
    const bankAcc = mainAccounts[1] || mainAccounts[0];
    const cashAcc = mainAccounts[0];
    const acctTxDefs = [
      { acc: bankAcc.id, type: 'credit', category: 'party_payment', amount: 85000, desc: 'Wholesale payment from Shree Ganesh Garments', party: customers[0]?.id },
      { acc: bankAcc.id, type: 'credit', category: 'party_payment', amount: 120000, desc: 'Invoice settlement from Metro Fashion Hub', party: customers[1]?.id },
      { acc: bankAcc.id, type: 'debit', category: 'party_payment', amount: 95000, desc: 'Fabric & batch purchase payment to Arvind Textiles', party: suppliers[0]?.id },
      { acc: cashAcc.id, type: 'debit', category: 'expense', amount: 14500, desc: 'Store electricity & maintenance bill', party: null },
      { acc: cashAcc.id, type: 'debit', category: 'expense', amount: 8200, desc: 'Packaging boxes, tags & courier bags', party: null },
      { acc: cashAcc.id, type: 'debit', category: 'employee_payment', amount: 12000, desc: 'Weekly staff advance payout', party: null, emp: employees[0]?.id },
      { acc: bankAcc.id, type: 'credit', category: 'other', amount: 50000, desc: 'Razorpay ecommerce weekly settlement', party: null },
      { acc: cashAcc.id, type: 'credit', category: 'party_payment', amount: 22500, desc: 'Counter cash receipt from Vogue Boutique', party: customers[2]?.id },
    ];
    const { rows: triggerRows } = await client.query(
      `SELECT 1
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relname = 'account_transactions'
         AND t.tgname = 'trg_account_transactions_serial_number'
         AND NOT t.tgisinternal
       LIMIT 1`,
    );
    const hasSerialTrigger = triggerRows.length > 0;
    let nextSerial = 1;
    if (!hasSerialTrigger) {
      const { rows: maxRows } = await client.query(
        `SELECT COALESCE(MAX(serial_number::bigint), 0) + 1 AS next_serial
         FROM account_transactions
         WHERE serial_number::text ~ '^[0-9]+$'`,
      );
      nextSerial = Number(maxRows[0]?.next_serial || 1);
    }

    for (let i = 0; i < acctTxDefs.length; i += 1) {
      const tx = acctTxDefs[i];
      const { rows: existingAcctTx } = await client.query(
        `SELECT id FROM account_transactions
         WHERE account_id = $1 AND type = $2 AND category = $3 AND amount = $4 AND description = $5
         LIMIT 1`,
        [tx.acc, tx.type, tx.category, tx.amount, tx.desc],
      );
      if (existingAcctTx[0]) continue;

      await insertRow(
        client,
        schema,
        'account_transactions',
        {
          serial_number: hasSerialTrigger ? undefined : nextSerial++,
          account_id: tx.acc,
          type: tx.type,
          category: tx.category,
          amount: tx.amount,
          description: tx.desc,
          associated_party_id: tx.party || null,
          associated_employee_id: tx.emp || null,
          created_by: adminUser.id,
          date: new Date(now.getTime() - i * 86400000),
        },
        { returning: 'id' },
      );
      bump('account_transactions');
    }
  }

  // 18. Angadiyas (inter-store remittances)
  if (schema.hasTable('angadiyas') && parties.length) {
    for (let i = 0; i < 2; i += 1) {
      await insertRow(
        client,
        schema,
        'angadiyas',
        {
          amount: i === 0 ? 45000 : 32000,
          payer_party_id: customers[i]?.id || parties[0].id,
          sender_store_id: primaryStore.id,
          receiver_store_id: secondaryStore.id,
          receive_date: i === 0 ? now : null,
          remark: i === 0 ? 'Cleared branch settlement transfer' : 'Pending weekly remittance',
          status: i === 0 ? 'received' : 'pending',
          created_by: adminUser.id,
          updated_by: adminUser.id,
        },
        { returning: 'id' },
      );
      bump('angadiyas');
    }
  }

  // 19. Transactions (Bills) & Items & History
  if (schema.hasTable('transactions')) {
    for (let b = 0; b < 6; b += 1) {
      const isPurchase = b < 2;
      const txNumber = `${isPurchase ? 'PUR' : 'SAL'}-${String(b + 1).padStart(4, '0')}`;
      const { rows: existingTx } = await client.query(
        'SELECT id FROM transactions WHERE transaction_number = $1 LIMIT 1',
        [txNumber],
      );
      if (existingTx[0]) continue;

      const party = isPurchase ? suppliers[b % suppliers.length] : customers[b % customers.length];
      const lineItems = seededProducts.slice(b * 3, b * 3 + 3);
      const subtotal = lineItems.reduce((sum, prod) => {
        const rate = isPurchase ? prod.purchase_price : prod.wholes_saller_price;
        return sum + rate * 6;
      }, 0);
      const taxPct = 5;
      const grandTotal = Number((subtotal * (1 + taxPct / 100)).toFixed(2));

      const tx = await insertRow(
        client,
        schema,
        'transactions',
        {
          serial_number: 1001 + b,
          transaction_number: txNumber,
          store_id: primaryStore.id,
          party_id: party.id,
          type: isPurchase ? 'purchase' : 'sale',
          status: isPurchase ? 'verified' : b % 2 === 0 ? 'verified' : 'pending',
          total: subtotal,
          cash_discount: 0,
          discount: 0,
          tax: taxPct,
          grand_total: grandTotal,
          remark: isPurchase ? 'Batch stock replenishment' : 'Wholesale order dispatch',
          sale_bill: !isPurchase,
          date: new Date(now.getTime() - (b + 1) * 86400000),
          created_by: adminUser.id,
          updated_by: adminUser.id,
        },
        { returning: 'id' },
      );
      if (tx) {
        bump('transactions');
        for (let li = 0; li < lineItems.length; li += 1) {
          const prod = lineItems[li];
          const rate = isPurchase ? prod.purchase_price : prod.wholes_saller_price;
          await insertRow(
            client,
            schema,
            'transaction_items',
            {
              transaction_id: tx.id,
              product_id: prod.id,
          product_ids: [prod.id],
              quantity: 6,
              price: rate,
              discount: 0,
              total: rate * 6,
              line_serial: li + 1,
              multiplier: 1,
              remark: prod.variant,
            },
            { returning: 'id' },
          );
          bump('transaction_items');
        }
        if (schema.hasTable('transaction_history')) {
          await insertRow(
            client,
            schema,
            'transaction_history',
            {
              bill_id: tx.id,
              action: 'created',
              remark: 'Seeded transaction record',
              created_by: adminUser.id,
            },
            { returning: 'id' },
          );
          bump('transaction_history');
        }
      }
    }
  }

  // 20. Supplier PO & Items
  if (schema.hasTable('supplier_po') && suppliers.length) {
    for (let s = 0; s < 2; s += 1) {
      const poNumber = `PO-NM-2026-${String(s + 1).padStart(3, '0')}`;
      const { rows: existingPo } = await client.query(
        'SELECT id FROM supplier_po WHERE po_number = $1 LIMIT 1',
        [poNumber],
      );
      if (existingPo[0]) continue;

      const poItems = seededProducts.slice(s * 4, s * 4 + 4);
      const totalAmount = poItems.reduce((sum, prod) => sum + prod.purchase_price * 12, 0);
      const po = await insertRow(
        client,
        schema,
        'supplier_po',
        {
          po_number: poNumber,
          date: new Date(),
          store_id: primaryStore.id,
          party_id: suppliers[s % suppliers.length].id,
          supplier_id: suppliers[s % suppliers.length].id,
          status: 'pending',
          total_amount: totalAmount,
          remark: 'Seasonal restock purchase order',
          created_by: adminUser.id,
          updated_by: adminUser.id,
        },
        { returning: 'id' },
      );
      if (po) {
        bump('supplier_po');
        if (schema.hasTable('supplier_po_items')) {
          for (const prod of poItems) {
            await insertRow(
              client,
              schema,
              'supplier_po_items',
              {
                po_id: po.id,
                product_id: prod.id,
          product_ids: [prod.id],
                quantity: 12,
                rate: prod.purchase_price,
                amount: prod.purchase_price * 12,
              },
              { returning: 'id' },
            );
            bump('supplier_po_items');
          }
        }
      }
    }
  }

  // 21. Quotations & Items
  if (schema.hasTable('quotations') && customers.length) {
    for (let q = 0; q < 2; q += 1) {
      const qItems = seededProducts.slice(20 + q * 3, 23 + q * 3);
      const total = qItems.reduce((sum, prod) => sum + prod.wholes_saller_price * 6, 0);
      const quotation = await insertRow(
        client,
        schema,
        'quotations',
        {
          party_id: customers[q].id,
          serial_number: q + 1,
          total,
          cash_discount: 0,
          tax: 5,
          grand_total: Number((total * 1.05).toFixed(2)),
          remark: 'Festive collection price quotation',
        },
        { returning: 'id' },
      );
      if (quotation) {
        bump('quotations');
        if (schema.hasTable('quotation_items')) {
          for (const prod of qItems) {
            await insertRow(
              client,
              schema,
              'quotation_items',
              {
                quotation_id: quotation.id,
                product_id: prod.id,
          product_ids: [prod.id],
                quantity: 6,
                price: prod.wholes_saller_price,
                discount: 0,
                total: prod.wholes_saller_price * 6,
                remarks: 'Standard wholesale box',
              },
              { returning: 'id' },
            );
            bump('quotation_items');
          }
        }
      }
    }
  }

  // 22. Carts & Cart Items
  const seededCarts = [];
  if (schema.hasTable('carts')) {
    for (let c = 0; c < 2; c += 1) {
      const cart = await insertRow(
        client,
        schema,
        'carts',
        {
          user_id: users[(c + 1) % users.length].id,
          store_id: primaryStore.id,
          status: 'active',
          customer_address_id: customerAddresses[c]?.id || null,
        },
        { returning: 'id' },
      );
      if (cart) {
        seededCarts.push(cart);
        bump('carts');
        if (schema.hasTable('cart_items')) {
          for (const prod of seededProducts.slice(c * 2, c * 2 + 2)) {
            await insertRow(
              client,
              schema,
              'cart_items',
              {
                cart_id: cart.id,
                product_id: prod.id,
          product_ids: [prod.id],
                quantity: 2,
                price: prod.retailer_price,
              },
              { returning: 'id' },
            );
            bump('cart_items');
          }
        }
      }
    }
  }

  // 23. Ecommerce Orders, Order Items, Payment Transactions & Reviews
  const orderStatuses = ['delivered', 'delivered', 'delivered', 'out_for_delivery', 'accept', 'processing'];
  const seededOrders = [];
  if (schema.hasTable('orders')) {
    for (let o = 0; o < orderStatuses.length; o += 1) {
      const party = ecomCustomers[o % ecomCustomers.length] || customers[o % customers.length];
      const addr = customerAddresses.find((a) => a.party_id === party.id) || customerAddresses[0] || null;
      const orderProducts = seededProducts.slice(o * 4, o * 4 + 2);
      const subtotal = orderProducts.reduce((sum, prod) => sum + prod.retailer_price * 2, 0);
      const tax = 5;
      const totalAmount = Number((subtotal * 1.05).toFixed(2));
      const orderNumber = `ORD-NM-2026-${String(o + 101).padStart(4, '0')}`;

      const { rows: existingOrder } = await client.query('SELECT id FROM orders WHERE order_number = $1 LIMIT 1', [orderNumber]);
      if (existingOrder[0]) continue;

      const order = await insertRow(
        client,
        schema,
        'orders',
        {
          order_number: orderNumber,
          user_id: adminUser.id,
          store_id: primaryStore.id,
          party_id: party.id,
          customer_address_id: addr?.id || null,
          type: 'sale',
          status: orderStatuses[o],
          subtotal,
          cash_discount: 0,
          discount: 0,
          tax,
          total_amount: totalAmount,
          payment_method: o % 2 === 0 ? 'razorpay' : 'cod',
          sale_bill: orderStatuses[o] === 'delivered',
          date: new Date(now.getTime() - (o + 2) * 86400000),
          from: 'web',
          created_by: adminUser.id,
          updated_by: adminUser.id,
          remark: `Ecommerce order (${orderStatuses[o]})`,
        },
        { returning: 'id' },
      );

      if (!order) continue;
      bump('orders');
      const items = [];
      if (schema.hasTable('order_items')) {
        for (const prod of orderProducts) {
          const item = await insertRow(
            client,
            schema,
            'order_items',
            {
              order_id: order.id,
              product_id: prod.id,
          product_ids: [prod.id],
              quantity: 2,
              price: prod.retailer_price,
              discount: 0,
              total: prod.retailer_price * 2,
              remark: prod.variant,
            },
            { returning: 'id' },
          );
          if (item) {
            items.push({ id: item.id, product: prod });
            bump('order_items');
          }
        }
      }
      seededOrders.push({ id: order.id, party_id: party.id, status: orderStatuses[o], totalAmount, items });

      if (schema.hasTable('payment_transactions')) {
        await insertRow(
          client,
          schema,
          'payment_transactions',
          {
            party_id: party.id,
            order_id: order.id,
            cart_id: seededCarts[o % seededCarts.length]?.id || null,
            razorpay_order_id: `order_seed_${o + 1}_${shortId()}`,
            razorpay_payment_id: orderStatuses[o] !== 'processing' ? `pay_seed_${o + 1}_${shortId()}` : null,
            amount: totalAmount,
            currency: 'INR',
            payment_method: o % 2 === 0 ? 'upi' : 'card',
            status: orderStatuses[o] === 'processing' ? 'pending' : 'paid',
            order_created: true,
            payment_verified: orderStatuses[o] !== 'processing',
          },
          { returning: 'id' },
        );
        bump('payment_transactions');
      }
    }
  }

  // 24. Reviews & Review Media (for delivered orders)
  const reviewSamples = [
    { rating: 5, title: 'Looks like real 18K gold!', comment: 'Zero tarnish even after daily wear. Lightweight, super glossy finish, and gorgeous packaging.' },
    { rating: 4, title: 'Great value for imitation jewellery', comment: 'Stones shine beautifully in person just like the photos. Fast dispatch and neatly packed in pouches.' },
    { rating: 5, title: 'Bestseller in our boutique', comment: 'Our women customers love this anti-tarnish finish. Definitely reordering next week!' },
  ];
  if (schema.hasTable('reviews')) {
    for (let i = 0; i < seededOrders.length; i += 1) {
      const ord = seededOrders[i];
      if (ord.status !== 'delivered') continue;

      // Overall order review
      const overall = await insertRow(
        client,
        schema,
        'reviews',
        {
          store_id: primaryStore.id,
          order_id: ord.id,
          party_id: ord.party_id,
          product_id: null,
          rating: 5,
          title: 'Smooth delivery & great quality',
          comment: 'Everything arrived safely packed and matched expectations.',
        },
        { onConflict: 'ON CONFLICT DO NOTHING', returning: 'id' },
      );
      if (overall) bump('reviews');

      // Product-specific reviews
      for (let j = 0; j < ord.items.length; j += 1) {
        const it = ord.items[j];
        const sample = reviewSamples[(i + j) % reviewSamples.length];
        const rev = await insertRow(
          client,
          schema,
          'reviews',
          {
            store_id: primaryStore.id,
            order_id: ord.id,
            party_id: ord.party_id,
            product_id: it.product.id,
            order_item_id: it.id,
            rating: sample.rating,
            title: sample.title,
            comment: sample.comment,
          },
          { onConflict: 'ON CONFLICT DO NOTHING', returning: 'id' },
        );
        if (rev) {
          bump('reviews');
          if (schema.hasTable('review_media')) {
            await insertRow(
              client,
              schema,
              'review_media',
              {
                review_id: rev.id,
                media_type: 'image',
                file_key: it.product.images[0],
                sort_order: 0,
              },
              { returning: 'id' },
            );
            bump('review_media');
          }
        }
      }
    }
  }

  // 25. Notes & Reminders
  if (schema.hasTable('notes')) {
    for (let i = 0; i < 6 && i < parties.length; i += 1) {
      await insertRow(
        client,
        schema,
        'notes',
        {
          store_id: primaryStore.id,
          party_id: parties[i].id,
          title: `Account Note - ${parties[i].name}`,
          content: 'Confirmed seasonal catalog preferences and dispatch courier instructions.',
          created_by: adminUser.id,
          updated_by: adminUser.id,
        },
        { returning: 'id' },
      );
      bump('notes');
    }
  }
  if (schema.hasTable('reminders')) {
    for (let i = 0; i < 6 && i < parties.length; i += 1) {
      await insertRow(
        client,
        schema,
        'reminders',
        {
          store_id: primaryStore.id,
          party_id: parties[i].id,
          remind_at: new Date(now.getTime() + (i + 1) * 86400000),
          title: `Follow up with ${parties[i].name}`,
          note: 'Share updated new arrival lookbook & confirm next order.',
          created_by: adminUser.id,
          updated_by: adminUser.id,
        },
        { returning: 'id' },
      );
      bump('reminders');
    }
  }

  // 26. Stock Counts & Items
  if (schema.hasTable('stock_counts')) {
    const sc = await insertRow(
      client,
      schema,
      'stock_counts',
      {
        store_id: primaryStore.id,
        status: 'completed',
        remark: 'Monthly cycle stock audit',
        created_by: adminUser.id,
        updated_by: adminUser.id,
      },
      { returning: 'id' },
    );
    if (sc) {
      bump('stock_counts');
      if (schema.hasTable('stock_count_items')) {
        for (const prod of seededProducts.slice(0, 15)) {
          await insertRow(
            client,
            schema,
            'stock_count_items',
            {
              stock_count_id: sc.id,
              product_id: prod.id,
          product_ids: [prod.id],
              expected_quantity: prod.initial_stock,
              counted_quantity: prod.initial_stock,
              difference: 0,
            },
            { returning: 'id' },
          );
          bump('stock_count_items');
        }
      }
    }
  }

  // 27. Coupons (only if table exists in live DB)
  if (schema.hasTable('coupons')) {
    const couponDefs = [
      {
        code: 'WELCOME10',
        title: 'Welcome 10% Off',
        description: 'Flat 10% off on your first online order above ₹1,500.',
        scope: 'general',
        discount_type: 'percent',
        discount_value: 10,
        discount: JSON.stringify({ type: 'percent', ranges: [{ min: 1500, value: 10 }] }),
        max_discount_amount: 1000,
        min_order_amount: 1500,
        is_auto_apply: false,
        is_stackable: false,
        is_active: true,
        is_influencer: false,
      },
      {
        code: 'FESTIVE500',
        title: 'Festive ₹500 Off',
        description: 'Save ₹500 on festive orders above ₹5,000.',
        scope: 'general',
        discount_type: 'flat',
        discount_value: 500,
        discount: JSON.stringify({ type: 'flat', ranges: [{ min: 5000, value: 500 }] }),
        max_discount_amount: 500,
        min_order_amount: 5000,
        is_auto_apply: false,
        is_stackable: false,
        is_active: true,
        is_influencer: false,
      },
      {
        code: 'WHOLESALE15',
        title: 'Bulk Wholesale 15% Off',
        description: '15% discount for wholesale orders above ₹25,000.',
        scope: 'general',
        discount_type: 'percent',
        discount_value: 15,
        discount: JSON.stringify({ type: 'percent', ranges: [{ min: 25000, value: 15 }] }),
        max_discount_amount: 5000,
        min_order_amount: 25000,
        is_auto_apply: false,
        is_stackable: false,
        is_active: true,
        is_influencer: false,
      },
    ];
    for (const c of couponDefs) {
      await insertRow(
        client,
        schema,
        'coupons',
        {
          ...c,
          store_id: primaryStore.id,
          priority: 1,
          min_eligible_amount: 0,
          created_by: adminUser.id,
          updated_by: adminUser.id,
        },
        { onConflict: 'ON CONFLICT DO NOTHING', returning: 'id' },
      );
      bump('coupons');
    }
  }

  // 28. Meta
  if (schema.hasTable('meta')) {
    const metaDefs = [
      { key: 'storefront_config', value: JSON.stringify({ currency: 'INR', min_order_amount: 1000, free_shipping_above: 2999 }) },
      { key: 'catalog_seed_info', value: JSON.stringify({ products_count: PRODUCTS.length, categories_count: CATEGORIES.length, seeded_at: now.toISOString() }) },
      { key: 'support_contact', value: JSON.stringify({ phone: '+91-9876500001', email: 'support@nilmukh.com', hours: 'Mon-Sat 10:00-19:00 IST' }) },
    ];
    for (const m of metaDefs) {
      const { rows: existing } = await client.query('SELECT id FROM meta WHERE key = $1 LIMIT 1', [m.key]);
      if (!existing[0]) {
        await insertRow(client, schema, 'meta', m, { returning: 'id' });
        bump('meta');
      }
    }
  }

  return stats;
}

async function main() {
  const nodeEnv = process.env.NODE_ENV || 'local';
  const dbName = process.env.DB_NAME;

  if (!dbName) {
    console.error('ERROR: DB_NAME is missing. Set it in .env or environment variables.');
    console.error('Example: DB_HOST=localhost DB_PORT=5432 DB_USER=postgres DB_PASSWORD=postgres DB_NAME=nilmukh node db/scripts/seedAllData.js --apply');
    process.exit(1);
  }

  if (nodeEnv === 'prod' && APPLY && !CONFIRM_PROD) {
    console.error('Refusing to seed production database without --confirm-prod');
    process.exit(1);
  }

  console.log('Seed All Database Tables');
  console.log(`  database : ${dbName}`);
  console.log(`  host     : ${process.env.DB_HOST || 'localhost'}`);
  console.log(`  env      : ${nodeEnv}`);
  console.log(`  mode     : ${APPLY ? 'APPLY' : 'dry-run'}`);
  console.log(`  products : ${PRODUCTS.length} across ${CATEGORIES.length} parent categories`);

  const pool = createPool();
  const client = await pool.connect();

  try {
    const schema = await loadSchema(client);

    if (!APPLY) {
      await printDryRunSummary(client, schema);
      return;
    }

    await client.query('BEGIN');
    const stats = await seedAll(client, schema);
    await client.query('COMMIT');

    console.log('\nSeeding completed successfully! Inserted/processed counts:');
    for (const [table, count] of Object.entries(stats).sort()) {
      console.log(`  ${table.padEnd(32)} ${count}`);
    }
    console.log('\nDefault login credentials:');
    console.log(`  Admin phone    : ${process.env.ADMIN_PHONE || '1234567890'}`);
    console.log(`  Admin password : ${process.env.ADMIN_PASSWORD || 'admin@123'}`);
    console.log('  Staff password : staff@123');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      /* ignore */
    }
    console.error('Seed failed and rolled back:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();

