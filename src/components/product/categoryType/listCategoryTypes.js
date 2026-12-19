const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.customQuery;
  const db = await Database.getConnection();

  try {
    try {
      req.user.permissionCheck(store_id, 'category_type.read');
    } catch {
      req.user.permissionCheck(store_id, 'category.read');
    }

    const rows = await db.queryAll(
      `
      SELECT *
      FROM category_types
      WHERE store_id = $1
      ORDER BY name ASC
      `,
      [store_id],
    );

    res.status(200).json(rows);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
