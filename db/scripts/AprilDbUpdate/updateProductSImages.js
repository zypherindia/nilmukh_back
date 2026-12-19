#!/usr/bin/env node
/* eslint-disable no-console */
const { Client } = require('pg');

const SOURCE_DB_NAME = process.env.SOURCE_DB_NAME || 'vb_brothers';
const TARGET_DB_NAME = process.env.TARGET_DB_NAME || 'vb_brothers_2026';
const DB_HOST = process.env.DB_HOST || 'ip';
const DB_PORT = Number(process.env.DB_PORT || 5432);
const DB_USER = process.env.DB_USER || 'postgres';
const DB_PASSWORD = process.env.DB_PASSWORD || 'password';

function getDbConfig(database) {
  return {
    host: DB_HOST,
    port: DB_PORT,
    user: DB_USER,
    password: DB_PASSWORD,
    database,
  };
}

async function main() {
  const sourceClient = new Client(getDbConfig(SOURCE_DB_NAME));
  const targetClient = new Client(getDbConfig(TARGET_DB_NAME));

  await sourceClient.connect();
  await targetClient.connect();

  try {
    await targetClient.query('BEGIN');

    const productImages = await sourceClient.query(`
      SELECT
        id,
        product_id,
        image,
        is_primary
      FROM product_images
    `);

    await productImages.rows.reduce(async (prev, row) => {
      await prev;
      await targetClient.query(
        `
        INSERT INTO product_images (id, product_id, image, is_primary)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (id)
        DO UPDATE SET
          product_id = EXCLUDED.product_id,
          image = EXCLUDED.image,
          is_primary = EXCLUDED.is_primary
        `,
        [row.id, row.product_id, row.image, row.is_primary],
      );
    }, Promise.resolve());

    await targetClient.query('COMMIT');
    console.log(`Product images upserted: ${productImages.rows.length}`);
    console.log(`Transfer complete: ${SOURCE_DB_NAME} -> ${TARGET_DB_NAME}`);
  } catch (error) {
    await targetClient.query('ROLLBACK');
    console.error('Product image transfer failed. Rolled back.', error);
    process.exitCode = 1;
  } finally {
    await sourceClient.end();
    await targetClient.end();
  }
}

main();
