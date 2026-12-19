const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { checkParty } = require('@/utils/partyPermission');

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { party_id } = req.params;
  const party = await db.queryOne(
    'SELECT id, type, store_id, is_deleted FROM parties WHERE id = $1',
    [party_id],
  );
  if (!party) throw new ServerError('NOT_FOUND', 'Party not found');
  if (party.type === 'store') throw new ServerError('FORBIDDEN', 'Store party cannot be deleted');
  if (party.is_deleted) throw new ServerError('ALREADY_DELETED', 'Party is already deleted');

  checkParty(req, party.store_id, party.type, 'delete');

  await db.query(
    'UPDATE parties SET is_deleted = true, updated_at = NOW(), updated_by = $2 WHERE id = $1',
    [party_id, req.user.id],
  );
  res.status(204).end();
};
