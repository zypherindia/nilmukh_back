const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const whatsappProxy = require('@/service/whatsappProxy');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    name: Schema.name().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id } = req.params;
  const { name } = req.body;

  req.user.permissionCheck(store_id);

  if (!whatsappProxy.isEnabled()) {
    throw new ServerError('ERROR', 'WhatsApp service is disabled');
  }

  const device = await whatsappProxy.createDevice(name, store_id);

  await db.query(
    'UPDATE stores SET whatsapp_id = $1, updated_at = NOW() WHERE id = $2',
    [device.id, store_id],
  );

  res.status(200).json(device);
};
