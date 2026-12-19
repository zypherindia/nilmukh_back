const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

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
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    status: Joi.string().valid('all', 'active', 'inactive').default('all'),
    search: Joi.string().trim().max(200).allow('', null),
    parent_id: Schema.uuid().optional(),
    category_id: Schema.uuid().optional(),
    level: Joi.string().valid('all', 'parent', 'sub').default('all'),
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const {
    from,
    to,
    status = 'all',
    search = '',
    parent_id,
    category_id,
    level = 'all',
    offset = 0,
    limit = 80,
  } = req.customQuery;

  req.user.permissionCheck(store_id, 'category.read');

  const db = await Database.getConnection();
  const pm = Database.parameter();

  try {
    const { effectiveFrom, effectiveTo } = resolveReportDateRange(from, to);

    let where = `pc.store_id = ${pm.i(store_id)}`;

    let statusClause = '';
    if (status === 'active') statusClause = ' AND pc.is_active = true';
    if (status === 'inactive') statusClause = ' AND pc.is_active = false';

    if (effectiveFrom) {
      where += ` AND pc.updated_at >= ${pm.i(effectiveFrom)}`;
    }
    if (effectiveTo) {
      where += ` AND pc.updated_at <= ${pm.i(effectiveTo)}`;
    }

    if (search) {
      const term = `%${search}%`;
      where += ` AND (
        pc.name ILIKE ${pm.i(term)}
        OR COALESCE(pc.slug, '') ILIKE ${pm.i(term)}
        OR COALESCE(pc.description, '') ILIKE ${pm.i(term)}
      )`;
    }

    if (category_id) {
      where += ` AND pc.id = ${pm.i(category_id)}`;
    }

    if (parent_id) {
      where += ` AND pc.parent_id = ${pm.i(parent_id)}`;
    } else if (level === 'parent') {
      where += ' AND pc.parent_id IS NULL';
    } else if (level === 'sub') {
      where += ' AND pc.parent_id IS NOT NULL';
    }

    const summaryWhere = where;
    const rowWhere = `${where}${statusClause}`;

    const summary = await db.queryOne(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE pc.is_active = true)::int AS active,
        COUNT(*) FILTER (WHERE pc.is_active = false)::int AS inactive
      FROM product_categories pc
      WHERE ${summaryWhere}
    `, pm.values);

    const rows = await db.queryAll(`
      SELECT
        pc.id AS category_id,
        pc.name,
        pc.slug,
        pc.is_active,
        pc.updated_at,
        pc.parent_id,
        json_build_object('id', parent.id, 'name', parent.name) AS parent,
        CASE WHEN ct.id IS NULL THEN NULL ELSE
          json_build_object('id', ct.id, 'name', ct.name)
        END AS category_type,
        COALESCE(ct.name, pc.product_type::text) AS type_label,
        (
          SELECT COUNT(DISTINCT p.id)::int
          FROM products p
          INNER JOIN product_store_details psd
            ON psd.product_id = p.id
            AND psd.store_id = pc.store_id
            AND psd.is_active = true
          WHERE p.category_id = pc.id OR p.sub_category_id = pc.id
        ) AS product_count,
        (
          SELECT COUNT(*)::int
          FROM product_categories child
          WHERE child.parent_id = pc.id
        ) AS subcategory_count
      FROM product_categories pc
      LEFT JOIN product_categories parent ON parent.id = pc.parent_id
      LEFT JOIN category_types ct ON ct.id = pc.category_type_id
      WHERE ${rowWhere}
      ORDER BY pc.is_active DESC, pc.updated_at DESC, pc.name ASC
      OFFSET ${pm.i(offset)} LIMIT ${pm.i(limit)}
    `, pm.values);

    res.status(200).json({ summary, rows });
  } finally {
    db.release();
  }
};
