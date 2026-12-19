const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const whatsappProxy = require('@/service/whatsappProxy');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id } = req.params;

  req.user.permissionCheck(store_id);

  const store = await db.queryOne(`
    SELECT
      s.*,
      pa.name AS primary_account_name,
      pa.type AS primary_account_type,
      pa.account_number AS primary_account_number
    FROM stores s
    LEFT JOIN accounts pa ON pa.id = s.primary_account_id
    WHERE s.id = $1
  `, [store_id]);

  if (store?.whatsapp_id) {
    try {
      store.whatsapp = await whatsappProxy.getDevice(store.whatsapp_id);
    } catch {
      store.whatsapp = null;
    }
  } else {
    store.whatsapp = null;
  }

  res.status(200).json(store);

};
