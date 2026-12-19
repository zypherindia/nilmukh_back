const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({ role_id: Schema.uuid().required() }),
  body: Joi.object({
    permissions: Schema.user.permissions().default([]),
  }),
};

exports.controller = async (req, res, next) => {
  const { role_id } = req.params;
  const { permissions } = req.body;
  const db = await Database.getConnection();

  try {
    const role = await db.queryOne('SELECT id FROM role WHERE id = $1', [role_id]);
    if (!role) throw new ServerError('NOT_FOUND', 'Role not found');

    const unique = [...new Set(permissions || [])];
    if (unique.includes('purchasePrice.read') && !req.user.is_root_user) {
      throw new ServerError('ERROR', 'You cannot assign purchase price read permission.');
    }

    await db.query('BEGIN');
    try {
      await db.query('DELETE FROM role_permissions WHERE role_id = $1', [role_id]);

      if (unique.length) {
        const permRows = await db.queryAll(
          'SELECT id, name FROM permissions WHERE name = ANY($1)',
          [unique],
        );
        if (permRows.length !== unique.length) {
          throw new ServerError('INVALID_DATA', 'One or more permissions are invalid');
        }
        const values = permRows.map((p, i) => `($1, $${i + 2})`).join(',');
        await db.query(
          `INSERT INTO role_permissions (role_id, permission_id) VALUES ${values}`,
          [role_id, ...permRows.map((p) => p.id)],
        );
      }

      // Sync users who have this role on any store (session trigger updates active sessions)
      await db.query(`
        UPDATE user_store_wise_role_permission uwr
        SET permissions = $2::text[], updated_at = CURRENT_TIMESTAMP
        WHERE uwr.role_id = $1
      `, [role_id, unique]);

      await db.query('COMMIT');
      res.status(200).json({ id: role_id, permissions: unique });
    } catch (err) {
      await db.query('ROLLBACK');
      throw err;
    }
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
