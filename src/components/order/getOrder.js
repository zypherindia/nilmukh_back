const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { orderItemUnitsSql } = require('./orderInventoryUnits');

exports.validationSchema = {
  params: Joi.object({
    order_id: Schema.uuid().required(),
  }),
};

const getOrderDetail = async (db, order_id) => {
  const orderColumnsList = await db.queryAll(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders'
  `);
  const orderColumns = new Set(orderColumnsList.map((row) => row.column_name));

  const itemColumnsList = await db.queryAll(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'order_items'
  `);
  const itemColumns = new Set(itemColumnsList.map((row) => row.column_name));

  const transactionColumnsList = await db.queryAll(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'transactions'
  `);
  const transactionColumns = new Set(transactionColumnsList.map((row) => row.column_name));

  const hasOrderColumn = (column) => orderColumns.has(column);
  const hasItemColumn = (column) => itemColumns.has(column);
  const hasTransactionColumn = (column) => transactionColumns.has(column);

  const hasPartyId = hasOrderColumn('party_id');
  const hasOrderNumber = hasOrderColumn('order_number');
  const hasSubtotal = hasOrderColumn('subtotal');
  const hasCashDiscount = hasOrderColumn('cash_discount');
  const hasDiscount = hasOrderColumn('discount');
  const hasTax = hasOrderColumn('tax');
  const hasTotalAmount = hasOrderColumn('total_amount');
  const hasAdditionalCharges = hasOrderColumn('additional_charges');
  const hasRemark = hasOrderColumn('remark');
  const hasStatus = hasOrderColumn('status');
  const hasSaleBill = hasOrderColumn('sale_bill');
  const hasPaymentMethod = hasOrderColumn('payment_method');
  const hasFrom = hasOrderColumn('from');
  const hasDate = hasOrderColumn('date');
  const hasMergedInto = hasOrderColumn('merged_into_order_id');
  const hasCreatedBy = hasOrderColumn('created_by');
  const hasUpdatedBy = hasOrderColumn('updated_by');
  const hasScannedQuantity = hasItemColumn('scanned_quantity');
  const hasScannedBox = hasItemColumn('scanned_box');
  const hasScannedBreakup = hasItemColumn('scanned_breakup');

  const orderNumberExpr = hasOrderNumber ? 'o.order_number' : 'o.id::text';
  const subTotalExpr = hasSubtotal ? 'o.subtotal' : '0::numeric';
  const cashDiscountExpr = hasCashDiscount ? 'o.cash_discount' : '0::numeric';
  const discountExpr = hasDiscount ? 'o.discount' : '0::numeric';
  const taxExpr = hasTax ? 'o.tax' : '0::numeric';
  const totalExpr = hasTotalAmount ? 'o.total_amount' : '0::numeric';
  const additionalChargesExpr = hasAdditionalCharges ? 'o.additional_charges' : "'{}'::jsonb[]";
  const remarkExpr = hasRemark ? 'o.remark' : "''::text";
  const statusExpr = hasStatus
    ? "CASE WHEN o.status = 'processing' THEN 'pending' ELSE o.status END"
    : "'pending'::text";
  const saleBillExpr = hasSaleBill ? 'o.sale_bill' : 'false';
  const paymentMethodExpr = hasPaymentMethod ? 'o.payment_method' : "'cash'::text";
  const fromExpr = hasFrom ? 'o."from"' : "'web'::text";
  const dateExpr = hasDate ? 'o.date' : 'o.created_at';
  const partyIdExpr = hasPartyId ? 'o.party_id' : 'NULL::uuid';
  const mergedIntoExpr = hasMergedInto ? 'o.merged_into_order_id' : 'NULL::uuid';
  const createdByIdExpr = hasCreatedBy ? 'o.created_by' : 'NULL::uuid';
  const updatedByIdExpr = hasUpdatedBy ? 'o.updated_by' : 'NULL::uuid';

  const partyJoin = hasPartyId
    ? 'LEFT JOIN parties p ON o.party_id = p.id'
    : 'LEFT JOIN parties p ON false';

  const hasTransactionId = hasOrderColumn('transaction_id');
  const transactionIdExpr = hasTransactionId ? 'o.transaction_id' : 'NULL::uuid';

  const order = await db.queryOne(`
    SELECT
      o.id,
      o.store_id,
      ${transactionIdExpr} AS transaction_id,
      ${partyIdExpr} AS party_id,
      ${orderNumberExpr} AS serial_number,
      ${orderNumberExpr} AS order_number,
      'sale'::text AS type,
      ${subTotalExpr} AS sub_total,
      ${cashDiscountExpr} AS cash_discount,
      ${discountExpr} AS discount,
      ${taxExpr} AS tax,
      ${totalExpr} AS total,
      ${additionalChargesExpr} AS additional_charges,
      ${remarkExpr} AS remark,
      ${statusExpr} AS status,
      ${saleBillExpr} AS sale_bill,
      ${paymentMethodExpr} AS payment_method,
      ${fromExpr} AS "from",
      ${dateExpr} AS date,
      ${mergedIntoExpr} AS merged_into_order_id,
      o.created_at,
      o.updated_at,

      json_build_object(
        'id', s.id,
        'name', s.name
      ) AS store,

      CASE WHEN p.id IS NULL THEN NULL ELSE
        json_build_object(
          'id', p.id,
          'name', p.name,
          'phone_number', p.phone_number,
          'address', p.address,
          'balance', p.balance,
          'type', p.type
        )
      END AS party,

      CASE WHEN ${createdByIdExpr} IS NULL THEN NULL ELSE
        json_build_object(
          'id', u.id,
          'name', u.name,
          'phone_number', u.phone_number
        )
      END AS created_by,

      CASE WHEN ${updatedByIdExpr} IS NULL THEN NULL ELSE
        json_build_object(
          'id', u2.id,
          'name', u2.name,
          'phone_number', u2.phone_number
        )
      END AS updated_by

    FROM orders o
    LEFT JOIN stores s ON o.store_id = s.id
    ${partyJoin}
    LEFT JOIN users u ON ${createdByIdExpr} = u.id
    LEFT JOIN users u2 ON ${updatedByIdExpr} = u2.id
    WHERE o.id = $1
  `, [order_id]);

  if (!order) throw new ServerError('NOT_FOUND', 'Order not found');

  const itemDiscountExpr = hasItemColumn('discount') ? 'COALESCE(oi.discount, 0)' : '0::numeric';
  const itemTotalExpr = hasItemColumn('total') ? 'COALESCE(oi.total, oi.rate * oi.total_quantity)' : '(oi.rate * oi.total_quantity)';
  const itemRemarkExpr = hasItemColumn('remark') ? 'oi.remark' : "''::text";
  const itemScannedQuantityExpr = hasScannedQuantity ? 'COALESCE(oi.scanned_quantity, 0)' : '0::numeric';
  const itemScannedBoxExpr = hasScannedBox ? 'COALESCE(oi.scanned_box, 0)' : '0::numeric';
  const itemScannedBreakupExpr = hasScannedBreakup ? "COALESCE(oi.scanned_breakup, '[]'::jsonb)" : "'[]'::jsonb";

  const BOOKED_STATUSES = ['accept', 'out_for_delivery'];
  const isBookedOrder = BOOKED_STATUSES.includes(order.status);
  const lineUnitsExpr = orderItemUnitsSql('oi');

  order.products = await db.queryAll(`
    SELECT
      oi.id AS id,
      oi.product_id AS product_id,
      oi.barcode_id AS barcode_id,
      p.name,
      oi.box,
      oi.box_quantity,
      oi.total_quantity AS quantity,
      oi.rate AS price,
      oi.rate AS rate,
      ${itemScannedQuantityExpr} AS scanned_quantity,
      ${itemScannedBoxExpr} AS scanned_box,
      ${itemScannedBreakupExpr} AS scanned_breakup,
      ${itemDiscountExpr} AS discount,
      ${itemTotalExpr} AS total,
      ${itemRemarkExpr} AS remark,
      COALESCE(i.stock, 0) - COALESCE(i.booked, 0)
        + CASE WHEN $2 = true THEN (${lineUnitsExpr}) ELSE 0 END AS stock,
      (
        SELECT COALESCE(
          json_agg(
            json_build_object(
              'id', pi.id,
              'image', pi.image,
              'is_primary', pi.is_primary
            ) ORDER BY pi.is_primary DESC
          ), 
          '[]'::json
        )
        FROM product_images pi
        WHERE pi.product_id = p.id
      ) AS images
    FROM order_items oi
    LEFT JOIN products p ON oi.product_id = p.id
    LEFT JOIN inventories i ON i.product_id = oi.product_id AND i.store_id = $3
    WHERE oi.order_id = $1
    ORDER BY p.name ASC
  `, [order_id, isBookedOrder, order.store_id]);

  let saleTransactionId = order.transaction_id;

  if (!saleTransactionId) {
    const hasTransactionMeta = hasTransactionColumn('meta');

    if (hasTransactionMeta) {
      const saleTransaction = await db.queryOne(`
        SELECT id
        FROM transactions
        WHERE meta->>'order_id' = $1
        ORDER BY created_at DESC
        LIMIT 1
      `, [order_id]);
      saleTransactionId = saleTransaction?.id;
    }

    if (!saleTransactionId && order.sale_bill) {
      const pm = Database.parameter();
      let where = `t.store_id = ${pm.i(order.store_id)} AND t.type = 'sale'`;

      if (hasTransactionColumn('sale_bill')) {
        where += ' AND t.sale_bill = true';
      }

      if (order.party_id && hasTransactionColumn('party_id')) {
        where += ` AND t.party_id = ${pm.i(order.party_id)}`;
      }

      if (order.total !== undefined && order.total !== null && hasTransactionColumn('total')) {
        where += ` AND ABS(COALESCE(t.total, 0) - ${pm.i(Number(order.total) || 0)}) < 0.01`;
      }

      if (order.date && hasTransactionColumn('date')) {
        where += ` AND t.date::date = ${pm.i(order.date)}::timestamptz::date`;
      }

      const saleTransaction = await db.queryOne(`
        SELECT t.id
        FROM transactions t
        WHERE ${where}
        ORDER BY t.created_at DESC
        LIMIT 1
      `, pm.values);
      saleTransactionId = saleTransaction?.id;
    }
  }

  order.sale_transaction_id = saleTransactionId || null;

  if (hasMergedInto) {
    const mergedFrom = await db.queryAll(`
      SELECT id, order_number
      FROM orders
      WHERE merged_into_order_id = $1
      ORDER BY created_at ASC
    `, [order_id]);
    order.merged_from_orders = mergedFrom;
  } else {
    order.merged_from_orders = [];
  }

  return order;
};

exports.getOrderDetail = getOrderDetail;

exports.controller = async (req, res, next) => {
  const { order_id } = req.params;

  const db = await Database.getConnection();

  try {
    const order = await getOrderDetail(db, order_id);

    req.user.permissionCheck(order.store_id, 'transaction.read');

    res.send(order);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};