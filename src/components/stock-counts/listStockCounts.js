const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { sumLinePnL } = require('@/components/stock-counts/stockCountPnL.service');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
   search: Joi.string().trim().max(255).optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { offset, limit, from, to } = req.customQuery;
  const { store_id } = req.params;

  const where = ['sc.store_id = $1'];
  const params = [store_id];
  let n = 2;
  if (from != null) {
    where.push(`sc.date >= $${n}`);
    params.push(from);
    n += 1;
  }
  if (to != null) {
    where.push(`sc.date <= $${n}`);
    params.push(to);
    n += 1;
  }
  params.push(limit, offset);

  const stockCounts = await db.queryAll(`
    SELECT sc.*,
    json_build_object(
      'id', u.id,
      'name', u.name,
      'phone_number', u.phone_number
    ) as created_by,
    json_build_object(
      'id', u2.id,
      'name', u2.name,
      'phone_number', u2.phone_number
    ) as updated_by
    FROM stock_counts sc
    LEFT JOIN users u ON sc.created_by = u.id
    LEFT JOIN users u2 ON sc.updated_by = u2.id
    WHERE ${where.join(' AND ')}
    ORDER BY sc.date DESC
    LIMIT $${n} OFFSET $${n + 1}
  `, params);

  for (const sc of stockCounts) {
    if (!sc.is_completed) continue;
    if (sc.profit_loss_total != null && Number(sc.profit_loss_total) !== 0) continue;

    const items = await db.queryAll(
      `
      SELECT
        sci.expected_quantity,
        sci.expected_boxes,
        sci.actual_quantity,
        sci.actual_boxes,
        COALESCE(NULLIF(psd.purchase_fifo_rate, 0), psd.purchase_price, 0) AS purchase_fifo_rate,
        COALESCE(psd.purchase_price, 0) AS purchase_price
      FROM stock_count_items sci
      LEFT JOIN product_store_details psd
        ON psd.product_id = sci.product_id AND psd.store_id = $2 AND psd.is_active = true
      WHERE sci.stock_count_id = $1
      `,
      [sc.id, store_id],
    );
    const { profit_loss_total: total } = sumLinePnL(items);
    sc.profit_loss_total = Math.round(total * 100) / 100;
  }

  res.status(200).json(stockCounts);
};
