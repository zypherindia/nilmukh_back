const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { IST_TZ, formatDateInIST, formatDateTimeInIST, formatTimeInISTNoSeconds } = require('@/utils/istDateRange');

async function mapRowsById(db, sql, ids) {
  if (!ids.length) return new Map();
  const rows = await db.queryAll(sql, [ids]);
  return new Map(rows.map((r) => [r.id, r]));
}

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().required(),
    date: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).required(), // YYYY-MM-DD
    reference_type: Joi.string().max(50).optional(),
    action: Joi.string().max(30).optional(),
    search: Joi.string().max(200).allow('').optional(),
    user_id: Schema.uuid().optional(),
    limit: Schema.pagination.limit(),
    offset: Schema.pagination.offset(),
  }),
};

exports.controller = async (req, res, next) => {
  const {
    store_id,
    date,
    reference_type,
    action,
    search,
    user_id,
    limit = 50,
    offset = 0,
  } = req.customQuery;

  const db = await Database.getConnection();
  try {
    const istDateCol = `(aal.created_at AT TIME ZONE '${IST_TZ}')::date`;

    let where = `aal.store_id = $store_id AND ${istDateCol} = $date::date`;
    if (reference_type) where += ` AND aal.reference_type = $reference_type`;
    if (action) where += ` AND aal.action = $action`;
    if (user_id) where += ` AND (aal.created_by = $user_id OR aal.updated_by = $user_id)`;
    if (search && String(search).trim()) {
      where += ` AND (
        aal.reference_label ILIKE $search
        OR aal.action ILIKE $search
        OR aal.reference_type ILIKE $search
        OR COALESCE(aal.summary->>'label', '') ILIKE $search
        OR COALESCE(aal.summary->>'extra', '') ILIKE $search
        OR COALESCE(aal.summary->>'serial', '') ILIKE $search
        OR COALESCE(u1.name, '') ILIKE $search
        OR COALESCE(u2.name, '') ILIKE $search
        OR aal.meta::text ILIKE $search
      )`;
    }

    const searchPattern = search && String(search).trim() ? `%${String(search).trim()}%` : null;

    const list = await db.namedQueryAll(
      `
        SELECT
          aal.*,
          u1.name AS created_by_name,
          u2.name AS updated_by_name
        FROM activity_audit_logs aal
        LEFT JOIN users u1 ON u1.id = aal.created_by
        LEFT JOIN users u2 ON u2.id = aal.updated_by
        WHERE ${where}
        ORDER BY aal.created_at DESC
        LIMIT $limit OFFSET $offset
      `,
      {
        store_id,
        date,
        reference_type,
        action,
        user_id,
        search: searchPattern,
        limit,
        offset,
      },
    );

    // Enrich: show proper info instead of UUIDs
    const inventoryRows = list.filter((r) => r.reference_type === 'inventory');
    const inventoryProductIds = [
      ...new Set(
        inventoryRows
          .map((r) => r?.meta?.product_id || r?.summary?.meta?.product_id)
          .filter(Boolean),
      ),
    ];
    const productsById = new Map();
    if (inventoryProductIds.length) {
      const products = await db.queryAll(
        `
          SELECT id, name, model, variant, slug
          FROM products
          WHERE id = ANY($1)
        `,
        [inventoryProductIds],
      );
      for (const p of products) productsById.set(p.id, p);
    }

    const partyRows = list.filter((r) => r.reference_type === 'party');
    const partyIds = [...new Set(partyRows.map((r) => r.reference_id).filter(Boolean))];
    const partiesById = new Map();
    if (partyIds.length) {
      const parties = await db.queryAll(
        `
          SELECT id, name, type, phone_number, code
          FROM parties
          WHERE id = ANY($1)
        `,
        [partyIds],
      );
      for (const p of parties) partiesById.set(p.id, p);
    }

    const stockTransferRows = list.filter((r) => r.reference_type === 'stock_transfer');
    const stockReceiveRows = list.filter((r) => r.reference_type === 'stock_receive');
    const stockTransferIds = [
      ...new Set([
        ...stockTransferRows.map((r) => r.reference_id),
        ...stockReceiveRows.map((r) => r.reference_id),
      ].filter(Boolean)),
    ];
    const stockTransfersById = new Map();
    if (stockTransferIds.length) {
      const transfers = await db.queryAll(
        `
          SELECT st.id, st.serial_number, st.status, st.remark,
                 rs.name AS receiver_store_name,
                 ss.name AS sender_store_name,
                 st.purchase_transaction_id
          FROM stock_transfers st
          LEFT JOIN stores rs ON rs.id = st.receiver_store_id
          LEFT JOIN stores ss ON ss.id = st.sender_store_id
          WHERE st.id = ANY($1)
        `,
        [stockTransferIds],
      );
      for (const t of transfers) stockTransfersById.set(t.id, t);
    }

    const transactionRows = list.filter((r) => r.reference_type === 'transaction');
    const transactionIds = [...new Set(transactionRows.map((r) => r.reference_id).filter(Boolean))];
    const transactionsById = new Map();
    if (transactionIds.length) {
      const transactions = await db.queryAll(
        `
          SELECT t.id, t.type, t.transaction_number AS serial_number, t.total AS total_amount, t.remark,
                 p.name AS party_name, p.type AS party_type
          FROM transactions t
          LEFT JOIN parties p ON p.id = t.party_id
          WHERE t.id = ANY($1) AND t.is_deleted = FALSE
        `,
        [transactionIds],
      );
      for (const t of transactions) transactionsById.set(t.id, t);
    }

    const orderRows = list.filter((r) => r.reference_type === 'order');
    const orderIds = [...new Set(orderRows.map((r) => r.reference_id).filter(Boolean))];
    const ordersById = orderIds.length
      ? await mapRowsById(db, 'SELECT id, order_number, status, remark FROM orders WHERE id = ANY($1)', orderIds)
      : new Map();

    const noteIds = [...new Set(list.filter((r) => r.reference_type === 'note').map((r) => r.reference_id).filter(Boolean))];
    const notesById = noteIds.length
      ? await mapRowsById(db, 'SELECT id, title, expenses, date FROM notes WHERE id = ANY($1)', noteIds)
      : new Map();

    const reminderIds = [...new Set(list.filter((r) => r.reference_type === 'reminder').map((r) => r.reference_id).filter(Boolean))];
    const remindersById = reminderIds.length
      ? await mapRowsById(db, 'SELECT id, title, note, remind_at FROM reminders WHERE id = ANY($1)', reminderIds)
      : new Map();

    const employeeRefIds = [
      ...list.filter((r) => r.reference_type === 'employee').map((r) => r.reference_id),
      ...list.filter((r) => r.reference_type === 'attendance').map(
        (r) => r?.meta?.employee_id || r?.summary?.meta?.employee_id,
      ),
    ].filter(Boolean);
    const employeeIds = [...new Set(employeeRefIds)];
    const employeesById = employeeIds.length
      ? await mapRowsById(db, 'SELECT id, name, phone_number, job_title FROM employees WHERE id = ANY($1)', employeeIds)
      : new Map();

    const expenseIds = [...new Set(list.filter((r) => r.reference_type === 'expense').map((r) => r.reference_id).filter(Boolean))];
    const expensesById = expenseIds.length
      ? await mapRowsById(
        db,
        `SELECT at.id, at.amount, at.type, at.category, at.description, at.date,
                a.name AS account_name
         FROM account_transactions at
         LEFT JOIN accounts a ON a.id = at.account_id
         WHERE at.id = ANY($1)`,
        expenseIds,
      )
      : new Map();

    const enriched = list.map((row) => {
      const out = { ...row };
      out.created_at_ist_date = formatDateInIST(row.created_at);
      out.created_at_ist_time = formatTimeInISTNoSeconds(row.created_at);
      out.created_at_ist_display = formatDateTimeInIST(row.created_at);
      const e = {};
      if (row.reference_type === 'inventory') {
        const pid = row?.meta?.product_id || row?.summary?.meta?.product_id || null;
        if (pid && productsById.has(pid)) e.product = productsById.get(pid);
      }
      if (row.reference_type === 'party') {
        if (row.reference_id && partiesById.has(row.reference_id)) e.party = partiesById.get(row.reference_id);
      }
      if (row.reference_type === 'stock_transfer') {
        if (row.reference_id && stockTransfersById.has(row.reference_id)) {
          e.stock_transfer = stockTransfersById.get(row.reference_id);
        }
      }
      if (row.reference_type === 'stock_receive') {
        if (row.reference_id && stockTransfersById.has(row.reference_id)) {
          e.stock_receive = stockTransfersById.get(row.reference_id);
        }
      }
      if (row.reference_type === 'transaction') {
        if (row.reference_id && transactionsById.has(row.reference_id)) {
          e.transaction = transactionsById.get(row.reference_id);
        }
      }
      if (row.reference_type === 'order') {
        if (row.reference_id && ordersById.has(row.reference_id)) {
          e.order = ordersById.get(row.reference_id);
        }
      }
      if (row.reference_type === 'note' && row.reference_id && notesById.has(row.reference_id)) {
        e.note = notesById.get(row.reference_id);
      }
      if (row.reference_type === 'reminder' && row.reference_id && remindersById.has(row.reference_id)) {
        e.reminder = remindersById.get(row.reference_id);
      }
      if (row.reference_type === 'employee' && row.reference_id && employeesById.has(row.reference_id)) {
        e.employee = employeesById.get(row.reference_id);
      }
      if (row.reference_type === 'attendance') {
        const eid = row?.meta?.employee_id || row?.summary?.meta?.employee_id;
        if (eid && employeesById.has(eid)) e.employee = employeesById.get(eid);
      }
      if (row.reference_type === 'expense' && row.reference_id && expensesById.has(row.reference_id)) {
        e.expense = expensesById.get(row.reference_id);
      }
      out.enriched = e;
      return out;
    });

    const count = await db.namedQueryOne(
      `
        SELECT COUNT(*)::int AS total
        FROM activity_audit_logs aal
        LEFT JOIN users u1 ON u1.id = aal.created_by
        LEFT JOIN users u2 ON u2.id = aal.updated_by
        WHERE ${where}
      `,
      {
        store_id,
        date,
        reference_type,
        action,
        user_id,
        search: searchPattern,
      },
    );

    res.status(200).json({ list: enriched, total: Number(count?.total || 0) });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};

