const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const AWS = require('@/service/aws');

exports.validationSchema = {
  body: Joi.object({
    name: Schema.name().required(),
    address: Schema.address().required(),
    phone_number: Schema.phoneNumber().required(),
    logo: Joi.string().allow(null, '').optional(),
    prefix: Joi.string().max(1).required(),
    primary_account_id: Schema.uuid().allow(null).optional(),
    is_ecommarce: Joi.boolean().optional().default(false),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { name, address, phone_number, logo, prefix, primary_account_id = null, is_ecommarce = false } = req.body;

  const newLogo = logo ? AWS.generateS3Url(AWS.resolveS3Key(logo)) : null;

  try {
    await db.query('BEGIN');

    const store = await db.queryOne(`
      INSERT INTO stores (name, address, phone_number, logo, prefix, primary_account_id, is_ecommarce)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING *
    `, [name, address, phone_number, newLogo, prefix, primary_account_id || null, is_ecommarce]);

    await db.query(`
      INSERT INTO parties
        (store_id, name, phone_number, address, type, associated_store_id, priority_type)
      SELECT id, $2, $3, $4, 'store', $1, 'a'
      FROM stores WHERE id != $1
    `, [store.id, name, phone_number, address]);

    await db.query(`
      INSERT INTO parties (store_id, type, name, phone_number, address, associated_store_id, priority_type)
      SELECT $1, 'store', name, phone_number, address, id, 'a'
      FROM stores WHERE id != $1
    `, [store.id]);

    await db.query('COMMIT');
    res.status(200).json(store);
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
};
