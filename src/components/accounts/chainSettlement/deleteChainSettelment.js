const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    chain_settlement_id: Schema.uuid().required(),
  }),
};

async function increasePartyBalance(db, partyId, amount) {
  await db.query(`
    UPDATE parties
    SET balance = balance + $1
    WHERE id = $2
  `, [amount, partyId]);
}

async function decreaseAccountBalance(db, accountId, amount) {
  await db.query(`
    UPDATE accounts
    SET balance = balance - $1
    WHERE id = $2
  `, [amount, accountId]);
}

exports.controller = async (req, res, next, db) => {
  const { chain_settlement_id } = req.params;

  const settlement = await db.queryOne(`
    SELECT *
    FROM chain_settlements
    WHERE id = $1
  `, [chain_settlement_id]);

  if (!settlement) throw new ServerError('NOT_FOUND', 'Chain settlement not found');

  const hasAccess = req.user.hasPermission(settlement.payer_store_id, 'store.account')
    || (settlement.receiver_store_id && req.user.hasPermission(settlement.receiver_store_id, 'store.account'))
    || (settlement.payee_store_id && req.user.hasPermission(settlement.payee_store_id, 'store.account'));

  if (!hasAccess) throw new ServerError('FORBIDDEN', 'You do not have permission to delete this chain settlement');

  const legs = await db.queryAll(`
    SELECT party_id, amount, role
    FROM chain_settlement_legs
    WHERE chain_settlement_id = $1
  `, [chain_settlement_id]);

  const accountTransactions = await db.queryAll(`
    SELECT id, account_id, amount, type
    FROM account_transactions
    WHERE meta->>'chain_settlement_id' = $1
    ORDER BY created_at ASC, id ASC
  `, [chain_settlement_id]);

  try {
    await db.query('BEGIN');

    for (const leg of legs) {
      const amount = Number(leg.amount);
      let reverseDelta = 0;
      if (leg.role === 'payer' || leg.role === 'inter_receiver') reverseDelta = -amount;
      if (leg.role === 'payee' || leg.role === 'inter_sender') reverseDelta = amount;
      await increasePartyBalance(db, leg.party_id, reverseDelta);
    }

    for (const row of accountTransactions) {
      const amt = Number(row.amount);
      const delta = row.type === 'debit' ? amt : -amt;
      await db.query(
        'UPDATE accounts SET balance = balance + $1 WHERE id = $2',
        [delta, row.account_id],
      );
      await db.query('DELETE FROM account_transactions WHERE id = $1', [row.id]);
    }

    await db.query('DELETE FROM chain_settlement_legs WHERE chain_settlement_id = $1', [chain_settlement_id]);
    await db.query('DELETE FROM chain_settlements WHERE id = $1', [chain_settlement_id]);

    await db.query('COMMIT');
    res.status(204).end();
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
};
