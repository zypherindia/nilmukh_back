const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const {
  SCOPES,
  loadCouponTargets,
} = require('./coupon.helper');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    search: Joi.string().allow('').optional(),
    scope: Joi.string().valid(...SCOPES).optional(),
    is_active: Joi.boolean().optional(),
    is_auto_apply: Joi.boolean().optional(),
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
  }),
};

/**
 * @param {AppRequest} req
 * @param {import('express').Response} res
 * @param {Function} next
 * @param {DatabaseClient} db
 */
exports.controller = async (req, res, next, db) => {
  const { store_id } = req.params;
  const {
    search = '',
    scope,
    is_active,
    is_auto_apply,
    offset = 0,
    limit = 30,
  } = req.customQuery;

  req.user.permissionCheck(store_id, 'coupon.read');

  const params = [store_id];
  const where = ['c.store_id = $1', 'c.is_deleted = false'];

  if (scope) {
    params.push(scope);
    where.push(`c.scope = $${params.length}`);
  }
  if (typeof is_active === 'boolean') {
    params.push(is_active);
    where.push(`c.is_active = $${params.length}`);
  }
  if (typeof is_auto_apply === 'boolean') {
    params.push(is_auto_apply);
    where.push(`c.is_auto_apply = $${params.length}`);
  }
  if (search && String(search).trim()) {
    params.push(`%${String(search).trim()}%`);
    where.push(`(c.code ILIKE $${params.length} OR c.title ILIKE $${params.length})`);
  }

  params.push(limit);
  const limitIdx = params.length;
  params.push(offset);
  const offsetIdx = params.length;

  const rows = await db.queryAll(
    `
      SELECT
        c.*,
        COUNT(*) OVER()::int AS pagination_total_count
      FROM coupons c
      WHERE ${where.join(' AND ')}
      ORDER BY c.priority DESC, c.created_at DESC
      LIMIT $${limitIdx}
      OFFSET $${offsetIdx}
    `,
    params,
  );

  const coupons = await Promise.all(
    rows.map(async (row) => {
      const targets = await loadCouponTargets(db, row.id);
      return {
        ...row,
        targets,
        target_ids: targets.map((t) => t.target_id),
      };
    }),
  );

  res.status(200).json(coupons);
};
