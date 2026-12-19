const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const TransactionService = require('@/components/transaction/transaction.service');
const {
  validateReceiveSplits,
  buildReceiveProductsFromSplits,
  upsertReceiverPricing,
} = require('./stockTransferReceiveSplit.helper');
const {
  resolveEcommerceTransferMultiplier,
  storeAmountMultiplier,
  scalePrices,
  scaleAmount,
} = require('./ecommerceTransferMultiplier');
const { ensureInterStoreParty } = require('@/components/store/ensureInterStoreParty');
const { notifyActivity } = require('@/service/whatsappActivityNotify');

const splitLineSchema = Joi.object({
  box: Joi.number().positive().required(),
  box_quantity: Joi.number().positive().required(),
  remark: Joi.string().allow('').optional(),
});

const receiveItemPricesSchema = {
  purchase_price: Joi.number().min(0).required(),
  wholes_saller_price: Joi.number().min(0).required(),
  retailer_price: Joi.number().min(0).required(),
  resailer_price: Joi.number().min(0).required(),
};

// update stock transfer status

exports.validationSchema = {
  params: Joi.object({
    stock_transfer_id: Schema.uuid().required(),
  }),

  body: Joi.object({
    status: Joi.string().valid('pending', 'accepted', 'rejected', 'completed', 'cancelled', 'out_for_delivery', 'inventory_locked').required(),
    message: Joi.string().optional(),
    products: Joi.array().items(
      Joi.object({
        product_id: Schema.uuid().required(),
        purchase_price: Joi.number().min(0).required(),
        resailer_price: Joi.number().min(0).required(),
        wholes_saller_price: Joi.number().min(0).required(),
        retailer_price: Joi.number().min(0).required(),
      }),
    ).optional(),
    receive_items: Joi.array().items(
      Joi.object({
        source_product_id: Schema.uuid().required(),
        ...receiveItemPricesSchema,
        lines: Joi.array().items(splitLineSchema).min(1).required(),
      }),
    ).optional(),
  }),
};

exports.controller = async (req, res) => {
  const { stock_transfer_id } = req.params;
  const { status, message } = req.body;

  const db = await Database.getConnection();

  const stockTransfer = await db.queryOne(`
    SELECT * FROM stock_transfers WHERE id = $1
  `, [stock_transfer_id]);

  if (!stockTransfer) throw new ServerError('NOT_FOUND', 'Stock transfer not found');
  if (stockTransfer.status === 'completed' || stockTransfer.purchase_transaction_id) throw new ServerError('ERROR', 'Can not update completed stock transfer');

  try {

    if (status === 'rejected') {
      req.user.permissionCheck(stockTransfer.receiver_store_id, 'stockTransfer.update');
      await db.query('UPDATE stock_transfers SET status = $1, meta = $2 WHERE id = $3', [status, { message }, stock_transfer_id]);

      return res.status(204).end();
    } if (status === 'completed') {
      req.user.permissionCheck(stockTransfer.receiver_store_id, 'stockTransfer.update');

      if (!stockTransfer.sale_transaction_id) throw new ServerError('ERROR', 'Sale transaction not found');

      let receiveTransaction;
      let saleTransaction;
      let receiveProducts;
      try {

        await db.query('BEGIN');

        saleTransaction = await db.queryOne('SELECT * FROM transactions WHERE id = $1', [stockTransfer.sale_transaction_id]);
        const [senderStore, receiverStore] = await Promise.all([
          db.queryOne(
            'SELECT id, COALESCE(is_ecommarce, false) AS is_ecommarce FROM stores WHERE id = $1',
            [stockTransfer.sender_store_id],
          ),
          db.queryOne(
            'SELECT id, COALESCE(is_ecommarce, false) AS is_ecommarce FROM stores WHERE id = $1',
            [stockTransfer.receiver_store_id],
          ),
        ]);
        const amountMultiplier = resolveEcommerceTransferMultiplier(senderStore, receiverStore);
        const storeMultiplier = storeAmountMultiplier(receiverStore);
        const ecommerceReceive = Boolean(receiverStore?.is_ecommarce);

        const sourceLines = await db.queryAll(`
          SELECT
            ti.product_id AS id,
            ti.box,
            ti.box_quantity,
            ti.total_quantity,
            ti.rate,
            ti.discount,
            ti.remark,
            ti.barcode_id,
            p.name
          FROM transaction_items ti
          LEFT JOIN products p ON p.id = ti.product_id
          WHERE ti.transaction_id = $1
        `, [stockTransfer.sale_transaction_id]);

        const receiveItems = req.body.receive_items || [];
        const passedProducts = req.body.products || [];

        if (receiveItems.length) {
          validateReceiveSplits(sourceLines, receiveItems);
          receiveProducts = await buildReceiveProductsFromSplits(db, {
            receiveItems,
            receiverStoreId: stockTransfer.receiver_store_id,
            userId: req.user.id,
            amountMultiplier,
            storeMultiplier,
          });
        } else {
          if (!passedProducts.length) {
            throw new ServerError('INVALID_DATA', 'receive_items or products is required to complete');
          }

          receiveProducts = sourceLines.map((p) => {
            const rate = Number(p.rate) || 0;
            const discountPct = Number(p.discount) || 0;
            const effectiveRate = rate * (1 - (discountPct / 100));
            return {
              id: p.id,
              box: p.box,
              box_quantity: p.box_quantity,
              rate: scaleAmount(effectiveRate, amountMultiplier),
              discount: 0,
              remark: p.remark,
              amount_multiplier: storeMultiplier,
             ...(ecommerceReceive || !p.barcode_id ? {} : { barcode_id: p.barcode_id }),
            };
          });

          const transferSet = new Set(sourceLines.map((p) => p.id));
          const passedSet = new Set(passedProducts.map((p) => p.product_id));
          const missingIds = [...transferSet].filter((id) => !passedSet.has(id));
          const extraIds = [...passedSet].filter((id) => !transferSet.has(id));
          if (missingIds.length > 0 || extraIds.length > 0) {
            throw new ServerError('INVALID_DATA', 'Provided product_ids must match stock transfer items exactly', {
              missing_product_ids: [...new Set(missingIds)],
              extra_product_ids: [...new Set(extraIds)],
            });
          }

          for (const p of passedProducts) {
            const prices = scalePrices({
              purchase_price: p.purchase_price,
              wholes_saller_price: p.wholes_saller_price,
              retailer_price: p.retailer_price,
              resailer_price: p.resailer_price,
            }, amountMultiplier);

            await upsertReceiverPricing(db, {
              productId: p.product_id,
              receiverStoreId: stockTransfer.receiver_store_id,
              prices,
              userId: req.user.id,
            });
          }
        }

        const party = await ensureInterStoreParty(db, {
          storeId: stockTransfer.receiver_store_id,
          associatedStoreId: stockTransfer.sender_store_id,
          userId: req.user.id,
        });

        receiveTransaction = await TransactionService.createTransaction(db, stockTransfer.receiver_store_id, {
          type: 'stock_receive',
          date: new Date(),
          party_id: party.id,
          products: receiveProducts,
          discount: saleTransaction.discount,
          cash_discount: saleTransaction.cash_discount,
          tax: saleTransaction.tax,
          remark: saleTransaction.remark,
          additional_charges: saleTransaction.additional_charges,
          stock_transfer_id,
          created_by: req.user.id,
          updated_by: req.user.id,
        });

        await ensureInterStoreParty(db, {
          storeId: stockTransfer.sender_store_id,
          associatedStoreId: stockTransfer.receiver_store_id,
          userId: req.user.id,
        });

        await db.query(`
          UPDATE parties
          SET balance = balance - $1
          WHERE store_id = $2 and associated_store_id = $3 and type = 'store'
          `, [saleTransaction.total, stockTransfer.sender_store_id, stockTransfer.receiver_store_id]);

        await db.query(`
          UPDATE stock_transfers
          SET
            status = $1,
            meta = $2,
            purchase_transaction_id = $3
          WHERE id = $4
          `, [status, { message }, receiveTransaction.id, stock_transfer_id]);

        await db.query('COMMIT');
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      }

      notifyActivity({
        storeId: stockTransfer.receiver_store_id,
        module: 'stock_receive',
        action: 'complete',
        actorUserId: req.user.id,
        entityId: stock_transfer_id,
        summary: {
          serial: stockTransfer.serial_number,
          label: `Stock receive #${stockTransfer.serial_number}`,
          amount: saleTransaction.total,
          meta: {
            stock_transfer_id,
            purchase_transaction_id: receiveTransaction.id,
            sender_store_id: stockTransfer.sender_store_id,
            product_count: receiveProducts.length,
          },
        },
      }).catch(() => {});

      return res.status(200).json({
        purchase_transaction_id: receiveTransaction.id,
        stock_transfer_id,
      });
    }

    req.user.permissionCheck(stockTransfer.sender_store_id, 'stockTransfer.update');

    await db.query('UPDATE stock_transfers SET status = $1, meta = $2 WHERE id = $3', [status, { message }, stock_transfer_id]);

    return res.status(204).end();

  } finally {
    db.release();
  }

};
