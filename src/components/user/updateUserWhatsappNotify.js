const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({ user_id: Schema.uuid().required() }),
  body: Joi.object({ whatsapp_notify: Joi.boolean().required() }),
};

exports.controller = async (req, res, next) => {
  const { user_id } = req.params;
  const { whatsapp_notify } = req.body;
  const db = await Database.getConnection();

  req.user.permissionCheck(user_id, 'user.update');

  try {
    const user = await db.queryOne(
      'UPDATE users SET whatsapp_notify = $1, updated_at = NOW() WHERE id = $2 RETURNING id, whatsapp_notify',
      [whatsapp_notify, user_id],
    );
    if (!user) throw new ServerError('NOT_FOUND', 'User not found');
    res.status(200).json(user);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
