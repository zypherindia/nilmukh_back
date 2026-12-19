const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({ role_id: Schema.uuid().required() }),
};

exports.controller = async (req, res, next) => {
  const { role_id } = req.params;
  const db = await Database.getConnection();
  try {
    const role = await db.queryOne(`
      SELECT r.id, r.name, r.description, r.created_at, r.updated_at,
        COALESCE(array_agg(p.name ORDER BY p.name) FILTER (WHERE p.name IS NOT NULL), '{}') AS permissions
      FROM role r
      LEFT JOIN role_permissions rp ON rp.role_id = r.id
      LEFT JOIN permissions p ON p.id = rp.permission_id
      WHERE r.id = $1
      GROUP BY r.id
    `, [role_id]);
    if (!role) throw new ServerError('NOT_FOUND', 'Role not found');
    res.status(200).json(role);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
