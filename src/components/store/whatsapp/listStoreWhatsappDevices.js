const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { listDevicesForStore } = require('./storeWhatsappDevice');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id } = req.params;
  req.user.permissionCheck(store_id);

  const devices = await listDevicesForStore(db, store_id);
  res.status(200).json(devices);
};
