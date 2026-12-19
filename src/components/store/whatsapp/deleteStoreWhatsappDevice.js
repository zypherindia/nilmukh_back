const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const whatsappProxy = require('@/service/whatsappProxy');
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

  await whatsappProxy.deleteDevice(whatsapp_id);
  await db.query(
    'UPDATE stores SET whatsapp_id = NULL, updated_at = NOW() WHERE id = $1 AND whatsapp_id = $2',
    [store_id, whatsapp_id],
  );

  res.status(204).end();
};
