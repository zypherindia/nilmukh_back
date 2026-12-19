const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const getTransactionDetail = require('@/components/transaction/getTransaction');

// list stock transfer

exports.validationSchema = {
  params: Joi.object({
    stock_transfer_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res) => {
  const { stock_transfer_id } = req.params;

  const db = await Database.getConnection();

  try {

    const stockTransfer = await db.queryOne(`
      SELECT
        st.id,
        st.serial_number,
        st.remark,
        st.status,
        st.meta,
        (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'id', ti.product_id,
              'name', p.name,
              'total_quantity', ti.total_quantity,
              'box', ti.box,
              'box_quantity', ti.box_quantity,
              'purchase_price', COALESCE(psd_sender.purchase_price, psd_receiver.purchase_price, ti.rate, 0),
              'transfer_purchase_price', COALESCE(ti.rate, 0),
              'wholesaler_price', COALESCE(psd_sender.wholes_saller_price, psd_receiver.wholes_saller_price, ti.rate, 0),
              'retailer_price', COALESCE(psd_sender.retailer_price, psd_receiver.retailer_price, psd_sender.price, ti.rate, 0),
              'reseller_price', COALESCE(psd_sender.resailer_price, psd_receiver.resailer_price, ti.rate, 0),
              'wholes_saller_price', COALESCE(psd_sender.wholes_saller_price, psd_receiver.wholes_saller_price, ti.rate, 0),
              'resailer_price', COALESCE(psd_sender.resailer_price, psd_receiver.resailer_price, ti.rate, 0),
              'has_receiver_store_prices', CASE WHEN psd_receiver.product_id IS NOT NULL THEN true ELSE false END,
              'stock', COALESCE(i.stock, 0)
            )
          ), '[]'::jsonb)
          FROM transaction_items ti
          LEFT JOIN products p ON p.id = ti.product_id
          LEFT JOIN product_store_details psd_sender ON psd_sender.product_id = p.id AND psd_sender.store_id = st.sender_store_id AND psd_sender.is_active = true
          LEFT JOIN product_store_details psd_receiver ON psd_receiver.product_id = p.id AND psd_receiver.store_id = st.receiver_store_id AND psd_receiver.is_active = true
          LEFT JOIN inventories i ON i.product_id = p.id AND i.store_id = st.sender_store_id
          WHERE ti.transaction_id = st.sale_transaction_id
        ) AS products,
        st.created_at,
        st.updated_at,
        st.sender_store_id,
        st.receiver_store_id,
        st.sale_transaction_id,
        st.purchase_transaction_id,

        json_build_object(
          'id', ss.id,
          'name', ss.name,
          'address', ss.address,
          'phone_number', ss.phone_number
        ) AS sender_store,

        json_build_object(
          'id', rs.id,
          'name', rs.name,
          'address', rs.address,
          'phone_number', rs.phone_number
        ) AS receiver_store,

        CASE WHEN st.sale_transaction_id IS NOT NULL THEN
          json_build_object(
            'id', s.id,
            'date', s.date,
            'total', s.total
          )
        ELSE NULL
        END AS sale_transaction,

        CASE WHEN st.purchase_transaction_id IS NOT NULL THEN
          json_build_object(
            'id', p.id,
            'date', p.date,
            'total', p.total
          )
        ELSE NULL
        END AS purchase_transaction,

        CASE WHEN st.created_by IS NULL THEN NULL ELSE
          json_build_object(
            'id', u.id,
            'name', u.name,
            'phone_number', u.phone_number
          )
        END as created_by,

        CASE WHEN st.updated_by IS NULL THEN NULL ELSE
          json_build_object(
            'id', u2.id,
            'name', u2.name,
            'phone_number', u2.phone_number
          )
        END as updated_by


      FROM stock_transfers st
      LEFT JOIN stores ss ON ss.id = st.sender_store_id
      LEFT JOIN stores rs ON rs.id = st.receiver_store_id
      LEFT JOIN transactions s ON st.sale_transaction_id = s.id
      LEFT JOIN transactions p ON st.purchase_transaction_id = p.id
      LEFT JOIN users u ON st.created_by = u.id
      LEFT JOIN users u2 ON st.updated_by = u2.id
      WHERE st.id = $1
    `, [stock_transfer_id]);

    if (!stockTransfer) throw new ServerError('NOT_FOUND', 'Stock transfer not found');

    if (stockTransfer.sale_transaction) {
      stockTransfer.sale_transaction = await getTransactionDetail.getTransactionDetail(db, stockTransfer.sale_transaction.id);
    }

    if (
      !req.user.hasPermission(stockTransfer.sender_store_id, 'stockTransfer.read')
      && !req.user.hasPermission(stockTransfer.receiver_store_id, 'stockTransfer.read')
    ) throw new ServerError('FORBIDDEN', 'You are not authorized to access this stock transfer');

    res.status(200).json(stockTransfer);
  } finally {
    db.release();
  }

};
