const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

const ServerError = require('@/utils/serverError');
const whatsappProxy = require('@/service/whatsappProxy');

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    message: Joi.string().max(5000).allow('', null).optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { party_id } = req.params;
  const { message } = req.body;

  if (!whatsappProxy.isEnabled()) throw new ServerError('NOT_FOUND', 'Whatsapp service is not enabled');

  const db = await Database.getConnection();

  try {

    const party = await db.queryOne(`
      SELECT
        p.id,
        p.phone_number,
        p.store_id,
        s.whatsapp_id
      FROM parties p
      JOIN stores s ON s.id = p.store_id
      WHERE p.id = $1
      `, [party_id]);

    if (!party) throw new ServerError('NOT_FOUND', 'Party not found');
    if (!party.whatsapp_id) throw new ServerError('NOT_FOUND', 'Whatsapp client not found');

    const chatId = whatsappProxy.toWaChatId(party.phone_number);
    if (!chatId) throw new ServerError('INVALID_DATA', 'Invalid party phone number');

    await whatsappProxy.sendText(party.whatsapp_id, chatId, message);

    res.status(204).end();

  } finally {
    db.release();
  }
};
