const { canReviewOrderStatus } = require('../review/review.helper');

exports.controller = async (req, res, next, db) => {
  try {
    const { party_id } = req.customer;

    const rows = await db.queryAll(
      `
        SELECT *
        FROM (
          SELECT DISTINCT ON (o.id)
            o.id,
            o.order_number,
            o.total_amount,
            o.status,
            o.dtdc_no,
            o.created_at,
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
                AND r.is_deleted = false
            ) AS has_review
          FROM orders o
          WHERE o.party_id = $1
            AND o."from" = 'ecommerce'
          ORDER BY o.id, o.created_at DESC
        ) deduped
        ORDER BY deduped.created_at DESC
      `,
      [party_id],
    );

    const orders = rows.map((row) => ({
      ...row,
      items_count: Number(row.items_count) || 0,
      can_review: canReviewOrderStatus(row.status),
      has_review: row.has_review === true || row.has_review === 't',
    }));

    return res.status(200).json({ orders });
  } catch (error) {
    next(error);
  }
};
