const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { notifyActivity } = require('@/service/whatsappActivityNotify');
const {
  loadSnapshot,
  recordSupplierTransactionHistory,
  normalizeItemForHistory,
} = require('@/components/purchaseRequest/supplierTransactionHistory.service');
const {
  resolveSupplierItemOldPrice,
  fetchCatalogPurchasePrices,
  referencePriceForProduct,
  fetchPartyProductPrices,
} = require('@/components/purchaseRequest/supplierTransactionLinePrice');

// Update Supplier Purchase Bill

exports.validationSchema = {
  params: Joi.object({
    purchase_request_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    date: Joi.date().iso().required(),
    discount: Joi.number().min(0).max(100).default(0),
    cash_discount: Joi.number().min(0).default(0),
    tax: Joi.number().min(0).default(0),
    remark: Joi.string().max(1000).allow('').default(''),
    additional_charges: Joi.array().items(Joi.object({
      name: Joi.string().required(),
      amount: Joi.number().min(0).required(),
    })).max(5).default([]),
    products: Joi.array().items(Joi.object({
      product_id: Schema.uuid().required(),
      barcode_id: Schema.uuid().allow(null, '').optional(),
      box_quantity: Joi.number().greater(0).required(),
      quantity: Joi.number().greater(0).required(),
      rate: Joi.number().min(0).optional().allow(null, ''),
      old_price: Joi.number().min(0).allow(null).optional(),
      discount: Joi.number().min(0).max(100).default(0),
      remark: Joi.string().max(1000).allow('').default(''),
      meta: Joi.object().optional(),
    })).unique((a, b) => a.product_id === b.product_id).min(1).required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { purchase_request_id } = req.params;
  const {
    date,
    discount = 0,
    cash_discount = 0,
    tax = 0,
    remark = '',
    additional_charges = [],
    products = [],
  } = req.body || {};

  const existingBill = await db.queryOne(
    'SELECT * FROM supplier_transactions WHERE id = $1',
    [purchase_request_id],
  );
  if (!existingBill) {
    throw new ServerError('NOT_FOUND', 'Purchase request not found');
  }
  if (!existingBill.is_editable) {
    throw new ServerError('ERROR', 'This purchase request is not editable');
  }

  const existingItems = await db.queryAll(
    `SELECT * FROM supplier_transaction_items WHERE transaction_id = $1 ORDER BY product_id ASC`,
    [purchase_request_id],
  );
  const oldSnapshot = {
    transaction: existingBill,
    items: existingItems.map(normalizeItemForHistory),
  };

  try {
    await db.query('BEGIN');

    const productIds = products.map((item) => item.product_id);
    const dbProducts = await db.queryAll(
      `SELECT product_id AS id, purchase_price
       FROM product_store_details
       WHERE store_id = $1 AND product_id = ANY($2)`,
      [existingBill.store_id, productIds],
    );
    if (dbProducts.length !== productIds.length) {
      throw new ServerError('ERROR', 'Product not found');
    }

    const productPriceById = {};
    for (const product of dbProducts) {
      productPriceById[product.id] = Number(product.purchase_price || 0);
    }

    const existingByProductId = new Map(
      existingItems.map((row) => [row.product_id, row]),
    );
    const partyPriceMap = await fetchPartyProductPrices(
      db,
      existingBill.party_id,
      productIds,
    );
    const catalogMap = await fetchCatalogPurchasePrices(
      db,
      existingBill.store_id,
      productIds,
    );

    const transactionItems = [];
    for (const item of products) {
      const quantity = Number(item.quantity || 0);
      const boxQuantity = Number(item.box_quantity || 0);
      const total_quantity = boxQuantity * quantity;
      const inputRate = Number(item.rate);
      const hasInputRate = Number.isFinite(inputRate) && inputRate >= 0;
      const price = hasInputRate
        ? inputRate
        : Number(productPriceById[item.product_id] || 0);
      const itemDiscount = Number(item.discount || 0);
      const lineTotal = total_quantity * price;
      const referencePrice = referencePriceForProduct(
        partyPriceMap,
        catalogMap,
        item.product_id,
      );
      const old_price = resolveSupplierItemOldPrice({
        linePrice: price,
        clientOldPrice: item.old_price,
        referencePrice,
        previousLine: existingByProductId.get(item.product_id),
      });

      transactionItems.push({
        product_id: item.product_id,
        barcode_id: item.barcode_id || null,
        box_quantity: boxQuantity,
        quantity,
        total_quantity,
        price,
        old_price,
        discount: itemDiscount,
        total: lineTotal,
        meta: item.meta || null,
        remark: item.remark || '',
      });
    }

    const subTotal = transactionItems.reduce((acc, item) => acc + item.total, 0);
    let total = subTotal - (subTotal * (Number(discount) / 100)) - Number(cash_discount || 0);
    total += ((total * Number(tax || 0)) / 100);
    total += additional_charges.reduce((acc, item) => acc + Number(item.amount || 0), 0);

    await db.query(`
      UPDATE supplier_transactions
      SET
        date = $2,
        sub_total = $3,
        discount = $4,
        cash_discount = $5,
        tax = $6,
        total = $7,
        remark = $8,
        additional_charges = $9,
        updated_by = $10,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $1
    `, [
      purchase_request_id,
      date,
      subTotal,
      discount,
      cash_discount,
      tax,
      total,
      remark,
      additional_charges,
      req.user.id,
    ]);

    await db.query('DELETE FROM supplier_transaction_items WHERE transaction_id = $1', [purchase_request_id]);

    for (const item of transactionItems) {
      await db.query(`
        INSERT INTO supplier_transaction_items (
          transaction_id, product_id, barcode_id, box_quantity,
          quantity, total_quantity, price, old_price, discount, total, meta, remark
        )
        VALUES (
          $1, $2, $3, $4,
          $5, $6, $7, $8, $9, $10, $11, $12
        )
      `, [
        purchase_request_id,
        item.product_id,
        item.barcode_id,
        item.box_quantity,
        item.quantity,
        item.total_quantity,
        item.price,
        item.old_price,
        item.discount,
        item.total,
        item.meta,
        item.remark,
      ]);
    }

    const newTransaction = await db.queryOne(
      'SELECT * FROM supplier_transactions WHERE id = $1',
      [purchase_request_id],
    );
    const newItems = await db.queryAll(
      `SELECT * FROM supplier_transaction_items WHERE transaction_id = $1 ORDER BY product_id ASC`,
      [purchase_request_id],
    );

    await recordSupplierTransactionHistory(db, {
      supplier_transaction_id: purchase_request_id,
      old_data: oldSnapshot,
      new_data: {
        transaction: newTransaction,
        items: newItems.map(normalizeItemForHistory),
      },
      created_by: req.user.id,
    });

    await db.query('COMMIT');
    notifyActivity({
      storeId: existingBill.store_id,
      module: 'purchase_request',
      action: 'update',
      actorUserId: req.user.id,
      entityId: purchase_request_id,
      summary: { label: 'Purchase request bill updated' },
    }).catch(() => {});

    return res.status(204).end();
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
};
