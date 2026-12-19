const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  body: Joi.object({
    from_account_id: Schema.uuid().required(),
    to_account_id: Schema.uuid().required(),
    amount: Joi.number().greater(0).required(),
    date: Joi.date().iso().required(),
    description: Joi.string().max(255).allow('').optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const {
    from_account_id, to_account_id, amount, date, description,
  } = req.body;

  const db = await Database.getConnection();

  try {
    const sourceAccount = await db.queryOne(`
      SELECT id, store_id, name, balance
      FROM accounts
      WHERE id = $1
    `, [from_account_id]);

    if (!sourceAccount) throw new ServerError('NOT_FOUND', 'Source account not found');

    req.user.permissionCheck(sourceAccount.store_id, 'store.account');

    const destinationAccount = await db.queryOne(`
      SELECT id, store_id, name
      FROM accounts
      WHERE id = $1
    `, [to_account_id]);

    if (!destinationAccount) throw new ServerError('NOT_FOUND', 'Destination account not found');
    if (sourceAccount.store_id !== destinationAccount.store_id) {
      throw new ServerError('BAD_REQUEST', 'Both accounts must belong to the same store');
    }

    const transferMeta = JSON.stringify({
      from_account_id: sourceAccount.id,
      from_account_name: sourceAccount.name,
      to_account_id: destinationAccount.id,
      to_account_name: destinationAccount.name,
    });

    try {
      await db.query('BEGIN');

      await db.queryOne(`
        INSERT INTO account_transactions
          (
            account_id, type, date, category, amount, description, created_by, meta
          )
        VALUES (
          $1, 'debit', $2, 'account_transfer', $3, $4, $5, $6::jsonb
        )
        RETURNING *
      `, [
        from_account_id,
        date.toISOString(),
        amount,
        description || `Transfer to ${destinationAccount.name}`,
        req.user.id,
        transferMeta,
      ]);

      await db.queryOne(`
        INSERT INTO account_transactions
          (
            account_id, type, date, category, amount, description, created_by, meta
          )
        VALUES (
          $1, 'credit', $2, 'account_transfer', $3, $4, $5, $6::jsonb
        )
        RETURNING *
      `, [
        to_account_id,
        date.toISOString(),
        amount,
        description || `Transfer from ${sourceAccount.name}`,
        req.user.id,
        transferMeta,
      ]);

      await db.query(`
        UPDATE accounts
        SET balance = balance - $1
        WHERE id = $2
      `, [amount, from_account_id]);

      await db.query(`
        UPDATE accounts
        SET balance = balance + $1
        WHERE id = $2
      `, [amount, to_account_id]);

      await db.query('COMMIT');

      res.status(201).end();
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
