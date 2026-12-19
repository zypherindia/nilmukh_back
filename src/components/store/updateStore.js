const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const AWS = require('@/service/aws');
const { assertStorePrimaryAccount } = require('./storePrimaryAccount');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    name: Schema.name().required(),
    address: Schema.address().required(),
    phone_number: Schema.phoneNumber().required(),
    logo: Joi.string().allow(null, '').optional(),
    prefix: Joi.string().max(1).required(),
    primary_account_id: Schema.uuid().allow(null).optional(),
    is_ecommarce: Joi.boolean().optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id } = req.params;
  const { name, address, phone_number, logo, prefix, primary_account_id, is_ecommarce } = req.body;

  const existingStore = await db.queryOne('SELECT * FROM stores WHERE id = $1', [store_id]);
  if (!existingStore) throw new ServerError('NOT_FOUND', 'Store not found');

  const newLogo = logo
    ? AWS.generateS3Url(AWS.resolveS3Key(logo))
    : existingStore.logo;

  try {
    await db.query('BEGIN');

    const nextPrimaryAccountId = primary_account_id === undefined
      ? existingStore.primary_account_id
      : await assertStorePrimaryAccount(db, store_id, primary_account_id || null);

    const nextIsEcommerce = is_ecommarce === undefined
      ? existingStore.is_ecommarce
      : is_ecommarce;

    const store = await db.queryOne(`
      UPDATE stores SET
        name = $1, address = $2, phone_number = $3,
        logo = $4, prefix = $5, primary_account_id = $6,
        is_ecommarce = $7, updated_at = NOW()
      WHERE id = $8
      RETURNING *
    `, [name, address, phone_number, newLogo, prefix, nextPrimaryAccountId, nextIsEcommerce, store_id]);

    await db.query(`
      UPDATE parties SET name = $1, phone_number = $2, address = $3
      WHERE associated_store_id = $4 AND type = 'store'
    `, [name, phone_number, address, store_id]);

    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }

  if (existingStore.logo && existingStore.logo !== newLogo) {
    const oldKey = AWS.resolveS3Key(existingStore.logo);
    if (oldKey?.includes('/')) await AWS.deleteFromS3(oldKey);
  }

  res.status(204).end();
};
