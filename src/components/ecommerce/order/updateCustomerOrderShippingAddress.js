const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { normalizeStatusForStorage } = require('@/components/order/order.service');
const {
  formatShippingAddress,
  getCustomerAddress,
} = require('@/components/ecommerce/checkout/checkout.helper');
const {
  mapCustomerOrderRow,
  ORDER_COUPON_SELECT,
  canChangeCustomerOrderShippingAddress,
} = require('@/components/ecommerce/order/mapCustomerOrder');

exports.validationSchema = {
  params: Joi.object({
    order_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    address_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { order_id } = req.params;
  const { address_id } = req.body;
  const { party_id } = req.customer;

  try {
    await db.query('BEGIN');

    const order = await db.queryOne(
      `
        SELECT
          o.id,
          o.status,
          o.dtdc_no,
          o.merged_into_order_id,
          o.party_id,
          o."from"
        FROM orders o
        WHERE o.id = $1
          AND o.party_id = $2
          AND o."from" = 'ecommerce'
        FOR UPDATE
      `,
      [order_id, party_id],
    );
    
    if (order.merged_into_order_id || normalizeStatusForStorage(order.status) === 'merged') {
      throw new ServerError('ERROR', 'Cannot change address of a merged order');
    }

    if (!canChangeCustomerOrderShippingAddress(order)) {
      throw new ServerError(
        'ERROR',
        'Address can only be changed while the order is in Processing or Accept stage',
      );
    }

    // Same address ownership check as checkout / cart
    const address = await getCustomerAddress(db, party_id, address_id);
    const shipping_address = formatShippingAddress(address);

    if (!shipping_address || !String(shipping_address).trim()) {
      throw new ServerError('ERROR', 'Invalid delivery address');
    }

    await db.query(
      `
        UPDATE orders
        SET
          shipping_address = $1,
          customer_address_id = $2,
          updated_at = NOW()
        WHERE id = $3
          AND party_id = $4
          AND "from" = 'ecommerce'
      `,
      [shipping_address, address.id, order_id, party_id],
    );

    const row = await db.queryOne(
      `
        SELECT
          o.id,
          o.order_number,
          o.subtotal,
          o.discount,
          o.tax,
          o.total_amount,
          o.status,
          o.payment_method,
          o.shipping_address,
          o.customer_address_id,
          o.is_gst,
          o.gst_number,
          o.company_name,
          o."from",
          o.created_at,
          o.dtdc_no,
          ${ORDER_COUPON_SELECT},
          (
            SELECT COUNT(*)::int
            FROM order_items oi
            WHERE oi.order_id = o.id
          ) AS items_count
        FROM orders o
        WHERE o.id = $1
          AND o.party_id = $2
          AND o."from" = 'ecommerce'
      `,
      [order_id, party_id],
    );

    if (row?.coupon_discount == null && Number(row?.cash_discount) > 0) {
      row.coupon_discount = row.cash_discount;
    }

    await db.query('COMMIT');

    return res.status(200).json({
      message: 'Shipping address updated successfully',
      order: mapCustomerOrderRow(row),
    });
  } catch (error) {
    await db.query('ROLLBACK');
    next(error);
  }
};
