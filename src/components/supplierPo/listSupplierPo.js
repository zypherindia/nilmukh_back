const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().required(),
    supplier_id: Schema.uuid().optional(),
    start_date: Joi.date().iso().optional(),
    end_date: Joi.date().iso().optional(),
    search: Joi.string().max(255).allow('', null).optional(),
    sort_by_supplier: Joi.string().valid('asc', 'desc').optional(),
    limit: Schema.pagination.limit(),
    offset: Schema.pagination.offset(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id, supplier_id, start_date, end_date, search, sort_by_supplier, limit = 50, offset = 0 } = req.customQuery;
  const db = await Database.getConnection();

  try {
    let whereClause = `sp.store_id = $store_id`;
    if (supplier_id) whereClause += ` AND sp.supplier_id = $supplier_id`;
    if (start_date) whereClause += ` AND sp.date >= $start_date`;
    if (end_date) whereClause += ` AND sp.date <= $end_date`;
    if (search) {
      whereClause += ` AND (
        sp.po_number ILIKE '%' || $search || '%'
        OR p.name ILIKE '%' || $search || '%'
      )`;
    }

    let orderByClause = `ORDER BY sp.created_at DESC`;
    if (sort_by_supplier === 'asc') {
      orderByClause = `ORDER BY p.name ASC, sp.created_at DESC`;
    } else if (sort_by_supplier === 'desc') {
      orderByClause = `ORDER BY p.name DESC, sp.created_at DESC`;
    }

    const list = await db.namedQueryAll(`
      SELECT sp.*, p.name AS supplier_name 
      FROM supplier_po sp
      JOIN parties p ON sp.supplier_id = p.id
      WHERE ${whereClause}
      ${orderByClause}
      LIMIT $limit OFFSET $offset
    `, {
      store_id,
      supplier_id,
      start_date,
      end_date,
      limit,
      offset,
      search,
    });

    const countResult = await db.namedQueryOne(`
      SELECT COUNT(*) as total
      FROM supplier_po sp
      JOIN parties p ON sp.supplier_id = p.id
      WHERE ${whereClause}
    `, {
      store_id,
      supplier_id,
      start_date,
      end_date,
      search,
    });

    res.status(200).json({ list, total: parseInt(countResult.total, 10) });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
