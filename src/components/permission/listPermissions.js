const Database = require('@/service/database');

exports.controller = async (req, res, next) => {
  const db = await Database.getConnection();
  try {
    const rows = await db.queryAll(`
      SELECT id, name, description
      FROM permissions
      ORDER BY name ASC
    `);
    res.status(200).json(rows);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
