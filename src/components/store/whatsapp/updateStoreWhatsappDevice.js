const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const whatsappProxy = require('@/service/whatsappProxy');
const { assertStoreOwnsDevice } = require('./storeWhatsappDevice');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
    whatsapp_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    name: Schema.name().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, whatsapp_id } = req.params;
  const { name } = req.body;

  req.user.permissionCheck(store_id);
  await assertStoreOwnsDevice(db, store_id, whatsapp_id);

  const device = await whatsappProxy.updateDevice(whatsapp_id, name);
  res.status(200).json(device);
};
