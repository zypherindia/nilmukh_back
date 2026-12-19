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
    // Keep read permission aligned with product read like units
    req.user.permissionCheck(store_id, 'product.read');

    const variants = await db.queryAll(
      `
      SELECT *
      FROM product_variants
      WHERE store_id = $1
      ORDER BY name ASC
      `,
      [store_id],
    );

    res.status(200).json(variants);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};

