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
    req.user.permissionCheck(store_id, 'product.read');

    const units = await db.queryAll(`
      SELECT *
      FROM product_units
      WHERE store_id = $1
      ORDER BY name ASC
    `, [store_id]);

    res.status(200).json(units);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
