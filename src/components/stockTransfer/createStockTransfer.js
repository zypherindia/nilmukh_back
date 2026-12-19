const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const TransactionService = require('@/components/transaction/transaction.service');
const ServerError = require('@/utils/serverError');
const { notifyActivity } = require('@/service/whatsappActivityNotify');
const { ensureInterStoreParty } = require('@/components/store/ensureInterStoreParty');
// create stock transfer

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    to_store_id: Schema.uuid().required(),
    products: Joi.array().items(Joi.object({
      id: Schema.uuid().required(),
      barcode_id: Schema.uuid().allow(null).optional(),
      box: Joi.number().min(0).required(),
      box_quantity: Joi.number().min(0).required(),
      rate: Joi.number().min(0).required(),
      discount: Joi.number().min(0).max(100).default(0),
      remark: Joi.string().max(1000).allow('', null),
    })).min(1).required(),

    additional_charges: Joi.array().items(Joi.object({
      name: Joi.string().required(),
      amount: Joi.number().min(0).required(),
    })).max(5).default([]),
    discount: Joi.number().min(0).max(100).default(0),
    cash_discount: Joi.number().min(0).default(0),
    tax: Joi.number().min(0).default(0),

    remark: Joi.string().max(1000).allow(''),
  }),
};

exports.controller = async (req, res) => {
  const { store_id } = req.params;
  const { to_store_id, products, additional_charges, discount, cash_discount, tax, remark } = req.body;

  req.user.permissionCheck(store_id, 'stockTransfer.create');

  const db = await Database.getConnection();

  try {

    const senderStoreId = store_id;
    const receiverStoreId = to_store_id;

    try {
      await db.queryOne('BEGIN');

      const stockTransfer = await db.namedQueryOne(`
      INSERT INTO stock_transfers
        (
          sender_store_id, receiver_store_id, status, remark,
          created_by, updated_by
        )
      VALUES
        (
          $sender_store_id, $receiver_store_id, $status, $remark,
          $created_by, $updated_by
        )
      RETURNING *
      `, {
        sender_store_id: senderStoreId,
        receiver_store_id: receiverStoreId,
        status: 'inventory_locked',
        remark,
        created_by: req.user.id,
        updated_by: req.user.id,
      });

      const party = await ensureInterStoreParty(db, {
        storeId: senderStoreId,
        associatedStoreId: receiverStoreId,
        userId: req.user.id,
      });

      const saleTransaction = await TransactionService.createTransaction(db, senderStoreId, {
        type: 'stock_send',
        date: new Date(),
        party_id: party.id,
        products,
        discount,
        cash_discount,
        tax,
        remark,
        additional_charges,
        stock_transfer_id: stockTransfer.id,
        created_by: req.user.id,
        updated_by: req.user.id,
      });

      await db.queryOne('UPDATE stock_transfers SET sale_transaction_id = $1 WHERE id = $2', [saleTransaction.id, stockTransfer.id]);

      await db.queryOne('COMMIT');
      notifyActivity({
        storeId: senderStoreId,
        module: 'stock_transfer',
        action: 'create',
        actorUserId: req.user.id,
        entityId: stockTransfer.id,
        summary: {
          serial: stockTransfer.serial_number,
          label: `Stock send #${stockTransfer.serial_number}`,
          meta: {
            receiver_store_id: receiverStoreId,
            product_count: products.length,
            sale_transaction_id: saleTransaction.id,
            remark: remark || '',
          },
        },
      }).catch(() => {});

      res.status(200).json(stockTransfer);

    } catch (error) {
      await db.queryOne('ROLLBACK');
      throw error;
    }

  } finally {
    db.release();
  }

};
