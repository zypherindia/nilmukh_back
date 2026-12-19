/**
 * Soft-logout all ecommerce website customers for a store (or every store).
 * Marks customer party sessions deleted in DB so the next API call fails auth.
 *
 * Usage (from celestia_back):
 *   node db/scripts/logoutStoreEcommerceCustomers.js --store-id=<uuid>
 *   node db/scripts/logoutStoreEcommerceCustomers.js --store-id=<uuid> --apply
 *   node db/scripts/logoutStoreEcommerceCustomers.js --all-stores --apply
 *
 * Options:
 *   --store-id=<uuid>  Target one store (required unless --all-stores)
 *   --all-stores       Invalidate customer sessions for every store
 *   --apply            Run updates (default is dry-run / preview only)
 *   --confirm-prod     Required when NODE_ENV=production
 */
const path = require('path');
const { Pool } = require('pg');

require('dotenv').config({
  path: path.join(__dirname, '../../.env'),
  override: true,
});

const APPLY = process.argv.includes('--apply');
const ALL_STORES = process.argv.includes('--all-stores');
const CONFIRM_PROD = process.argv.includes('--confirm-prod');

const storeIdArg = process.argv.find((arg) => arg.startsWith('--store-id='));
const STORE_ID = storeIdArg ? storeIdArg.slice('--store-id='.length).trim() : null;

const isProd = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl: isProd ? { rejectUnauthorized: false } : false,
});

const INVALIDATE_SQL = `
  UPDATE sessions s
  SET is_deleted = TRUE, deleted_at = NOW()
  FROM parties p
  WHERE s.party_id = p.id
    AND p.store_id = $1
    AND p.type = 'customer'
    AND p.is_deleted = FALSE
    AND s.is_deleted = FALSE
    AND s.expires_at > NOW()
`;

async function countActiveCustomerSessions(client, storeId) {
  const { rows } = await client.query(
    `
      SELECT COUNT(*)::int AS count
      FROM sessions s
      INNER JOIN parties p ON p.id = s.party_id
      WHERE p.store_id = $1
        AND p.type = 'customer'
        AND p.is_deleted = FALSE
        AND s.is_deleted = FALSE
        AND s.expires_at > NOW()
    `,
    [storeId],
  );
  return rows[0]?.count ?? 0;
}

async function listStores(client) {
  const { rows } = await client.query(`
    SELECT id, name
    FROM stores
    ORDER BY name ASC
  `);
  return rows;
}

async function invalidateStore(client, storeId) {
  const before = await countActiveCustomerSessions(client, storeId);
  if (!APPLY) {
    return { storeId, before, after: before, updated: 0 };
  }

  const result = await client.query(INVALIDATE_SQL, [storeId]);
  const after = await countActiveCustomerSessions(client, storeId);
  return {
    storeId,
    before,
    after,
    updated: result.rowCount ?? 0,
  };
}

async function main() {
  if (!ALL_STORES && !STORE_ID) {
    console.error('Provide --store-id=<uuid> or --all-stores');
    process.exit(1);
  }

  if (isProd && APPLY && !CONFIRM_PROD) {
    console.error('Production run requires --confirm-prod with --apply');
    process.exit(1);
  }

  const client = await pool.connect();

  try {
    const stores = ALL_STORES
      ? await listStores(client)
      : [{ id: STORE_ID, name: '(single store)' }];

    if (!stores.length) {
      console.log('No stores found.');
      return;
    }

    console.log(APPLY ? 'Applying customer session logout…' : 'Dry-run (pass --apply to execute)…');
    console.log('');

    const summary = [];
    for (const store of stores) {
      const row = await invalidateStore(client, store.id);
      summary.push({ ...row, name: store.name });
      console.log(
        `[${store.name}] active customer sessions: ${row.before}` +
          (APPLY ? ` → ${row.after} (invalidated ${row.updated})` : ' (would invalidate)'),
      );
    }

    console.log('');
    const totalBefore = summary.reduce((n, r) => n + r.before, 0);
    const totalUpdated = summary.reduce((n, r) => n + (APPLY ? r.updated : r.before), 0);
    console.log(
      APPLY
        ? `Done. Invalidated ${totalUpdated} session row(s) across ${summary.length} store(s).`
        : `Preview: ${totalBefore} active customer session(s) would be invalidated.`,
    );
    if (APPLY) {
      console.log(
        'Note: Running API with Socket.io emits ecommerce-force-logout for live clients; this script only updates the database.',
      );
    }
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
