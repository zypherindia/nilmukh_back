const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { updatePartyPendingAmount } = require('@/components/party/creditCheck');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
    id: Schema.uuid().required(),
  }),
  body: Joi.object({
    receiver_account_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id, id } = req.params;
  const { receiver_account_id } = req.body;

  req.user.permissionCheck(store_id, 'transaction.create');

  const db = await Database.getConnection();

  try {
    await db.query('BEGIN');

    const angadiya = await db.queryOne(
      `SELECT * FROM angadiyas WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!angadiya) throw new ServerError('NOT_FOUND', 'Angadiya not found');
    if (angadiya.status !== 'pending') {
      throw new ServerError('INVALID_ACTION', 'Only pending angadiyas can be approved');
    }
    if (angadiya.sender_store_id !== angadiya.receiver_store_id) {
      throw new ServerError('INVALID_ACTION', 'Cross-store angadiya must use chain settlement');
    }
    if (angadiya.sender_store_id !== store_id) {
      throw new ServerError('NOT_FOUND', 'Angadiya not found for this store');
    }

    const account = await db.queryOne(
      'SELECT id, store_id FROM accounts WHERE id = $1 AND store_id = $2',
      [receiver_account_id, store_id],
    );
    if (!account) throw new ServerError('NOT_FOUND', 'Cash account not found');
    req.user.permissionCheck(account.store_id, 'store.account');

    const amount = Number(angadiya.amount);
    const description = angadiya.remark || angadiya.title || 'Angadiya (same store)';
    const meta = JSON.stringify({ angadiya_id: angadiya.id, source: 'angadiya_same_store' });

    const transaction = await db.queryOne(`
      INSERT INTO account_transactions (
        account_id, type, date, category, amount, description,
        associated_party_id, created_by, meta
      )
      VALUES ($1, 'credit', NOW(), 'party_payment', $2, $3, $4, $5, $6::jsonb)
      RETURNING *
    `, [account.id, amount, description, angadiya.payer_party_id, req.user.id, meta]);

    await db.query(
      'UPDATE accounts SET balance = balance + $1 WHERE id = $2',
      [amount, account.id],
    );
    await db.query(
      'UPDATE parties SET balance = balance + $1 WHERE id = $2',
      [amount, angadiya.payer_party_id],
    );

    await db.query(
      `UPDATE angadiyas SET status = 'completed', updated_by = $1, updated_at = NOW() WHERE id = $2`,
      [req.user.id, id],
    );

    await db.query('COMMIT');

    updatePartyPendingAmount(angadiya.payer_party_id).catch(() => {});

    res.status(200).json({ angadiya_id: id, status: 'completed', transaction });
  } catch (error) {
    await db.query('ROLLBACK');
    next(error);
  } finally {
    db.release();
  }
};
