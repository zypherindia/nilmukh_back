const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const whatsappProxy = require('@/service/whatsappProxy');
const ServerError = require('@/utils/serverError');
const { assertStoreOwnsDevice } = require('./storeWhatsappDevice');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
    whatsapp_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, whatsapp_id } = req.params;

  req.user.permissionCheck(store_id);
  await assertStoreOwnsDevice(db, store_id, whatsapp_id);

  if (!whatsappProxy.isEnabled()) {
    throw new ServerError('ERROR', 'WhatsApp service is disabled (set WHATSAPP_BACKEND_URL)');
  }

  await db.query(
    'UPDATE stores SET whatsapp_id = $1, updated_at = NOW() WHERE id = $2',
    [whatsapp_id, store_id],
  );

  await whatsappProxy.activateDevice(whatsapp_id);
  res.status(200).json({ message: 'Activation started' });
};
