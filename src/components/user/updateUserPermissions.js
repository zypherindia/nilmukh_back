const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({ user_id: Schema.uuid().required() }),
  body: Joi.object({
    store_id: Schema.uuid().required(),
    role_id: Schema.uuid().allow(null),
  }),
};

async function rolePermissionNames(db, role_id) {
  const rows = await db.queryAll(`
    SELECT p.name
    FROM role_permissions rp
    INNER JOIN permissions p ON p.id = rp.permission_id
    WHERE rp.role_id = $1
    ORDER BY p.name
  `, [role_id]);
  return rows.map((r) => r.name);
}

exports.controller = async (req, res, next) => {
  const { user_id } = req.params;
  const { store_id, role_id } = req.body;
  const db = await Database.getConnection();

  try {
    if (!role_id) {
      await db.query(
        'DELETE FROM user_store_wise_role_permission WHERE user_id = $1 AND store_id = $2',
        [user_id, store_id],
      );
      return res.status(204).end();
    }

    const role = await db.queryOne('SELECT id FROM role WHERE id = $1', [role_id]);
    if (!role) throw new ServerError('NOT_FOUND', 'Role not found');

    const permissions = await rolePermissionNames(db, role_id);

    await db.queryOne(`
      INSERT INTO user_store_wise_role_permission (user_id, store_id, role_id, permissions)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (user_id, store_id) DO UPDATE
      SET role_id = EXCLUDED.role_id,
          permissions = EXCLUDED.permissions,
          updated_at = CURRENT_TIMESTAMP
    `, [user_id, store_id, role_id, permissions]);

    await db.queryOne(`
      UPDATE users
      SET store_id = array_append(COALESCE(store_id, '{}'::uuid[]), $2::uuid)
      WHERE id = $1 AND NOT ($2::uuid = ANY(COALESCE(store_id, '{}'::uuid[])))
    `, [user_id, store_id]);

    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
