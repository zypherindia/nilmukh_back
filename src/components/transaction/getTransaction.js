const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { enrichProductsOldPrice } = require('@/components/transaction/transactionLinePrice');

// get Transaction

exports.validationSchema = {
  params: Joi.object({
    transaction_id: Schema.uuid().required(),
  }),
};

exports.getTransactionDetail = async (db, transaction_id) => {
  const transaction = await db.queryOne(`
    SELECT
      t.*,

      json_build_object(
        'id', s.id,
        'name', s.name,
        'phone_number', s.phone_number,
        'address', s.address
      ) as store,

      json_build_object(
        'id', p.id,
        'name', p.name,
        'phone_number', p.phone_number,
        'address', p.address,
        'balance', p.balance,
        'transport', p.transport,
        'city_name', ct.name,
        'state_name', st.name
      ) as party,

      CASE WHEN cp.id IS NULL THEN NULL ELSE
        json_build_object('id', cp.id, 'name', cp.name, 'phone_number', cp.phone_number)
      END as commission_party,

      CASE WHEN t.created_by IS NULL THEN NULL ELSE
        json_build_object(
          'id', u.id,
          'name', u.name,
          'phone_number', u.phone_number
        )
      END as created_by,

      CASE WHEN t.updated_by IS NULL THEN NULL ELSE
        json_build_object(
          'id', u2.id,
          'name', u2.name,
          'phone_number', u2.phone_number
        )
      END as updated_by,

      CASE WHEN t.verified_by IS NULL THEN NULL ELSE
        json_build_object(
          'id', u3.id,
          'name', u3.name,
          'phone_number', u3.phone_number
        )
      END as verified_by,

      CASE WHEN t.bill_verified_by IS NULL THEN NULL ELSE
        json_build_object(
          'id', u4.id,
          'name', u4.name,
          'phone_number', u4.phone_number
        )
      END as bill_verified_by_user

    FROM transactions t
    LEFT JOIN stores s ON t.store_id = s.id
    LEFT JOIN parties p ON t.party_id = p.id
    LEFT JOIN cities ct ON ct.id = p.city_id
    LEFT JOIN states st ON st.id = p.state_id
    LEFT JOIN parties cp ON t.commission_party_id = cp.id
    LEFT JOIN users u ON t.created_by = u.id
    LEFT JOIN users u2 ON t.updated_by = u2.id
    LEFT JOIN users u3 ON t.verified_by = u3.id
    LEFT JOIN users u4 ON t.bill_verified_by = u4.id
    WHERE t.id = $1 AND t.is_deleted = FALSE
  `, [transaction_id]);
  if (!transaction) throw new ServerError('NOT_FOUND', 'Transaction not found');

  transaction.products = await db.queryAll(`
    SELECT
      ti.id as transaction_item_id,
      ti.product_id as id,
      p.name,
      p.name as product_name,
      ti.rate,
      ti.old_price,
      ti.line_serial,
      ti.total_quantity,
      ti.box,
      ti.box_quantity,
      ti.barcode_id,
      ti.discount,
      ti.total,
      ti.remark,
      ti.amount_multiplier,
      psd.wholes_saller_price,
      psd.price,
      psd.purchase_price,
      psd.retailer_price,
      psd.resailer_price,
      json_build_object('id', pc.id, 'name', pc.name, 'prefix', pc.prefix) AS category,
      json_build_object('id', spc.id, 'name', spc.name, 'prefix', spc.prefix) AS sub_category,
      json_build_object(
        'id', p.id,
        'name', p.name,
        'meta', p.meta,
        'wholes_saller_price', psd.wholes_saller_price,
        'retailer_price', psd.retailer_price,
        'resailer_price', psd.resailer_price,
        'purchase_price', psd.purchase_price,
        'category', json_build_object('id', pc.id, 'name', pc.name, 'prefix', pc.prefix),
        'sub_category', json_build_object('id', spc.id, 'name', spc.name, 'prefix', spc.prefix)
      ) AS product
    FROM transaction_items ti
    INNER JOIN transactions t ON t.id = ti.transaction_id
    LEFT JOIN products p ON ti.product_id = p.id
    LEFT JOIN product_store_details psd
      ON psd.product_id = p.id AND psd.store_id = t.store_id AND psd.is_active = true
    LEFT JOIN product_categories pc ON pc.id = psd.category_id
    LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
    WHERE ti.transaction_id = $1
    ORDER BY ti.line_serial NULLS LAST, ti.rate, p.name ASC
  `, [transaction_id]);

  transaction.products = await enrichProductsOldPrice(db, transaction, transaction.products);
  return transaction;
};

/**
 *
 * @param {AppRequest} req
 */
exports.controller = async (req, res, next) => {
  const { transaction_id } = req.params;

  const db = await Database.getConnection();

  try {

    const transaction = await this.getTransactionDetail(db, transaction_id);

    req.user.permissionCheck(transaction.store_id, 'transaction.read');

    res.send(transaction);
  } finally {
    db.release();
  }
};
