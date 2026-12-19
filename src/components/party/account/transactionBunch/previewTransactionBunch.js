const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { checkParty } = require('@/utils/partyPermission');
const { loadActiveParty } = require('@/utils/partyActive');
const { computeBunchSummary } = require('../partyLedgerBunch.service');

exports.validationSchema = {
  params: Joi.object({ party_id: Schema.uuid().required() }),
  query: Joi.object({
    date_to: Joi.date().iso().required(),
    store_id: Schema.uuid().optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { party_id } = req.params;
  const { date_to, store_id } = req.customQuery;
  const db = await Database.getConnection();

  try {
    const party = await loadActiveParty(db, party_id);
    checkParty(req, party.store_id, party.type, 'bunch.create');

    const summary = await computeBunchSummary(db, {
      partyId: party_id,
      storeId: store_id || party.store_id,
      dateTo: date_to,
    });

    res.status(200).json(summary);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
