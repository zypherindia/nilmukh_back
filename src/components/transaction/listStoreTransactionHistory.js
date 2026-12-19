const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { IST_TZ, toIstCalendarDate, formatDateInIST, formatDateTimeInIST, formatTimeInISTNoSeconds } = require('@/utils/istDateRange');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    from: Joi.date().iso().required(),
    to: Joi.date().iso().required(),
    log_source: Joi.string().valid('bill', 'purchase_request').optional(),
    bill_type: Joi.string().max(50).optional(),
    search: Joi.string().max(200).allow('').optional(),
    limit: Schema.pagination.limit(),
    offset: Schema.pagination.offset(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const {
    from,
    to,
    log_source,
    bill_type,
    search,
    limit = 50,
    offset = 0,
  } = req.customQuery;

  const db = await Database.getConnection();
  const pm = Database.parameter();

  try {
    req.user.permissionCheck(store_id, 'transaction.read');

    const fromDay = toIstCalendarDate(from);
    const toDay = toIstCalendarDate(to);

    let where = '1=1';
    if (log_source) where += ` AND log_source = ${pm.i(log_source)}`;
    if (bill_type) where += ` AND bill_type = ${pm.i(bill_type)}`;
    if (search && String(search).trim()) {
      const pattern = `%${String(search).trim()}%`;
      where += ` AND (
        transaction_number ILIKE ${pm.i(pattern)}
        OR party_name ILIKE ${pm.i(pattern)}
        OR COALESCE(created_by->>'name', '') ILIKE ${pm.i(pattern)}
      )`;
    }

    const rows = await db.queryAll(
      `
      WITH combined AS (
        SELECT
          th.id,
          th.bill_id,
          th.created_at,
          'bill'::text AS log_source,
          t.type AS bill_type,
          t.transaction_number::text AS transaction_number,
          t.date AS bill_date,
          p.name AS party_name,
          CASE WHEN th.created_by IS NULL THEN NULL ELSE
            json_build_object(
              'id', u.id,
              'name', u.name,
              'phone_number', u.phone_number
            )
          END AS created_by
        FROM transaction_history th
        JOIN transactions t ON t.id = th.bill_id AND t.is_deleted = FALSE
        LEFT JOIN parties p ON p.id = t.party_id
        LEFT JOIN users u ON u.id = th.created_by
        WHERE t.store_id = ${pm.i(store_id)}
          AND (th.created_at AT TIME ZONE '${IST_TZ}')::date >= ${pm.i(fromDay)}::date
          AND (th.created_at AT TIME ZONE '${IST_TZ}')::date <= ${pm.i(toDay)}::date

        UNION ALL

        SELECT
          sth.id,
          sth.supplier_transaction_id AS bill_id,
          sth.created_at,
          'purchase_request'::text AS log_source,
          st.type AS bill_type,
          st.serial_number::text AS transaction_number,
          COALESCE(st.date, st.created_at) AS bill_date,
          p.name AS party_name,
          CASE WHEN sth.created_by IS NULL THEN NULL ELSE
            json_build_object(
              'id', u.id,
              'name', u.name,
              'phone_number', u.phone_number
            )
          END AS created_by
        FROM supplier_transaction_history sth
        JOIN supplier_transactions st ON st.id = sth.supplier_transaction_id
        LEFT JOIN parties p ON p.id = st.party_id
        LEFT JOIN users u ON u.id = sth.created_by
        WHERE st.store_id = ${pm.i(store_id)}
          AND (sth.created_at AT TIME ZONE '${IST_TZ}')::date >= ${pm.i(fromDay)}::date
          AND (sth.created_at AT TIME ZONE '${IST_TZ}')::date <= ${pm.i(toDay)}::date
      ),
      filtered AS (
        SELECT * FROM combined WHERE ${where}
      )
      SELECT
        *,
        COUNT(*) OVER() AS pagination_total_count
      FROM filtered
      ORDER BY created_at DESC
      OFFSET ${pm.i(offset)}
      LIMIT ${pm.i(limit)}
      `,
      pm.values,
    );

    const formattedRows = rows.map((row) => ({
      ...row,
      created_at_ist_date: formatDateInIST(row.created_at),
      created_at_ist_time: formatTimeInISTNoSeconds(row.created_at),
      created_at_ist_display: formatDateTimeInIST(row.created_at),
    }));

    res.status(200).json(formattedRows);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
