const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const {
  mapCustomerOrderRow,
  ORDER_COUPON_SELECT,
} = require('@/components/ecommerce/order/mapCustomerOrder');

exports.validationSchema = {
  params: Joi.object({
    order_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  try {
    const { order_id } = req.params;
    const { party_id } = req.customer;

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
          o.merged_into_order_id,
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

    if (!row) {
      throw new ServerError('NOT_FOUND', 'Order not found');
    }

    if (row.coupon_discount == null && Number(row.cash_discount) > 0) {
      row.coupon_discount = row.cash_discount;
    }

    return res.status(200).json({ order: mapCustomerOrderRow(row) });
  } catch (error) {
    next(error);
  }
};
