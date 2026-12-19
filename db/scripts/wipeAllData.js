/**
 * Delete ALL application data from the database (keeps schema + migrations).
 *
 * Usage (from sadhna-back):
 *   node db/scripts/wipeAllData.js
 *   node db/scripts/wipeAllData.js --apply
 *   node db/scripts/wipeAllData.js --apply --keep-states-cities
 *
 * Options:
 *   --apply                 Execute truncate (default is dry-run)
 *   --keep-states-cities    Do not truncate states / cities reference tables
 *   --confirm-prod          Required when NODE_ENV=prod
 */
const path = require('path');
const { Pool } = require('pg');

require('dotenv').config({
  path: path.join(__dirname, '../../.env'),
  override: true,
});

const APPLY = process.argv.includes('--apply');
const KEEP_STATES_CITIES = process.argv.includes('--keep-states-cities');
const CONFIRM_PROD = process.argv.includes('--confirm-prod');

const EXCLUDED_TABLES = new Set(['schema_migrations']);

if (KEEP_STATES_CITIES) {
  EXCLUDED_TABLES.add('states');
  EXCLUDED_TABLES.add('cities');
}

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl: { rejectUnauthorized: false },
});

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

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

async function main() {
  const nodeEnv = process.env.NODE_ENV || 'local';
  const dbName = process.env.DB_NAME;

  if (!dbName) {
    console.error('DB_NAME is missing from .env');
    process.exit(1);
  }

  if (nodeEnv === 'prod' && APPLY && !CONFIRM_PROD) {
    console.error('Refusing to wipe production database without --confirm-prod');
    process.exit(1);
  }

  const client = await pool.connect();

  try {
    const tables = await getTables(client);

    if (!tables.length) {
      console.log('No tables found to truncate.');
      return;
    }

    console.log('Wipe all data');
    console.log(`  database : ${dbName}`);
    console.log(`  host     : ${process.env.DB_HOST}`);
    console.log(`  env      : ${nodeEnv}`);
    console.log(`  mode     : ${APPLY ? 'APPLY (destructive)' : 'dry-run'}`);
    if (KEEP_STATES_CITIES) {
      console.log('  keeping  : states, cities');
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

    if (!APPLY) {
      console.log('\nDry-run only. Re-run with --apply to delete all data.');
      return;
    }

    const truncateSql = `TRUNCATE TABLE ${tables.map(quoteIdent).join(', ')} RESTART IDENTITY CASCADE`;

    await client.query('BEGIN');
    await client.query(truncateSql);
    await client.query('COMMIT');

    console.log('\nDone. All application data has been deleted.');
    console.log('Schema and schema_migrations were kept.');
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
