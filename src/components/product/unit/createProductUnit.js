const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  body: Joi.object({
    name: Joi.string().min(1).max(255).required(),
    qty: Joi.number().positive().required(),
    description: Joi.string().max(500).allow('').default(''),
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { name, qty, description, store_id } = req.body;
  const db = await Database.getConnection();

  try {
    req.user.permissionCheck(store_id, 'product_unit.create');

    await db.namedQueryOne(`
      INSERT INTO product_units (name, qty, description, store_id)
      VALUES ($name, $qty, $description, $store_id)
    `, {
      name: name.trim(),
      qty,
      description: description || '',
      store_id,
    });

    res.status(201).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
