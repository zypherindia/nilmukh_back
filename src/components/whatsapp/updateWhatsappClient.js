const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const whatsappProxy = require('@/service/whatsappProxy');

exports.validationSchema = {
  params: Joi.object({
    whatsapp_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    name: Schema.name().required(),
  }),
};

exports.controller = async (req, res, next) => {
  try {
    const { whatsapp_id } = req.params;
    const { name } = req.body;

    await whatsappProxy.updateDevice(whatsapp_id, name);

    res.status(204).send();
  } catch (error) {
    next(error);
  }
};
