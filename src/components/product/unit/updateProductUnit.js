const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  params: Joi.object({
    unit_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    name: Joi.string().min(1).max(255).required(),
    qty: Joi.number().positive().required(),
    description: Joi.string().max(500).allow('').optional(),
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { unit_id } = req.params;
  const { name, qty, description, store_id } = req.body;
  const db = await Database.getConnection();

  try {
    req.user.permissionCheck(store_id, 'product_unit.update');

    await db.namedQueryOne(`
      UPDATE product_units
      SET
        name = $name,
        qty = $qty,
        description = $description,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $unit_id AND store_id = $store_id
    `, {
      unit_id,
      store_id,
      name: name.trim(),
      qty,
      description: description ?? '',
    });

    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
