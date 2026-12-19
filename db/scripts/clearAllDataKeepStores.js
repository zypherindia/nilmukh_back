/**
 * Clear ALL application data, but KEEP store rows.
 *
 * Keeps:
 *   - stores
 *   - schema_migrations
 *
 * Clears:
 *   - every other public table (parties, products, bills, users, etc.)
 *
 * Usage (from sadhna-back):
 *   node db/scripts/clearAllDataKeepStores.js
 *   node db/scripts/clearAllDataKeepStores.js --apply
 *   node db/scripts/clearAllDataKeepStores.js --apply --keep-states-cities
 *   node db/scripts/clearAllDataKeepStores.js --apply --keep-permissions
 *   node db/scripts/clearAllDataKeepStores.js --apply --confirm-prod
 *
 * Options:
 *   --apply                 Execute truncate (default is dry-run)
 *   --keep-states-cities    Do not truncate states / cities
 *   --keep-permissions      Do not truncate permissions / role / role_permissions
 *   --confirm-prod          Required when NODE_ENV=prod
 *
 * After wipe, seed a root admin again:
 *   node db/scripts/seedAdminUser.js --apply
 */
const path = require('path');
const { Pool } = require('pg');

require('dotenv').config({
  path: path.join(__dirname, '../../.env'),
  override: true,
});

const APPLY = process.argv.includes('--apply');
const KEEP_STATES_CITIES = process.argv.includes('--keep-states-cities');
const KEEP_PERMISSIONS = process.argv.includes('--keep-permissions');
const CONFIRM_PROD = process.argv.includes('--confirm-prod');

const EXCLUDED_TABLES = new Set(['schema_migrations', 'stores']);

if (KEEP_STATES_CITIES) {
  EXCLUDED_TABLES.add('states');
  EXCLUDED_TABLES.add('cities');
}

if (KEEP_PERMISSIONS) {
  EXCLUDED_TABLES.add('permissions');
  EXCLUDED_TABLES.add('role');
  EXCLUDED_TABLES.add('role_permissions');
}

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl: { rejectUnauthorized: false },
});

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

async function getTables(client) {
  const { rows } = await client.query(`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
    ORDER BY tablename
  `);

  return rows
    .map((row) => row.tablename)
    .filter((name) => !EXCLUDED_TABLES.has(name));
}

async function getRowCounts(client, tables) {
  const counts = await Promise.all(
    tables.map(async (table) => {
      const { rows } = await client.query(
        `SELECT COUNT(*)::bigint AS count FROM ${quoteIdent(table)}`,
      );
      return { table, count: Number(rows[0].count) };
    }),
  );

  return counts;
}

async function getStoreCount(client) {
  const { rows } = await client.query(
    'SELECT COUNT(*)::bigint AS count FROM stores',
  );
  return Number(rows[0].count);
}

async function main() {
  const nodeEnv = process.env.NODE_ENV || 'local';
  const dbName = process.env.DB_NAME;

  if (!dbName) {
    console.error('DB_NAME is missing from .env');
    process.exit(1);
  }

  if (nodeEnv === 'prod' && APPLY && !CONFIRM_PROD) {
    console.error('Refusing to clear production database without --confirm-prod');
    process.exit(1);
  }

  const client = await pool.connect();

  try {
    const tables = await getTables(client);
    const storeCount = await getStoreCount(client);

    if (!tables.length) {
      console.log('No tables found to truncate.');
      return;
    }

    console.log('Clear all data (keep stores)');
    console.log(`  database : ${dbName}`);
    console.log(`  host     : ${process.env.DB_HOST}`);
    console.log(`  env      : ${nodeEnv}`);
    console.log(`  mode     : ${APPLY ? 'APPLY (destructive)' : 'dry-run'}`);
    console.log(`  keeping  : stores (${storeCount} rows), schema_migrations`);
    if (KEEP_STATES_CITIES) {
      console.log('            states, cities');
    }
    if (KEEP_PERMISSIONS) {
      console.log('            permissions, role, role_permissions');
    }
    console.log(`  excluded : ${[...EXCLUDED_TABLES].join(', ')}`);
    console.log(`  tables   : ${tables.length}`);
    console.log('');

    const counts = await getRowCounts(client, tables);
    const totalRows = counts.reduce((sum, row) => sum + row.count, 0);

    counts.forEach(({ table, count }) => {
      if (count > 0) {
        console.log(`  ${table.padEnd(40)} ${count}`);
      }
    });

    console.log('');
    console.log(`Total rows to delete: ${totalRows}`);
    console.log(`Stores kept         : ${storeCount}`);

    if (!APPLY) {
      console.log('\nDry-run only. Re-run with --apply to delete data.');
      return;
    }

    const truncateSql = `TRUNCATE TABLE ${tables
      .map(quoteIdent)
      .join(', ')} RESTART IDENTITY CASCADE`;

    await client.query('BEGIN');

    // stores.primary_account_id references accounts — clear before truncate
    await client.query(`
      UPDATE stores
      SET primary_account_id = NULL,
          whatsapp_id = NULL,
          updated_at = CURRENT_TIMESTAMP
    `);

    await client.query(truncateSql);
    await client.query('COMMIT');

    const storesAfter = await getStoreCount(client);

    console.log('\nDone. All application data deleted.');
    console.log(`Stores kept: ${storesAfter}`);
    console.log('Schema and schema_migrations were kept.');
    console.log('\nNext step (create root admin):');
    console.log('  node db/scripts/seedAdminUser.js --apply');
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
