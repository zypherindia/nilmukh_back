const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    category_type_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { category_type_id } = req.params;
  const { store_id } = req.customQuery;
  const db = await Database.getConnection();

  try {
    req.user.permissionCheck(store_id, 'category_type.delete');

    const existing = await db.queryOne(
      'SELECT id FROM category_types WHERE id = $1 AND store_id = $2',
      [category_type_id, store_id],
    );
    if (!existing) throw new ServerError('NOT_FOUND', 'Category type not found');

    const inUse = await db.queryOne(
      'SELECT id FROM product_categories WHERE category_type_id = $1 LIMIT 1',
      [category_type_id],
    );
    if (inUse) {
      throw new ServerError('INVALID_DATA', 'Category type is used by categories');
    }

    await db.query('DELETE FROM category_types WHERE id = $1', [category_type_id]);
    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
