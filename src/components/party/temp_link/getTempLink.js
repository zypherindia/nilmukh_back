const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

const SORT_MAP = {
  created_at_asc: 'pt.created_at ASC',
  created_at_desc: 'pt.created_at DESC',
  party_name_asc: 'party_sort_name ASC NULLS LAST',
  party_name_desc: 'party_sort_name DESC NULLS LAST',
  product_count_asc: 'product_count ASC',
  product_count_desc: 'product_count DESC',
};

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    limit: Joi.number().integer().min(1).max(100).default(10),
    offset: Joi.number().integer().min(0).default(0),
    party_id: Schema.uuid().optional(),
    search: Joi.string().max(200).allow('', null).optional(),
    sort: Joi.string().valid(...Object.keys(SORT_MAP)).default('created_at_desc'),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id } = req.params;
  const {
    limit,
    offset,
    party_id,
    search,
    sort = 'created_at_desc',
  } = req.customQuery;

  req.user.permissionCheck(store_id, 'party.temp_link.read');

  const pm = Database.parameter();
  let where = `pt.store_id = ${pm.i(store_id)}
    AND NOT EXISTS (
      SELECT 1 FROM parties _dp
      WHERE _dp.id = pt.party_id AND _dp.is_deleted = true
    )`;

  if (party_id) {
    where += ` AND (
      pt.party_id = ${pm.i(party_id)}
      OR EXISTS (
        SELECT 1 FROM party_temp_link_parties _ptlp
        WHERE _ptlp.party_temp_link_id = pt.id
          AND _ptlp.party_id = ${pm.i(party_id)}
      )
    )`;
  }

  const searchTerm = (search || '').trim();
  if (searchTerm) {
    const like = `%${searchTerm}%`;
    where += ` AND (
      pt.token ILIKE ${pm.i(like)}
      OR p.phone_number ILIKE ${pm.i(like)}
      OR p.name ILIKE ${pm.i(like)}
      OR EXISTS (
        SELECT 1
        FROM party_temp_link_parties _sptlp
        JOIN parties _spr ON _spr.id = _sptlp.party_id AND _spr.is_deleted = false
        WHERE _sptlp.party_temp_link_id = pt.id
          AND _spr.name ILIKE ${pm.i(like)}
      )
    )`;
  }

  const orderClause = SORT_MAP[sort] || SORT_MAP.created_at_desc;

  const tempLinks = await db.queryAll(`
    SELECT
      pt.*,
      p.name AS party_name,
      p.phone_number AS party_phone_number,
      (
        SELECT string_agg(pr.name, ', ' ORDER BY pr.name)
        FROM party_temp_link_parties ptlp
        JOIN parties pr ON pr.id = ptlp.party_id AND pr.is_deleted = false
        WHERE ptlp.party_temp_link_id = pt.id
      ) AS party_names,
      COALESCE(
        (
          SELECT MIN(pr.name)
          FROM party_temp_link_parties ptlp
          JOIN parties pr ON pr.id = ptlp.party_id AND pr.is_deleted = false
          WHERE ptlp.party_temp_link_id = pt.id
        ),
        p.name
      ) AS party_sort_name,
      (
        SELECT COUNT(*)::int
        FROM party_temp_link_parties ptlp
        WHERE ptlp.party_temp_link_id = pt.id
      ) AS party_count,
      (
        SELECT COUNT(*)::int
        FROM party_temp_link_items ptli
        WHERE ptli.party_temp_link_id = pt.id
      ) AS product_count
    FROM party_temp_link pt
    LEFT JOIN parties p ON pt.party_id = p.id AND p.is_deleted = false
    WHERE ${where}
    ORDER BY ${orderClause}
    LIMIT ${pm.i(limit)} OFFSET ${pm.i(offset)}
  `, pm.values);

  const nowMs = Date.now();
  const rows = tempLinks.map((row) => {
    const createdAt = row.created_at ? new Date(row.created_at) : null;
    const minutes = row.time_limit_minutes == null ? null : Number(row.time_limit_minutes);

    if (!createdAt || Number.isNaN(createdAt.getTime()) || minutes == null || !Number.isFinite(minutes)) {
      return { ...row, is_expired: false, expires_at: null };
    }

    const expiresAtMs = createdAt.getTime() + minutes * 60 * 1000;
    return {
      ...row,
      party_names: row.party_names || row.party_name,
      is_expired: nowMs >= expiresAtMs,
      expires_at: new Date(expiresAtMs).toISOString(),
    };
  });

  res.status(200).json(rows);
};
