const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { checkParty } = require('@/utils/partyPermission');
const { loadActiveParty } = require('@/utils/partyActive');
const { computeBunchSummary, markTransactionsInBunch } = require('../partyLedgerBunch.service');

exports.validationSchema = {
  params: Joi.object({ party_id: Schema.uuid().required() }),
  body: Joi.object({
    date_to: Joi.date().iso().required(),
    store_id: Schema.uuid().optional(),
    remark: Joi.string().max(500).allow('', null).optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { party_id } = req.params;
  const { date_to, store_id, remark } = req.body;
  const db = await Database.getConnection();

  try {
    const party = await loadActiveParty(db, party_id);
    checkParty(req, party.store_id, party.type, 'bunch.create');

    const resolvedStoreId = store_id || party.store_id;
    const summary = await computeBunchSummary(db, {
      partyId: party_id,
      storeId: resolvedStoreId,
      dateTo: date_to,
    });

    if (!summary.date_from || summary.transaction_count === 0) {
      throw new ServerError('INVALID_DATA', 'No transactions found up to selected date');
    }

    await db.query('BEGIN');
    try {
      const bunch = await db.queryOne(`
        INSERT INTO transaction_bunches (
          store_id, party_id, date_from, date_to,
          opening_balance, closing_balance, total_credit, total_debit,
          remark, created_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        RETURNING *
      `, [
        resolvedStoreId,
        party_id,
        summary.date_from,
        summary.date_to,
        summary.opening_balance,
        summary.closing_balance,
        summary.total_credit,
        summary.total_debit,
        remark || null,
        req.user.id,
      ]);

      await markTransactionsInBunch(db, {
        bunchId: bunch.id,
        partyId: party_id,
        storeId: resolvedStoreId,
        dateFrom: summary.date_from,
        dateTo: summary.date_to,
      });

      await db.query('COMMIT');
      res.status(201).json(bunch);
    } catch (err) {
      await db.query('ROLLBACK');
      throw err;
    }
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
