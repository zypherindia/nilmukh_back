const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  body: Joi.object({
    name: Joi.string().min(1).max(255).required(),
    description: Joi.string().max(500).allow('').default(''),
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { name, description, store_id } = req.body;
  const db = await Database.getConnection();

  try {
    req.user.permissionCheck(store_id, 'product_variant.create');

    await db.namedQueryOne(
      `
      INSERT INTO product_variants (name, description, store_id)
      VALUES ($name, $description, $store_id)
      `,
      {
        name: String(name || '').trim(),
        description: description || '',
        store_id,
      },
    );

    res.status(201).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};

