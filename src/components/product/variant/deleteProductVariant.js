const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    variant_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { variant_id } = req.params;
  const { store_id } = req.customQuery;
  const db = await Database.getConnection();

  try {
    req.user.permissionCheck(store_id, 'product_variant.delete');

    const existing = await db.queryOne(
      'SELECT id FROM product_variants WHERE id = $1 AND store_id = $2',
      [variant_id, store_id],
    );
    if (!existing) throw new ServerError('NOT_FOUND', 'Variant not found');

    await db.query('DELETE FROM product_variants WHERE id = $1', [variant_id]);
    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};

