const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const {
  mapCustomerOrderRow,
  ORDER_COUPON_SELECT,
} = require('@/components/ecommerce/order/mapCustomerOrder');
const { canReviewOrderStatus } = require('@/components/ecommerce/review/review.helper');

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
          ) AS items_count,
          EXISTS (
            SELECT 1
            FROM reviews r
            WHERE r.order_id = o.id
              AND r.party_id = o.party_id
          ) AS has_review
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

    const order = mapCustomerOrderRow(row);
    order.can_review = canReviewOrderStatus(row.status);
    order.has_review = row.has_review === true || row.has_review === 't';

    return res.status(200).json({ order });
  } catch (error) {
    next(error);
  }
};
