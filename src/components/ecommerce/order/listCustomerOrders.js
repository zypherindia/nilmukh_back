exports.controller = async (req, res, next, db) => {
  try {
    const { party_id } = req.customer;

    const rows = await db.queryAll(
      `
        SELECT
          o.id,
          o.order_number,
          o.total_amount,
          o.status,
          o.dtdc_no,
          o.created_at
        FROM orders o
        WHERE o.party_id = $1
          AND o."from" = 'ecommerce'
        ORDER BY o.created_at DESC
      `,
      [party_id],
    );

    return res.status(200).json({ orders: rows });
  } catch (error) {
    next(error);
  }
};
