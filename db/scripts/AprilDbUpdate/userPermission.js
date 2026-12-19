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

    const result = await sourceClient.query(`
      SELECT
        user_id,
        store_id,
        permissions,
        created_at,
        updated_at
      FROM user_permissions
    `);

    await result.rows.reduce(async (prev, row) => {
      await prev;
      await targetClient.query(
        `
        INSERT INTO user_permissions (user_id, store_id, permissions, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (user_id, store_id)
        DO UPDATE SET
          permissions = EXCLUDED.permissions,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at
        `,
        [row.user_id, row.store_id, row.permissions, row.created_at, row.updated_at],
      );
    }, Promise.resolve());

    await targetClient.query('COMMIT');
    console.log(`User permissions upserted: ${result.rows.length}`);
    console.log(`Transfer complete: ${SOURCE_DB_NAME} -> ${TARGET_DB_NAME}`);
  } catch (error) {
    await targetClient.query('ROLLBACK');
    console.error('User permission transfer failed. Rolled back.', error);
    process.exitCode = 1;
  } finally {
    await sourceClient.end();
    await targetClient.end();
  }
}

main();
