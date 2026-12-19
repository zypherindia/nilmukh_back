const Joi = require('joi');
const Schema = require('@/config/validationSchema');

const getTopProductsSqlStmt = `--sql
  SELECT
    p.id,
    p.name,
    psd.price,
    pc.name as category_name,
    COUNT(DISTINCT t.id)::integer as total_transactions,
    COALESCE(SUM(ti.total_quantity), 0) as total_quantity_sold,
    COALESCE(SUM(ti.total), 0) as total_amount
  FROM products p
  INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $1 AND psd.is_active = true
  LEFT JOIN product_categories pc ON pc.id = p.category_id
  LEFT JOIN transaction_items ti ON ti.product_id = p.id
  LEFT JOIN transactions t ON t.id = ti.transaction_id AND t.type = 'sale' AND t.store_id = $1
  WHERE
    t.store_id = $1
    AND ($2::timestamp is null OR t.date >= $2)
    AND ($3::timestamp is null OR t.date <= $3)
  GROUP BY p.id, p.name, psd.price, pc.name
  ORDER BY total_amount DESC
  LIMIT $4;
`;

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    start_date: Joi.date(),
    end_date: Joi.date(),
    limit: Joi.number().integer().min(1).max(100)
      .default(10),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id } = req.params;
  const { start_date, end_date, limit = 10 } = req.query;

  const metaData = await db.queryAll(getTopProductsSqlStmt, [
    store_id,
    start_date || null,
    end_date || null,
    limit,
  ]);

  res.status(200).json(metaData);
};
