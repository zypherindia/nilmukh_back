const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  params: Joi.object({
    variant_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    name: Joi.string().min(1).max(255).required(),
    description: Joi.string().max(500).allow('').default(''),
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { variant_id } = req.params;
  const { name, description, store_id } = req.body;
  const db = await Database.getConnection();

  try {
    req.user.permissionCheck(store_id, 'product_variant.update');

    await db.namedQueryOne(
      `
      UPDATE product_variants
      SET
        name = $name,
        description = $description,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $variant_id AND store_id = $store_id
      `,
      {
        variant_id,
        store_id,
        name: String(name || '').trim(),
        description: description || '',
      },
    );

    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};

