const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const whatsappProxy = require('@/service/whatsappProxy');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    whatsapp_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  try {
    if (!whatsappProxy.isEnabled()) {
      throw new ServerError('ERROR', 'WhatsApp service is disabled (set WHATSAPP_BACKEND_URL)');
    }
    await whatsappProxy.activateDevice(req.params.whatsapp_id);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
};
