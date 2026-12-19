const ServerError = require('@/utils/serverError');

const excludeDeletedParty = (partyIdColumn) => `
  AND NOT EXISTS (
    SELECT 1 FROM parties _dp
    WHERE _dp.id = ${partyIdColumn} AND _dp.is_deleted = true
  )`;

const loadActiveParty = async (db, partyId, fields = 'store_id, type') => {
  const party = await db.queryOne(
    `SELECT ${fields}, is_deleted FROM parties WHERE id = $1`,
    [partyId],
  );
  if (!party || party.is_deleted) throw new ServerError('NOT_FOUND', 'Party not found');
  return party;
};

module.exports = { excludeDeletedParty, loadActiveParty };
