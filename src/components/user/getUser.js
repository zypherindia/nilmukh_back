const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({ user_id: Schema.uuid().required() }),
  query: Joi.object({ store_id: Schema.uuid().optional() }),
};

exports.controller = async (req, res, next) => {
  const { user_id } = req.params;
  const { store_id } = req.query;
  const db = await Database.getConnection();

  req.user.permissionCheck(store_id, 'user.read');

  try {
    const [user, permissions] = await Promise.all([
      db.queryOne(
        'SELECT id, name, phone_number, email, type, COALESCE(whatsapp_notify, true) AS whatsapp_notify FROM users WHERE id = $1',
        [user_id],
      ),
      db.queryAll(`
        SELECT
          uwr.store_id,
          uwr.role_id,
          r.name AS role_name,
          COALESCE(
            (SELECT array_agg(x ORDER BY x) FROM unnest(uwr.permissions) AS x),
            '{}'
          ) AS permissions
        FROM user_store_wise_role_permission uwr
        INNER JOIN role r ON r.id = uwr.role_id
        WHERE uwr.user_id = $1
        ORDER BY uwr.created_at ASC
      `, [user_id]),
    ]);

    if (!user) throw new ServerError('NOT_FOUND', 'User not found');
    res.status(200).json({ ...user, permissions });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
