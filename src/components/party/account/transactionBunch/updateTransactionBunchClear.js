const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { checkParty } = require('@/utils/partyPermission');
const { loadActiveParty } = require('@/utils/partyActive');

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
    bunch_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    is_clear: Joi.boolean().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { party_id, bunch_id } = req.params;
  const { is_clear } = req.body;
  const db = await Database.getConnection();

  try {
    const party = await loadActiveParty(db, party_id);
    checkParty(req, party.store_id, party.type, 'bunch.update');

    const updated = await db.queryOne(`
      UPDATE transaction_bunches
      SET is_clear = $1, updated_at = NOW()
      WHERE id = $2 AND party_id = $3
      RETURNING *
    `, [is_clear, bunch_id, party_id]);

    if (!updated) throw new ServerError('NOT_FOUND', 'Transaction bunch not found');
    res.status(200).json(updated);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
