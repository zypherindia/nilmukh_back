const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { linePnL, sumLinePnL } = require('@/components/stock-counts/stockCountPnL.service');

function resolveReportDateRange(from, to) {
  const hasFrom = !!from;
  const hasTo = !!to;

  if (!hasFrom && !hasTo) return { effectiveFrom: null, effectiveTo: null };

  if (hasFrom && hasTo) {
    const fromDate = new Date(from);
    const toDate = new Date(to);
    fromDate.setHours(0, 0, 0, 0);
    toDate.setHours(23, 59, 59, 999);
    return { effectiveFrom: fromDate, effectiveTo: toDate };
  }

  const single = new Date(hasFrom ? from : to);
  const start = new Date(single);
  const end = new Date(single);
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);
  return { effectiveFrom: start, effectiveTo: end };
}

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    stock_count_id: Schema.uuid().optional(),
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    search: Joi.string().trim().max(255).optional().allow(''),
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
  }),
};

async function loadSessionLines(db, storeId, stockCountId) {
  return db.queryAll(
    `
    SELECT
      sci.id,
      sci.product_id,
      sci.expected_quantity,
      sci.expected_boxes,
      sci.actual_quantity,
      sci.actual_boxes,
      p.name,
      COALESCE(p.model, '') AS model,
      COALESCE(p.meta->>'supplier_code', '') AS short_code,
      pc.name AS category_name,
      COALESCE(NULLIF(psd.purchase_fifo_rate, 0), psd.purchase_price, 0) AS purchase_fifo_rate,
      COALESCE(psd.purchase_price, 0) AS purchase_price
    FROM stock_count_items sci
    INNER JOIN stock_counts sc ON sc.id = sci.stock_count_id
    LEFT JOIN products p ON p.id = sci.product_id
    LEFT JOIN product_categories pc ON pc.id = p.category_id
    LEFT JOIN product_store_details psd
      ON psd.product_id = sci.product_id AND psd.store_id = sc.store_id AND psd.is_active = true
    WHERE sci.stock_count_id = $1 AND sc.store_id = $2
    ORDER BY p.name ASC NULLS LAST
    `,
    [stockCountId, storeId],
  );
}

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const {
    stock_count_id,
    from,
    to,
    search = '',
    offset = 0,
    limit = 50,
  } = req.customQuery;

  req.user.permissionCheck(store_id, 'inventory.read');

  const db = await Database.getConnection();

  try {
    if (stock_count_id) {
      const session = await db.queryOne(
        `
        SELECT sc.*,
          json_build_object('id', u.id, 'name', u.name) AS created_by
        FROM stock_counts sc
        LEFT JOIN users u ON u.id = sc.created_by
        WHERE sc.id = $1 AND sc.store_id = $2
        `,
        [stock_count_id, store_id],
      );
      if (!session) throw new ServerError('NOT_FOUND', 'Stock count session not found');
      if (!session.is_completed) {
        throw new ServerError('ERROR', 'Stock count session is not finished yet');
      }

      let lines = await loadSessionLines(db, store_id, stock_count_id);
      if (search) {
        const q = search.toLowerCase();
        lines = lines.filter((row) =>
          String(row.name || '').toLowerCase().includes(q)
          || String(row.short_code || '').toLowerCase().includes(q)
          || String(row.model || '').toLowerCase().includes(q));
      }

      const total = lines.length;
      const page = lines.slice(offset, offset + limit);
      const items = page.map((row) => ({
        ...row,
        ...linePnL({
          expected_quantity: row.expected_quantity,
          expected_boxes: row.expected_boxes,
          actual_quantity: row.actual_quantity,
          actual_boxes: row.actual_boxes,
          purchase_fifo_rate: row.purchase_fifo_rate,
          purchase_price: row.purchase_price,
        }),
      }));
      const summary = sumLinePnL(lines);
      summary.profit_loss_total = Math.round(summary.profit_loss_total * 100) / 100;
      summary.expected_value_total = Math.round(summary.expected_value_total * 100) / 100;
      summary.pnl_percent = summary.expected_value_total > 0
        ? Math.round((summary.profit_loss_total / summary.expected_value_total) * 10000) / 100
        : 0;

      return res.status(200).json({
        session,
        items,
        total,
        summary,
      });
    }

    const { effectiveFrom, effectiveTo } = resolveReportDateRange(from, to);

    const buildFilters = () => {
      const pm = Database.parameter();
      const parts = [
        `sc.store_id = ${pm.i(store_id)}`,
        'sc.is_completed = true',
      ];
      if (effectiveFrom) parts.push(`sc.date >= ${pm.i(effectiveFrom)}`);
      if (effectiveTo) parts.push(`sc.date <= ${pm.i(effectiveTo)}`);
      return { pm, where: parts.join(' AND ') };
    };

    const listPm = buildFilters();
    const sessions = await db.queryAll(
      `
      SELECT
        sc.id,
        sc.date,
        sc.completed_at,
        sc.profit_loss_total,
        sc.created_at,
        json_build_object('id', u.id, 'name', u.name) AS created_by,
        COUNT(sci.id)::int AS item_count
      FROM stock_counts sc
      LEFT JOIN users u ON u.id = sc.created_by
      LEFT JOIN stock_count_items sci ON sci.stock_count_id = sc.id
      WHERE ${listPm.where}
      GROUP BY sc.id, u.id, u.name
      ORDER BY COALESCE(sc.completed_at, sc.updated_at, sc.date) DESC, sc.date DESC
      LIMIT ${listPm.pm.i(limit)} OFFSET ${listPm.pm.i(offset)}
    `,
      listPm.pm.values,
    );

    for (const sc of sessions) {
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

    const countPm = buildFilters();
    const countRow = await db.queryOne(
      `
      SELECT COUNT(*)::int AS count
      FROM stock_counts sc
      WHERE ${countPm.where}
      `,
      countPm.pm.values,
    );

    return res.status(200).json({
      sessions,
      total: countRow?.count ?? 0,
    });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
