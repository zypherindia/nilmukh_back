const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    unit_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { unit_id } = req.params;
  const { store_id } = req.customQuery;
  const db = await Database.getConnection();

  try {
    req.user.permissionCheck(store_id, 'product_unit.delete');

    await db.queryOne(
      'DELETE FROM product_units WHERE id = $1 AND store_id = $2 RETURNING id',
      [unit_id, store_id]
    );

    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
