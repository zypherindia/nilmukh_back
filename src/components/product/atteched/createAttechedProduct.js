const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

// Attach product price to party

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    product_id: Schema.uuid().required(),
    price: Joi.number().min(0).required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { party_id } = req.params;
  const { product_id, price } = req.body;

  req.user.generalPermissionCheck('product.update');

  const party = await db.queryOne('SELECT id, store_id FROM parties WHERE id = $1', [party_id]);
  if (!party) throw new ServerError('NOT_FOUND', 'Party not found');

  const product = await db.queryOne(`
    SELECT p.id
    FROM products p
    INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $2 AND psd.is_active = true
    WHERE p.id = $1
  `, [product_id, party.store_id]);
  if (!product) throw new ServerError('NOT_FOUND', 'Product not found');

  const attachedProduct = await db.namedQueryOne(`
    INSERT INTO product_party_price (product_id, party_id, price)
    VALUES ($product_id, $party_id, $price)
    ON CONFLICT (product_id, party_id) DO UPDATE
    SET
      price = EXCLUDED.price,
      updated_at = NOW()
    RETURNING *;
  `, { product_id, party_id, price });

  res.status(200).json(attachedProduct);
};
