const { parseMessageWhatsappNos } = require('@/config/whatsappNotifyPhones');

const normalizePhone = (phone) => String(phone || '').replace(/\D/g, '').slice(-10);

function uniqueRecipients(rows) {
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const key = normalizePhone(row.phone_number);
    if (!key || key.length < 10 || seen.has(key)) continue;
    seen.add(key);
    out.push({ ...row, phone_number: key });
  }
  return out;
}

/** Global env numbers (all stores) + this store's phone_number only. */
async function getRecipients(db, storeId) {
  const globalPhones = parseMessageWhatsappNos().map((phone) => ({
    id: null,
    phone_number: phone,
    name: 'Admin',
    scope: 'global',
  }));

  const store = await db.queryOne(
    'SELECT phone_number, name FROM stores WHERE id = $1',
    [storeId],
  );

  const storePhones = store?.phone_number
    ? [{
      id: null,
      phone_number: store.phone_number,
      name: store.name || 'Store',
      scope: 'store',
    }]
    : [];

  return uniqueRecipients([...globalPhones, ...storePhones]);
}

module.exports = { getRecipients };
