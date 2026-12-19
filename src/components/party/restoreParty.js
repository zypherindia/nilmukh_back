const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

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
  if (party.type === 'store') throw new ServerError('FORBIDDEN', 'Store party cannot be restored');
  if (!party.is_deleted) throw new ServerError('INVALID_DATA', 'Party is not deleted');

  await db.query(
    'UPDATE parties SET is_deleted = false, updated_at = NOW(), updated_by = $2 WHERE id = $1',
    [party_id, req.user.id],
  );

  res.status(204).end();
};
