const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { checkParty } = require('@/utils/partyPermission');

const courierPartySchema = Joi.object({
  name: Joi.string().allow('').required(),
  address: Joi.string().allow('').required(),
  phone_number: Joi.string().allow('').required(),
  remarks: Joi.string().allow('').required(),
});

const courierFromSchema = Joi.object({
  name: Joi.string().allow('').required(),
  phone_number: Joi.string().allow('').required(),
  city: Joi.string().allow('').required(),
});

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    courier: Joi.object({
      party: courierPartySchema.required(),
      from: courierFromSchema.required(),
      transport_name: Joi.string().allow('').required(),
      pickup_person: Joi.string().allow('').required(),
    }).required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { party_id } = req.params;
  const { courier } = req.body;
  const db = await Database.getConnection();

  try {
    const party = await db.queryOne(
      'SELECT id, store_id, type, is_deleted FROM parties WHERE id = $1',
      [party_id],
    );
    if (!party) throw new ServerError('NOT_FOUND', 'Party not found.');
    if (party.is_deleted) throw new ServerError('FORBIDDEN', 'Deleted party cannot be updated.');

    checkParty(req, party.store_id, party.type, 'update');

    const updated = await db.queryOne(
      `
        UPDATE parties
        SET
          courier = $2::jsonb,
          transport = NULLIF(TRIM($3), ''),
          updated_by = $4,
          updated_at = NOW()
        WHERE id = $1
        RETURNING id, courier, transport
      `,
      [
        party_id,
        JSON.stringify(courier),
        courier.transport_name || '',
        req.user.id,
      ],
    );

    res.status(200).json(updated);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
