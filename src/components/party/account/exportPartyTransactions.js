const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { partyPerm } = require('@/utils/partyPermission');
const { loadActiveParty } = require('@/utils/partyActive');
const { PARTY_LEDGER_BILL_SQL } = require('@/components/billVerify/billVerify.service');
const XLSX = require('xlsx');
const PDFDocument = require('pdfkit');
const EXCEL_FILE_NAME = 'client-transactions.xlsx';
const PDF_FILE_NAME = 'client-transactions.pdf';
const DEFAULT_ROW_HEIGHT = 18;
const PDF_RECORDS_PER_PAGE = 40;
const PDF_PAGE_MARGIN = 20;
const PDF_COLUMNS = [
  { key: 'Sr. No.', label: 'Sr. No.', width: 0.05, align: 'center' },
  { key: 'Receipt No.', label: 'Receipt No.', width: 0.15, align: 'left' },
  { key: 'Date', label: 'Date', width: 0.10, align: 'center' },
  { key: 'Category', label: 'Category', width: 0.10, align: 'left' },
  { key: 'Account', label: 'Account', width: 0.10, align: 'left' },
  { key: 'Status', label: 'Status', width: 0.10, align: 'left' },
  { key: 'Source', label: 'Source', width: 0.10, align: 'left' },
  { key: 'Credit', label: 'Credit', width: 0.10, align: 'right' },
  { key: 'Debit', label: 'Debit', width: 0.10, align: 'right' },
  { key: 'Balance', label: 'Balance', width: 0.10, align: 'right' },
];
const EXCEL_COL_WIDTHS = [{ wch: 8 }, { wch: 20 }, { wch: 12 }, { wch: 15 }, { wch: 20 }, { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 12 }, { wch: 12 }, { wch: 25 }];

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    type: Joi.string().valid('credit', 'debit').optional(),
    category: Joi.string()
      .valid(
        'party_payment',
        'sale',
        'purchase',
        'sale_return',
        'purchase_return',
        'stock_send',
        'stock_receive',
        'purchase_commission',
      )
      .optional(),
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    store_id: Joi.string().uuid().optional(),
    format: Joi.string().valid('excel', 'pdf').required(),
  }),
};

const formatDate = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB');
};
const sumByKey = (rows, key) => rows.reduce((sum, row) => sum + Number(row[key] || 0), 0);
const chunkRows = (rows, size) => {
  const chunks = [];
  for (let i = 0; i < rows.length; i += size) chunks.push(rows.slice(i, i + size));
  return chunks;
};

const fetchTransactionsForExport = async (db, {
  party_id,
  type,
  category,
  from,
  to,
  store_id,
  user,
}) => {
  const party = await loadActiveParty(db, party_id);

  user.permissionCheck(party.store_id, partyPerm(party.type, 'read'));

  const pm = Database.parameter();
  pm.i(party_id);

  let whereClause = 'TRUE';
  if (type) whereClause += ` AND ptwcb.type = ${pm.i(type)}`;
  if (category) whereClause += ` AND ptwcb.category = ${pm.i(category)}`;
  if (from) whereClause += ` AND ptwcb.date >= ${pm.i(from.toISOString())}`;
  if (to) whereClause += ` AND ptwcb.date <= ${pm.i(to.toISOString())}`;

  return db.queryAll(`
    WITH
      party_transactions AS (
        SELECT
          id,
          'party_payment'::varchar as _type,
          account_id,
          serial_number,
          type,
          category,
          date,
          amount,
          description,
          created_at,
          created_by,
          associated_party_id as party_id,
          NULL::varchar as "from",
          NULL::varchar as status,
          NULL::uuid as chain_settlement_id,
          NULL::varchar as chain_type
        FROM account_transactions
        WHERE associated_party_id = $1
          AND category = 'party_payment'
          AND is_transaction_bunch IS NOT TRUE
        ${store_id ? `AND account_id IN (
            SELECT id FROM accounts WHERE store_id = ${pm.i(store_id)}
        )` : ''}

        UNION ALL

        SELECT
          id,
          'transaction'::varchar as _type,
          NULL::uuid as account_id,
          transaction_number as serial_number,
          (
            CASE
              WHEN type = 'sale' THEN 'debit'
              WHEN type = 'purchase' THEN 'credit'
              WHEN type = 'sale_return' THEN 'credit'
              WHEN type = 'purchase_return' THEN 'debit'
              WHEN type = 'stock_send' THEN 'debit'
              WHEN type = 'stock_receive' THEN 'credit'
            END
          ) as type,
          type as category,
          date,
          total as amount,
          remark as description,
          created_at,
          created_by,
          party_id,
          NULL::varchar as "from",
          NULL::varchar as status,
          NULL::uuid as chain_settlement_id,
          NULL::varchar as chain_type
        FROM transactions
        WHERE party_id = $1
          AND type IN (
            'sale',
            'purchase',
            'sale_return',
            'purchase_return',
            'stock_send',
            'stock_receive'
          )
          AND ${PARTY_LEDGER_BILL_SQL}
          AND is_transaction_bunch IS NOT TRUE
          ${store_id ? `AND store_id = ${pm.i(store_id)}` : ''}

        UNION ALL

        SELECT
          t.id,
          'purchase_commission'::varchar as _type,
          NULL::uuid as account_id,
          t.transaction_number::text as serial_number,
          'credit'::varchar as type,
          'purchase_commission'::varchar as category,
          t.date,
          t.commission_amount as amount,
          CONCAT(
            'Commission on purchase ',
            t.transaction_number,
            CASE WHEN sup.name IS NOT NULL THEN CONCAT(' (', sup.name, ')') ELSE '' END
          ) as description,
          t.created_at,
          t.created_by,
          t.commission_party_id as party_id,
          NULL::varchar as "from",
          NULL::varchar as status,
          NULL::uuid as chain_settlement_id,
          NULL::varchar as chain_type
        FROM transactions t
        LEFT JOIN parties sup ON sup.id = t.party_id
        WHERE t.commission_party_id = $1
          AND t.type = 'purchase'
          AND COALESCE(t.commission_amount, 0) > 0
          AND t.bill_verified_at IS NOT NULL
          AND t.is_transaction_bunch IS NOT TRUE
          ${store_id ? `AND t.store_id = ${pm.i(store_id)}` : ''}

        UNION ALL

        SELECT
          csl.id,
          'chain_settlement'::varchar as _type,
          NULL::uuid as account_id,
          cs.serial_number,
          csl.type,
          'chain_settlement'::varchar as category,
          cs.created_at as date,
          csl.amount as amount,
          cs.remark as description,
          cs.created_at,
          cs.created_by,
          csl.party_id,
          NULL::varchar as "from",
          cs.status as status,
          cs.id as chain_settlement_id,
          cs.chain_type::varchar as chain_type
        FROM chain_settlement_legs csl
        LEFT JOIN chain_settlements cs ON cs.id = csl.chain_settlement_id
        WHERE csl.party_id = $1
          AND csl.is_transaction_bunch IS NOT TRUE
        ${store_id ? `AND csl.store_id = ${pm.i(store_id)}` : ''}
      ),
      party_transactions_with_closing_balance AS (
        SELECT
          pt.id,
          pt._type,
          pt.account_id,
          pt.serial_number,
          pt.type,
          pt.category,
          pt.date,
          pt.amount,
          pt.description,
          pt.created_at,
          pt.created_by,
          pt."from",
          pt.status,
          pt.chain_settlement_id,
          pt.chain_type,
          (p.opening_balance + SUM(
            CASE
              WHEN pt.type = 'credit' THEN pt.amount
              WHEN pt.type = 'debit' THEN -pt.amount
            END
          ) OVER (ORDER BY pt.date ASC, pt.id DESC)) as closing_balance
        FROM party_transactions pt
        LEFT JOIN parties p ON p.id = pt.party_id
      )
    SELECT
      ptwcb.*,
      json_build_object(
        'id', a.id,
        'name', a.name
      ) as account
    FROM party_transactions_with_closing_balance ptwcb
    LEFT JOIN accounts a
      ON a.id = ptwcb.account_id
      AND ptwcb._type = 'party_payment'
    WHERE ${whereClause}
    ORDER BY date DESC, created_at DESC
  `, pm.values);
};

const getAccountYear = (date) => {
  const billDate = new Date(date);
  const month = billDate.getMonth();
  const year = billDate.getFullYear();
  return month < 3 ? year - 1 : year;
};

const formatBillNumber = (bill) => {
  const accountYear = getAccountYear(bill.date || bill.created_at);
  const serialNumber = bill.serial_number;
  switch (bill.category) {
    case 'purchase':
      return `PI/${accountYear}/${serialNumber}`;
    case 'purchase_return':
      return `PRI/${accountYear}/${serialNumber}`;
    case 'sale':
      return `SI/${accountYear}/${serialNumber}`;
    case 'sale_return':
      return `SRI/${accountYear}/${serialNumber}`;
    case 'stock_send':
      return `STR/${accountYear}/${serialNumber}`;
    case 'stock_receive':
      return `STR/${accountYear}/${serialNumber}`;
    case 'purchase_commission':
      return `Comm/PI/${accountYear}/${serialNumber}`;
    default:
      return serialNumber;
  }
};

const toExportRows = (transactions) => transactions.map((transaction, index) => {
  const isChainSettlement = transaction?._type === 'chain_settlement';
  const receiptNo = transaction._type === 'transaction' || transaction._type === 'purchase_commission'
    ? formatBillNumber(transaction)
    : `${transaction.serial_number}`;
  const rawCategory = isChainSettlement ? 'party_payment' : transaction.category;
  const categoryLabel = typeof rawCategory === 'string' && rawCategory.length > 0
    ? rawCategory.charAt(0).toUpperCase() + rawCategory.slice(1)
    : '-';
  const accountName = transaction?.account?.name
    || '-';

  return {
    'Sr. No.': index + 1,
    'Receipt No.': receiptNo,
    Date: formatDate(transaction.date),
    Category: categoryLabel,
    Account: accountName,
    Credit: transaction.type === 'credit' ? Number(transaction.amount || 0) : 0,
    Debit: transaction.type === 'debit' ? Number(transaction.amount || 0) : 0,
    Balance: Number(transaction.closing_balance || 0),
    Status: transaction.status || 'Accepted',
    Source: transaction.from || (isChainSettlement ? 'Payment' : 'Web'),
    Description: transaction.description || '-',
  };
});

const withSummaryRow = (rows) => {
  const totalCredit = sumByKey(rows, 'Credit');
  const totalDebit = sumByKey(rows, 'Debit');
  return [
    ...rows,
    {
      'Sr. No.': '',
      'Receipt No.': 'TOTAL SUMMARY',
      Date: '',
      Category: '',
      Account: '',
      Credit: totalCredit,
      Debit: totalDebit,
      Balance: '',
      Status: '',
      Source: '',
      Description: '',
    },
  ];
};

const formatPdfNumber = (value) => Number(value || 0).toLocaleString('en-IN');

const sendExcel = (res, rows) => {
  const worksheet = XLSX.utils.json_to_sheet(withSummaryRow(rows));
  worksheet['!cols'] = EXCEL_COL_WIDTHS;
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Transactions');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', `attachment; filename="${EXCEL_FILE_NAME}"`);
  res.status(200).send(buffer);
};

const drawCell = (doc, text, x, y, w, h, opts = {}) => {
  const { isHeader = false, align = 'left' } = opts;
  doc.rect(x, y, w, h).lineWidth(0.5).stroke('#000000');
  if (isHeader) {
    doc.save();
    doc.rect(x, y, w, h).fill('#2980b9');
    doc.restore();
    doc.font('Helvetica-Bold').fillColor('#ffffff');
  } else {
    doc.font('Helvetica').fillColor('#000000');
  }
  doc.fontSize(7).text(String(text ?? ''), x + 2, y + 4, {
    width: w - 4,
    height: h - 4,
    align,
    ellipsis: true,
  });
};

const sendPdf = (res, rows, filters = {}) => {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${PDF_FILE_NAME}"`);

  const doc = new PDFDocument({ margin: PDF_PAGE_MARGIN, size: 'A4' });
  doc.pipe(res);

  const pageWidth = doc.page.width - (PDF_PAGE_MARGIN * 2);
  const rowHeight = DEFAULT_ROW_HEIGHT;
  const chunks = chunkRows(rows, PDF_RECORDS_PER_PAGE);

  const totalCredit = sumByKey(rows, 'Credit');
  const totalDebit = sumByKey(rows, 'Debit');

  chunks.forEach((chunk, pageIndex) => {
    if (pageIndex > 0) doc.addPage();

    let y = 20;
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#000000').text('Transactions Report', 20, y, {
      width: pageWidth,
      align: 'center',
    });
    y += 24;

    doc.font('Helvetica').fontSize(9);
    if (filters.type) {
      doc.text(`Type: ${filters.type}`, 20, y);
      y += 12;
    }
    if (filters.category) {
      doc.text(`Category: ${filters.category}`, 20, y);
      y += 12;
    }
    if (filters.from && filters.to) {
      doc.text(`Date Range: ${formatDate(filters.from)} - ${formatDate(filters.to)}`, 20, y);
      y += 12;
    }

    y += 6;
    let x = PDF_PAGE_MARGIN;
    PDF_COLUMNS.forEach((column) => {
      const width = column.width * pageWidth;
      drawCell(doc, column.label, x, y, width, rowHeight, { isHeader: true, align: 'center' });
      x += width;
    });
    y += rowHeight;

    chunk.forEach((row) => {
      x = PDF_PAGE_MARGIN;
      PDF_COLUMNS.forEach((column) => {
        const width = column.width * pageWidth;
        const value = ['Credit', 'Debit', 'Balance'].includes(column.key)
          ? formatPdfNumber(row[column.key])
          : row[column.key];
        drawCell(doc, value, x, y, width, rowHeight, { align: column.align });
        x += width;
      });
      y += rowHeight;
    });

    const isLastPage = pageIndex === chunks.length - 1;
    if (isLastPage) {
      const summary = {
        'Sr. No.': '',
        'Receipt No.': 'TOTAL SUMMARY',
        Date: '',
        Category: '',
        Account: '',
        Status: '',
        Source: '',
        Credit: formatPdfNumber(totalCredit),
        Debit: formatPdfNumber(totalDebit),
        Balance: '',
      };

      x = PDF_PAGE_MARGIN;
      PDF_COLUMNS.forEach((column) => {
        const width = column.width * pageWidth;
        drawCell(doc, summary[column.key], x, y, width, rowHeight, {
          align: column.align,
        });
        x += width;
      });
    }
  });

  doc.end();
};

exports.controller = async (req, res, next) => {
  const db = await Database.getConnection();
  const { party_id } = req.params;
  const { format, type, category, from, to, store_id } = req.customQuery;

  try {
    const basePayload = {
      party_id,
      type,
      category,
      from,
      to,
      user: req.user,
    };
    let transactions = await fetchTransactionsForExport(db, { ...basePayload, store_id });
    if ((!transactions || transactions.length === 0) && store_id) {
      transactions = await fetchTransactionsForExport(db, { ...basePayload, store_id: undefined });
    }
    const rows = toExportRows(transactions);

    if (format === 'excel') {
      sendExcel(res, rows);
      return;
    }

    sendPdf(res, rows, { type, category, from, to });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
