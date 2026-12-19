#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Deletes all rows in target DB `barcodes`, then copies every row from source DB.
 * Disables `handle_barcode_insert_trigger` during INSERT so serial_number/code match source.
 *
 * Run: node db/scripts/AprilDbUpdate/updatebarcode.js
 *
 * Env (optional): SOURCE_DB_NAME, TARGET_DB_NAME, DB_HOST, DB_PORT, DB_USER, DB_PASSWORD
 */
const { Client } = require('pg');

const SOURCE_DB_NAME = process.env.SOURCE_DB_NAME || 'vb_brothers';
const TARGET_DB_NAME = process.env.TARGET_DB_NAME || 'vb_brothers_2026';
const DB_HOST = process.env.DB_HOST || 'ip';
const DB_PORT = Number(process.env.DB_PORT || 5432);
const DB_USER = process.env.DB_USER || 'admin';
const DB_PASSWORD = process.env.DB_PASSWORD || 'password';

const BARCODE_COLUMNS = [
  'id',
  'product_id',
  'serial_number',
  'code',
  'quantity',
  'created_at',
  'updated_at',
  'created_by',
  'updated_by',
];

function clientForDb(database) {
  return new Client({
    host: DB_HOST,
    port: DB_PORT,
    user: DB_USER,
    password: DB_PASSWORD,
    database,
  });
}

async function main() {
  const sourceClient = clientForDb(SOURCE_DB_NAME);
  const targetClient = clientForDb(TARGET_DB_NAME);

  await sourceClient.connect();
  await targetClient.connect();

  let triggerDisabled = false;

  try {
    await targetClient.query('BEGIN');

    const { rows: barcodes } = await sourceClient.query(`
      SELECT ${BARCODE_COLUMNS.join(', ')}
      FROM barcodes
      ORDER BY serial_number
    `);

    await targetClient.query('DELETE FROM barcodes');

    await targetClient.query('ALTER TABLE barcodes DISABLE TRIGGER handle_barcode_insert_trigger');
    triggerDisabled = true;

    await barcodes.reduce(async (prev, b) => {
      await prev;
      await targetClient.query(
        `
        INSERT INTO barcodes (
          id, product_id, serial_number, code, quantity,
          created_at, updated_at, created_by, updated_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `,
        [
          b.id,
          b.product_id,
          b.serial_number,
          b.code,
          b.quantity,
          b.created_at,
          b.updated_at,
          b.created_by,
          b.updated_by,
        ],
      );
    }, Promise.resolve());

    await targetClient.query('ALTER TABLE barcodes ENABLE TRIGGER handle_barcode_insert_trigger');
    triggerDisabled = false;

    await targetClient.query('COMMIT');
    console.log(`Barcodes: deleted target, inserted ${barcodes.length} from ${SOURCE_DB_NAME} -> ${TARGET_DB_NAME}`);
  } catch (error) {
    await targetClient.query('ROLLBACK');
    console.error('Barcode sync failed. Rolled back.', error);
    process.exitCode = 1;
  } finally {
    if (triggerDisabled) {
      try {
        await targetClient.query('ALTER TABLE barcodes ENABLE TRIGGER handle_barcode_insert_trigger');
      } catch (e) {
        console.warn('Could not re-enable barcode trigger:', e.message);
      }
    }
    await sourceClient.end();
    await targetClient.end();
  }
}

main();
