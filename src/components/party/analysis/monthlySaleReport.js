const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { checkParty } = require('@/utils/partyPermission');

const SORT = {
  month: 'month_start',
  sale_amount: 'sale_amount',
  sale_return: 'sale_return',
  payment_amount: 'payment_amount',
  net_balance: 'net_balance',
  sale_bills: 'sale_bills',
  payment_count: 'payment_count',
};

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    sort_by: Joi.string().valid(...Object.keys(SORT)).default('month'),
    sort_order: Joi.string().valid('asc', 'desc').default('desc'),
  }),
};

exports.controller = async (req, res, next) => {
  const { party_id } = req.params;
  const { from, to, sort_by, sort_order } = req.customQuery;

  const db = await Database.getConnection();

  try {
    const party = await db.queryOne(
      'SELECT store_id, type FROM parties WHERE id = $1',
      [party_id],
    );
    if (!party) throw new ServerError('NOT_FOUND', 'Party not found');

    checkParty(req, party.store_id, party.type, 'analytics');

    const pm = Database.parameter();
    pm.i(party_id);

    let saleWhere = `
      WHERE t.party_id = $1
        AND t.type IN ('sale', 'sale_return')
        AND t.is_deleted = FALSE
    `;
    let payWhere = `
      WHERE at.associated_party_id = $1
        AND at.category = 'party_payment'
    `;

    if (from) {
      saleWhere += ` AND t.date >= ${pm.i(from.toISOString())}`;
      payWhere += ` AND at.date >= ${pm.i(from.toISOString())}`;
    }
    if (to) {
      saleWhere += ` AND t.date <= ${pm.i(to.toISOString())}`;
      payWhere += ` AND at.date <= ${pm.i(to.toISOString())}`;
    }

    const sortCol = SORT[sort_by] || SORT.month;
    const sortDir = sort_order === 'asc' ? 'ASC' : 'DESC';

    const rows = await db.queryAll(
      `
        WITH sales_monthly AS (
          SELECT
            date_trunc('month', t.date) AS month_start,
            SUM(CASE WHEN t.type = 'sale' THEN t.total ELSE 0 END) AS gross_sale,
            SUM(CASE WHEN t.type = 'sale_return' THEN t.total ELSE 0 END) AS sale_return,
            SUM(CASE WHEN t.type = 'sale' THEN t.total ELSE -t.total END) AS sale_amount,
            COUNT(*) FILTER (WHERE t.type = 'sale') AS sale_bills,
            COUNT(*) FILTER (WHERE t.type = 'sale_return') AS return_bills
          FROM transactions t
          ${saleWhere}
          GROUP BY date_trunc('month', t.date)
        ),
        payments_monthly AS (
          SELECT
            date_trunc('month', at.date) AS month_start,
            SUM(at.amount) AS payment_amount,
            COUNT(*) AS payment_count
          FROM account_transactions at
          ${payWhere}
          GROUP BY date_trunc('month', at.date)
        ),
        combined AS (
          SELECT
            COALESCE(s.month_start, p.month_start) AS month_start,
            ROUND(COALESCE(s.gross_sale, 0)::numeric, 2) AS gross_sale,
            ROUND(COALESCE(s.sale_return, 0)::numeric, 2) AS sale_return,
            ROUND(COALESCE(s.sale_amount, 0)::numeric, 2) AS sale_amount,
            COALESCE(s.sale_bills, 0)::int AS sale_bills,
            COALESCE(s.return_bills, 0)::int AS return_bills,
            ROUND(COALESCE(p.payment_amount, 0)::numeric, 2) AS payment_amount,
            COALESCE(p.payment_count, 0)::int AS payment_count,
            ROUND(
              (COALESCE(s.sale_amount, 0) - COALESCE(p.payment_amount, 0))::numeric,
              2
            ) AS net_balance
          FROM sales_monthly s
          FULL OUTER JOIN payments_monthly p ON s.month_start = p.month_start
        )
        SELECT
          to_char(month_start, 'YYYY-MM') AS month_key,
          month_start,
          gross_sale,
          sale_return,
          sale_amount,
          sale_bills,
          return_bills,
          payment_amount,
          payment_count,
          net_balance
        FROM combined
        WHERE month_start IS NOT NULL
        ORDER BY ${sortCol} ${sortDir}, month_start DESC
      `,
      pm.values,
    );

    res.status(200).json(rows);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
