const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { partyPerm } = require('@/utils/partyPermission');

const PARTY_TYPES = ['customer', 'supplier'];

function readablePartyTypes(user, storeId) {
  if (user.is_root_user) return PARTY_TYPES;
  return PARTY_TYPES.filter((type) => user.hasPermission(storeId, partyPerm(type, 'read')));
}

function checkCustomerOrSupplierRead(req, storeId) {
  if (req.user.is_root_user) return;
  const allowed = readablePartyTypes(req.user, storeId);
  if (!allowed.length) {
    req.user.permissionCheck(storeId, 'party.client.read');
  }
}

function accessiblePartyClause(user, pm, alias) {
  if (user.is_root_user) {
    return `${alias}.type = ANY(${pm.i(PARTY_TYPES)}::text[])`;
  }

  const clauses = [];
  for (const permission of user.permissions || []) {
    const types = readablePartyTypes(user, permission.store_id);
    if (!types.length) continue;
    clauses.push(
      `(${alias}.store_id = ${pm.i(permission.store_id)} AND ${alias}.type = ANY(${pm.i(types)}::text[]))`,
    );
  }

  return clauses.length ? `(${clauses.join(' OR ')})` : 'FALSE';
}

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    search: Joi.string().trim().max(200).allow('', null).default(''),
    type: Joi.string().valid('all', ...PARTY_TYPES).default('all'),
    party_id: Schema.uuid().optional(),
    balance_filter: Joi.string()
      .valid('all', 'receivable', 'payable', 'any')
      .default('any'),
    match_filter: Joi.string().valid('all', 'single', 'multiple').default('all'),
    matched_store_id: Schema.uuid().optional(),
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const {
    search = '',
    type = 'all',
    party_id,
    balance_filter = 'any',
    match_filter = 'all',
    matched_store_id,
    offset = 0,
    limit = 100,
  } = req.customQuery;

  checkCustomerOrSupplierRead(req, store_id);

  const currentStoreTypes = readablePartyTypes(req.user, store_id);
  if (!currentStoreTypes.length) {
    return res.status(200).json({
      summary: {
        party_count: 0,
        total_receivable: 0,
        total_payable: 0,
        total_outstanding: 0,
        store_matches: 0,
      },
      rows: [],
    });
  }

  const db = await Database.getConnection();
  const pm = Database.parameter();

  try {
    let baseWhere = `
      bp.store_id = ${pm.i(store_id)}
      AND bp.is_deleted = false
      AND bp.type = ANY(${pm.i(currentStoreTypes)}::text[])
      AND LENGTH(regexp_replace(COALESCE(bp.phone_number, ''), '[^0-9]', '', 'g')) >= 10
    `;

    if (type !== 'all') {
      baseWhere += ` AND bp.type = ${pm.i(type)}`;
    }

    if (party_id) {
      baseWhere += ` AND bp.id = ${pm.i(party_id)}`;
    }

    const matchedAccess = accessiblePartyClause(req.user, pm, 'mp');
    let matchWhere = matchedAccess;

    if (matched_store_id) {
      matchWhere += ` AND mp.store_id = ${pm.i(matched_store_id)}`;
    }

    if (search) {
      const term = `%${search}%`;
      matchWhere += ` AND (
        bp.name ILIKE ${pm.i(term)}
        OR COALESCE(bp.phone_number, '') ILIKE ${pm.i(term)}
        OR COALESCE(bp.code, '') ILIKE ${pm.i(term)}
        OR mp.name ILIKE ${pm.i(term)}
        OR s.name ILIKE ${pm.i(term)}
      )`;
    }

    let aggregateWhere = 'TRUE';
    if (balance_filter === 'receivable') aggregateWhere += ' AND total_receivable > 0';
    if (balance_filter === 'payable') aggregateWhere += ' AND total_payable > 0';
    if (balance_filter === 'any') aggregateWhere += ' AND total_outstanding > 0';
    if (match_filter === 'single') aggregateWhere += ' AND store_count = 1';
    if (match_filter === 'multiple') aggregateWhere += ' AND store_count > 1';

    const cte = `
      WITH matched_parties AS (
        SELECT
          bp.id,
          bp.name,
          bp.phone_number,
          bp.code,
          bp.type,
          bp.balance AS current_store_balance,
          mp.id AS matched_party_id,
          mp.name AS matched_party_name,
          mp.type AS matched_party_type,
          mp.store_id AS matched_store_id,
          s.name AS matched_store_name,
          COALESCE(mp.balance, 0)::numeric AS matched_balance,
          CASE
            WHEN COALESCE(mp.balance, 0) < 0 THEN ABS(COALESCE(mp.balance, 0))
            ELSE 0
          END::numeric AS receivable,
          CASE
            WHEN COALESCE(mp.balance, 0) > 0 THEN COALESCE(mp.balance, 0)
            ELSE 0
          END::numeric AS payable,
          mp.store_id = bp.store_id AS is_current_store
        FROM parties bp
        INNER JOIN parties mp
          ON RIGHT(regexp_replace(COALESCE(mp.phone_number, ''), '[^0-9]', '', 'g'), 10)
           = RIGHT(regexp_replace(COALESCE(bp.phone_number, ''), '[^0-9]', '', 'g'), 10)
          AND mp.is_deleted = false
        INNER JOIN stores s ON s.id = mp.store_id
        WHERE ${baseWhere}
          AND ${matchWhere}
      ),
      grouped AS (
        SELECT
          id,
          name,
          phone_number,
          code,
          type,
          current_store_balance,
          COUNT(DISTINCT matched_store_id)::int AS store_count,
          SUM(receivable)::numeric AS total_receivable,
          SUM(payable)::numeric AS total_payable,
          SUM(receivable + payable)::numeric AS total_outstanding,
          json_agg(
            json_build_object(
              'store_id', matched_store_id,
              'store_name', matched_store_name,
              'party_id', matched_party_id,
              'party_name', matched_party_name,
              'party_type', matched_party_type,
              'balance', matched_balance,
              'receivable', receivable,
              'payable', payable,
              'is_current_store', is_current_store
            )
            ORDER BY is_current_store DESC, matched_store_name ASC
          ) AS stores
        FROM matched_parties
        GROUP BY id, name, phone_number, code, type, current_store_balance
      ),
      filtered AS (
        SELECT * FROM grouped WHERE ${aggregateWhere}
      )
    `;

    const summary = await db.queryOne(
      `
        ${cte}
        SELECT
          COUNT(*)::int AS party_count,
          COALESCE(SUM(total_receivable), 0)::numeric AS total_receivable,
          COALESCE(SUM(total_payable), 0)::numeric AS total_payable,
          COALESCE(SUM(total_outstanding), 0)::numeric AS total_outstanding,
          COALESCE(SUM(store_count), 0)::int AS store_matches
        FROM filtered
      `,
      pm.values,
    );

    const rows = await db.queryAll(
      `
        ${cte}
        SELECT *
        FROM filtered
        ORDER BY total_outstanding DESC, name ASC
        OFFSET ${pm.i(offset)} LIMIT ${pm.i(limit)}
      `,
      pm.values,
    );

    res.status(200).json({ summary, rows });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
