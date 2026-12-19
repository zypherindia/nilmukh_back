const ServerError = require('@/utils/serverError');

async function assertStorePrimaryAccount(db, storeId, primaryAccountId) {
  if (!primaryAccountId) return null;

  const account = await db.queryOne(
    'SELECT id FROM accounts WHERE id = $1 AND store_id = $2',
    [primaryAccountId, storeId],
  );
  if (!account) {
    throw new ServerError('INVALID_DATA', 'Primary account must belong to this store');
  }
  return primaryAccountId;
}

module.exports = {
  assertStorePrimaryAccount,
};
