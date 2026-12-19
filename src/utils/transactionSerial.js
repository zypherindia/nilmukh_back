const ECOMMERCE_BILL_TYPES = new Set([
  'sale',
  'sale_return',
  'purchase',
  'purchase_return',
]);

async function isEcommerceStore(db, storeId) {
  const store = await db.queryOne(
    'SELECT COALESCE(is_ecommarce, false) AS is_ecommarce FROM stores WHERE id = $1',
    [storeId],
  );
  return Boolean(store?.is_ecommarce);
}

/** Store-wise counter (ecommerce sale/purchase/order). */
async function allocateStoreSerialNumber(db, storeId, type) {
  if (!storeId || !type) return null;

  await db.query(
    `
      INSERT INTO store_serial_numbers (store_id, type, serial_number)
      VALUES ($1, $2, '0')
      ON CONFLICT (store_id, type) WHERE store_id IS NOT NULL DO NOTHING
    `,
    [storeId, type],
  );

  const row = await db.queryOne(
    `
      UPDATE store_serial_numbers
      SET
        serial_number = (serial_number::bigint + 1)::text,
        updated_at = CURRENT_TIMESTAMP
      WHERE store_id = $1
        AND type = $2
      RETURNING serial_number::bigint AS next
    `,
    [storeId, type],
  );

  return Number(row?.next) || 1;
}

/** Global counter (stock transfer, chain settlement) — store_id is NULL. */
async function allocateGlobalSerialNumber(db, type) {
  if (!type) return null;

  await db.query(
    `
      INSERT INTO store_serial_numbers (store_id, type, serial_number)
      VALUES (NULL, $1, '0')
      ON CONFLICT (type) WHERE store_id IS NULL DO NOTHING
    `,
    [type],
  );

  const row = await db.queryOne(
    `
      UPDATE store_serial_numbers
      SET
        serial_number = (serial_number::bigint + 1)::text,
        updated_at = CURRENT_TIMESTAMP
      WHERE store_id IS NULL
        AND type = $1
      RETURNING serial_number::bigint AS next
    `,
    [type],
  );

  return Number(row?.next) || 1;
}

/** Ecommerce sale/purchase bills only. */
async function allocateEcommerceSerial(db, storeId, type) {
  if (!storeId || !type) return null;
  if (!ECOMMERCE_BILL_TYPES.has(type)) return null;
  if (!(await isEcommerceStore(db, storeId))) return null;
  return allocateStoreSerialNumber(db, storeId, type);
}

function calendarYearIST(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
  }).formatToParts(date instanceof Date ? date : new Date(date));
  return Number(parts.find((p) => p.type === 'year')?.value) || new Date().getFullYear();
}

function formatYearSerial(prefix, seq, date = new Date()) {
  return `${prefix}/${calendarYearIST(date)}/${seq}`;
}

async function allocateStockTransferSerial(db, date = new Date()) {
  const next = await allocateGlobalSerialNumber(db, 'stock_transfer');
  return formatYearSerial('ST', next, date);
}

async function allocateChainSettlementSerial(db, date = new Date()) {
  const next = await allocateGlobalSerialNumber(db, 'chain_settlement');
  return formatYearSerial('CS', next, date);
}

/** Store-wise order number. Split suffix orders e.g. 1124.1 are handled separately. */
async function allocateOrderNumber(db, storeId) {
  if (!storeId) return null;
  const next = await allocateStoreSerialNumber(db, storeId, 'order');
  return String(next);
}

function formatBillSerial(bill, { isEcommerce = false } = {}) {
  const ecom = Boolean(
    isEcommerce || bill?.is_ecommarce || bill?.store?.is_ecommarce,
  );
  const serial = bill?.serial_number ?? bill?.transaction_number;
  if (ecom && serial != null && serial !== '') return String(serial);
  return null;
}

module.exports = {
  isEcommerceStore,
  allocateStoreSerialNumber,
  allocateGlobalSerialNumber,
  allocateEcommerceSerial,
  allocateStockTransferSerial,
  allocateChainSettlementSerial,
  allocateOrderNumber,
  formatYearSerial,
  formatBillSerial,
};
