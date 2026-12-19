const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const whatsappProxy = require('@/service/whatsappProxy');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    whatsapp_id: Schema.uuid().allow(null).optional(),
    activity_whatsapp_notify: Joi.boolean().optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id } = req.params;
  const { whatsapp_id, activity_whatsapp_notify } = req.body;

  req.user.permissionCheck(store_id);

  if (whatsapp_id && !(await whatsappProxy.isValidWhatsappId(whatsapp_id))) {
    throw new ServerError('INVALID_DATA', 'Invalid WhatsApp device');
  }

  const sets = ['updated_at = NOW()'];
  const params = [store_id];
  let n = 2;

  if (whatsapp_id !== undefined) {
    sets.push(`whatsapp_id = $${n}`);
    params.push(whatsapp_id);
    n += 1;
  }
  if (activity_whatsapp_notify !== undefined) {
    sets.push(`activity_whatsapp_notify = $${n}`);
    params.push(activity_whatsapp_notify);
  }

  const store = await db.queryOne(
    `
      UPDATE stores
      SET ${sets.join(', ')}
      WHERE id = $1
      RETURNING id, name, phone_number, whatsapp_id, activity_whatsapp_notify
    `,
    params,
  );

  if (!store) throw new ServerError('NOT_FOUND', 'Store not found');

  let whatsapp = null;
  if (store.whatsapp_id) {
    try {
      whatsapp = await whatsappProxy.getDevice(store.whatsapp_id);
    } catch {
      whatsapp = null;
    }
  }

  res.status(200).json({
    ...store,
    whatsapp,
  });
};
