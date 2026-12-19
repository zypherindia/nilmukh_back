const Joi = require('joi');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const Schema = require('@/config/validationSchema');
const TransactionService = require('@/components/transaction/transaction.service');
const { updatePartyPendingAmount } = require('@/components/party/creditCheck');
const { notifyActivity } = require('@/service/whatsappActivityNotify');

// Create Transaction

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),

  body: Joi.object({

    type: Joi.string().valid('sale', 'purchase', 'sale_return', 'purchase_return', 'stock_send' , 'sale_order').required(),

    stock_transfer_id: Joi.when('type', {
      is: 'stock_send',
      then: Schema.uuid().required(),
      otherwise: Joi.valid(null).optional(),
    }),

    date: Joi.date().iso().required(),
    party_id: Schema.uuid().required(),
    products: Joi.array().items(Joi.object({
      id: Schema.uuid().required(),
      barcode_id: Schema.uuid().allow(null).optional(),
      box: Joi.number().greater(0).required(),
      box_quantity: Joi.number().greater(0).required(),
      rate: Joi.number().min(0).required(),
      old_price: Joi.number().min(0).allow(null).optional(),
      discount: Joi.number().min(0).max(100).default(0),
      remark: Joi.string().max(1000).allow(''),
    })).min(1).required(),
    additional_charges: Joi.array().items(Joi.object({
      name: Joi.string().required(),
      amount: Joi.number().min(0).required(),
    })).max(5).default([]),
    discount: Joi.number().min(0).max(100).default(0),
    cash_discount: Joi.number().default(0),
    tax: Joi.number().min(0).default(0),
    remark: Joi.string().max(1000).allow(''),
    status: Joi.string().optional(),
    currency_rate: Joi.number().min(0).default(1),
    commission_party_id: Schema.uuid().allow(null).optional(),
    commission_amount: Joi.number().min(0).default(0),
    scanned_by: Schema.uuid().allow(null).optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const {
    type, date, party_id, products, discount, cash_discount, tax, remark,
    additional_charges, stock_transfer_id, currency_rate, commission_party_id, commission_amount,
    scanned_by,
  } = req.body;

  req.user.permissionCheck(store_id, 'transaction.create');

  const db = await Database.getConnection();

  try {

    if (type === 'stock_send') {
      if (!stock_transfer_id) throw new ServerError('ERROR', 'Stock transfer id is required');

      const stockTransfer = await db.queryOne(`
        SELECT * FROM stock_transfers WHERE id = $1
        `, [stock_transfer_id]);

      if (!stockTransfer) throw new ServerError('NOT_FOUND', 'Stock transfer not found');
      req.user.permissionCheck(stockTransfer.sender_store_id, 'stockTransfer.update');
      if (stockTransfer.sender_store_id !== store_id) throw new ServerError('ERROR', 'You are not allowed to send stock to this store');
      if (stockTransfer.sale_transaction_id) throw new ServerError('ERROR', 'Stock transfer already has a sale transaction');
    }

    try {
      await db.query('BEGIN');

      const transaction = await TransactionService.createTransaction(db, store_id, {
        type,
        date,
        party_id,
        products,
        discount,
        cash_discount,
        tax,
        remark,
        additional_charges,
        stock_transfer_id,
        currency_rate,
        commission_party_id: commission_party_id || null,
        commission_amount,
        created_by: req.user.id,
        updated_by: req.user.id,
        scanned_by: scanned_by || null,
      });

      if (type === 'stock_send') {
        await db.queryOne(`
          UPDATE stock_transfers SET
            sale_transaction_id = $1,
            status = 'inventory_locked'
          WHERE id = $2
        `, [transaction.id, stock_transfer_id]);

      }

      await db.query('COMMIT');

      // Update pending amount for relevant transaction types
      if (['sale', 'sale_return', 'part_payment'].includes(type)) {
        // We don't await this to avoid blocking the response, or we can await if critical.
        // Given it's a critical financial figure, safely awaiting is better for consistency.
        await updatePartyPendingAmount(party_id).catch(err => console.error('Failed to update pending amount:', err));
      }

      notifyActivity({
        storeId: store_id,
        module: 'transaction',
        action: 'create',
        actorUserId: req.user.id,
        entityId: transaction.id,
        summary: {
          label: transaction.type,
          serial: transaction.transaction_number,
          amount: transaction.total,
        },
      }).catch(() => {});

      res.status(200).json(transaction);

    } catch (error) {
      await db.namedQueryOne('ROLLBACK');
      throw error;
    }

  } finally {
    db.release();
  }
};
