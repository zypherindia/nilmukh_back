const Database = require('@/service/database');

exports.controller = async (req, res, next) => {
  const db = await Database.getConnection();
  try {
    const roles = await db.queryAll(`
      SELECT r.id, r.name, r.description, r.created_at, r.updated_at,
        COALESCE(array_agg(p.name ORDER BY p.name) FILTER (WHERE p.name IS NOT NULL), '{}') AS permissions
      FROM role r
      LEFT JOIN role_permissions rp ON rp.role_id = r.id
      LEFT JOIN permissions p ON p.id = rp.permission_id
      GROUP BY r.id
      ORDER BY r.name ASC
    `);
    res.status(200).json(roles);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
