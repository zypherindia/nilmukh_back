const Joi = require('joi');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const Schema = require('@/config/validationSchema');
const TransactionService = require('./transaction.service');
const { notifyActivity } = require('@/service/whatsappActivityNotify');

// Create Transaction

exports.validationSchema = {
  params: Joi.object({
    transaction_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    party_id: Schema.uuid().required(),
    date: Joi.date().iso().required(),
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
    type: Joi.string().optional(),
    status: Joi.string().optional(),
    currency_rate: Joi.number().min(0).default(1).optional(),
    commission_party_id: Schema.uuid().allow(null).optional(),
    commission_amount: Joi.number().min(0).default(0).optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { transaction_id } = req.params;
  const { party_id, date, products, discount, cash_discount, tax, remark, additional_charges, currency_rate, commission_party_id, commission_amount } = req.body;

  const db = await Database.getConnection();

  try {

    const existingTransaction = await db.queryOne('SELECT id, store_id, type, stock_transfer_id FROM transactions WHERE id = $1', [transaction_id]);
    if (!existingTransaction) throw new ServerError('NOT_FOUND', 'Transaction not found');

    req.user.permissionCheck(existingTransaction.store_id, 'transaction.update');

    if (existingTransaction.type === 'sale') {
      req.user.permissionCheck(existingTransaction.store_id, 'sale.update');
    }

    if (existingTransaction.type === 'stock_receive') throw new ServerError('ERROR', 'You are not allowed to update stock receive transaction');
    if (existingTransaction.type === 'stock_send') req.user.permissionCheck(existingTransaction.store_id, 'stockTransfer.update');

    try {

      await db.query('BEGIN');

      await TransactionService.updateTransaction(
        db,
        transaction_id,
        {
          date,
          party_id,
          products,
          discount,
          cash_discount,
          tax,
          remark,
          additional_charges,
          currency_rate: currency_rate ?? 1,
          commission_party_id: commission_party_id ?? null,
          commission_amount: commission_amount ?? 0,
          updated_by: req.user.id,
        },
      );

      await db.query('COMMIT');

    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }

    notifyActivity({
      storeId: existingTransaction.store_id,
      module: 'transaction',
      action: 'update',
      actorUserId: req.user.id,
      entityId: transaction_id,
      summary: {
        label: existingTransaction.type,
        serial: existingTransaction.transaction_number,
        amount: existingTransaction.total,
      },
    }).catch(() => {});

    res.status(204).end();
  } finally {
    db.release();
  }
};
