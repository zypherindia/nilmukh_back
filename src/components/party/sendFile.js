const fs = require('fs');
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
    file_name: Joi.string().max(100).required(),
    message: Joi.string().max(5000).allow('', null).optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { party_id } = req.params;
  const { message } = req.body;
  const { file } = req;

  if (!whatsappProxy.isEnabled()) throw new ServerError('NOT_FOUND', 'Whatsapp service is not enabled');

  const db = await Database.getConnection();

  try {

    if (!file) throw new ServerError('INVALID_REQUEST', 'File is required');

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

    const buffer = fs.readFileSync(file.path);
    const mimeType = file.mimetype || 'application/octet-stream';
    const ext = file.filename.split('.').pop();
    const filename = `${req.body.file_name}.${ext}`;

    const chatId = whatsappProxy.toWaChatId(party.phone_number);
    if (!chatId) throw new ServerError('INVALID_DATA', 'Invalid party phone number');

    await whatsappProxy.sendMedia(party.whatsapp_id, chatId, {
      mime_type: mimeType,
      data_base64: buffer.toString('base64'),
      filename,
      caption: message,
    });

    res.status(204).end();

  } finally {
    db.release();
  }
};
