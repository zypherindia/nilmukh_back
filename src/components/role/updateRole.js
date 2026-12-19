const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({ role_id: Schema.uuid().required() }),
  body: Joi.object({
    name: Joi.string().trim().min(1).max(100).required(),
    description: Joi.string().max(500).allow('').default(''),
  }),
};

exports.controller = async (req, res, next) => {
  const { role_id } = req.params;
  const { name, description } = req.body;
  const db = await Database.getConnection();
  try {
    const duplicate = await db.queryOne(
      'SELECT id FROM role WHERE LOWER(name) = LOWER($1) AND id <> $2',
      [name.trim(), role_id],
    );
    if (duplicate) throw new ServerError('INVALID_DATA', 'Role name already exists');

    const role = await db.queryOne(`
      UPDATE role SET name = $1, description = $2, updated_at = CURRENT_TIMESTAMP
      WHERE id = $3
      RETURNING id, name, description, created_at, updated_at
    `, [name.trim().toLowerCase(), description || '', role_id]);
    if (!role) throw new ServerError('NOT_FOUND', 'Role not found');

    const perms = await db.queryAll(`
      SELECT p.name FROM role_permissions rp
      INNER JOIN permissions p ON p.id = rp.permission_id
      WHERE rp.role_id = $1 ORDER BY p.name
    `, [role_id]);

    res.status(200).json({ ...role, permissions: perms.map((r) => r.name) });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
