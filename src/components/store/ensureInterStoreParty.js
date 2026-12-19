const ServerError = require('@/utils/serverError');

const SELECT_PARTY = `
  SELECT id FROM parties
  WHERE store_id = $1 AND associated_store_id = $2 AND type = 'store' AND is_deleted = false
`;

/** Ensure store-type party for storeId → associatedStoreId (no phone — avoids uk_parties_phone_number_store_id). */
async function ensureInterStoreParty(db, { storeId, associatedStoreId, userId = null }) {
  const existing = await db.queryOne(SELECT_PARTY, [storeId, associatedStoreId]);
  if (existing) return existing;

  const inserted = await db.queryOne(`
    INSERT INTO parties (store_id, type, name, address, associated_store_id, priority_type, created_by, updated_by)
    SELECT $1, 'store', s.name, s.address, s.id, 'a', $3, $3
    FROM stores s WHERE s.id = $2
    RETURNING id
  `, [storeId, associatedStoreId, userId]);

  if (inserted) return inserted;

  const again = await db.queryOne(SELECT_PARTY, [storeId, associatedStoreId]);
  if (again) return again;

  throw new ServerError('NOT_FOUND', 'Associated store not found');
}

module.exports = { ensureInterStoreParty };
