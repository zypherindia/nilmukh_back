const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { BILL_VERIFY_TYPES } = require('@/components/billVerify/billVerify.service');
const { excludeDeletedParty } = require('@/utils/partyActive');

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
    mode: Joi.string().valid('all', 'scanned', 'direct').default('all'),
    type: Joi.string().valid('sale', 'sale_return', 'purchase', 'purchase_return', 'all').default('all'),
    search: Joi.string().trim().max(200).allow('', null),
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const {
    from,
    to,
    mode = 'all',
    type = 'all',
    search = '',
    offset = 0,
    limit = 80,
  } = req.customQuery;

  req.user.permissionCheck(store_id, 'bill.verify.read');

  const db = await Database.getConnection();
  const pm = Database.parameter();

  try {
    const { effectiveFrom, effectiveTo } = resolveReportDateRange(from, to);

    let where = `
      t.store_id = ${pm.i(store_id)}
      AND t.is_deleted = FALSE
      AND t.bill_verified_at IS NOT NULL
      AND t.type IN (${BILL_VERIFY_TYPES.map((billType) => pm.i(billType)).join(', ')})
    `;
    where += excludeDeletedParty('t.party_id');

    if (effectiveFrom) where += ` AND t.bill_verified_at >= ${pm.i(effectiveFrom)}`;
    if (effectiveTo) where += ` AND t.bill_verified_at <= ${pm.i(effectiveTo)}`;
    if (mode !== 'all') where += ` AND t.bill_verify_mode = ${pm.i(mode)}`;
    if (type !== 'all') where += ` AND t.type = ${pm.i(type)}`;

    if (search) {
      where += ` AND (
        t.transaction_number::text ILIKE ${pm.i(`%${search}%`)}
        OR p.name ILIKE ${pm.i(`%${search}%`)}
      )`;
    }

    const summary = await db.queryOne(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE t.bill_verify_mode = 'scanned')::int AS scanned,
        COUNT(*) FILTER (WHERE t.bill_verify_mode = 'direct')::int AS direct
      FROM transactions t
      LEFT JOIN parties p ON p.id = t.party_id
      WHERE ${where}
    `, pm.values);

    const rows = await db.queryAll(`
      SELECT
        t.id,
        t.transaction_number,
        t.type,
        t.date,
        t.total,
        t.bill_verified_at,
        t.bill_verify_mode,
        t.bill_verify_photo_url,
        p.name AS party_name,
        u.name AS verified_by_name
      FROM transactions t
      LEFT JOIN parties p ON p.id = t.party_id
      LEFT JOIN users u ON u.id = t.bill_verified_by
      WHERE ${where}
      ORDER BY t.bill_verified_at DESC, t.transaction_number DESC
      LIMIT ${pm.i(limit)} OFFSET ${pm.i(offset)}
    `, pm.values);

    res.status(200).json({
      summary: {
        total: Number(summary?.total) || 0,
        scanned: Number(summary?.scanned) || 0,
        direct: Number(summary?.direct) || 0,
      },
      rows,
    });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
