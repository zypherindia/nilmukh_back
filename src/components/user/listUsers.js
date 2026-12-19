const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

// list users
exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().optional(),
    type: Joi.string().valid('manager', 'scanner').optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id, type } = req.customQuery;
  const db = await Database.getConnection();

  req.user.permissionCheck(store_id, 'user.read');

  try {
    let users;

    const pm = Database.parameter();
    pm.i(req.user.id);

    let sql = `
      SELECT DISTINCT u.id, u.name, u.phone_number, u.email, u.type, u.created_at, u.updated_at
      FROM users u
      WHERE u.id != $1 AND u.is_root_user = false
    `;

    if (store_id) {
      sql += ` AND ${pm.i(store_id)}::uuid = ANY(u.store_id)`;
    }
    if (type) {
      sql += ` AND u.type = ${pm.i(type)}`;
    }

    users = await db.queryAll(sql, pm.values);

    res.status(200).json(users);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
