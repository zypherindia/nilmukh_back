const ServerError = require('@/utils/serverError');

function normalizeType(name) {
  let type = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_?charges?$/g, '')
    .replace(/^_+|_+$/g, '');
  return type || 'other';
}

function displayName(name, type) {
  const raw = String(name || '').trim();
  if (raw) return raw.slice(0, 100);
  return String(type || 'other')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .slice(0, 100);
}

function sanitizeCharges(charges) {
  if (!Array.isArray(charges)) return [];
  const merged = new Map();
  for (const item of charges) {
    const name = String(item?.name || '').trim();
    const amount = Number(item?.amount);
    if (!name || !Number.isFinite(amount) || amount <= 0) continue;

    // Tax → put as GST ledger entry (type + name)
    const isTax = normalizeType(name) === 'tax' || /^tax$/i.test(name);
    const type = isTax ? 'gst' : normalizeType(name);
    const label = isTax ? 'GST' : displayName(name, type);

    const prev = merged.get(type);
    if (prev) prev.amount += amount;
    else merged.set(type, { type, name: label, amount });
  }
  return [...merged.values()];
}

async function ensureCharge(db, storeId, type, name) {
  return db.queryOne(
    `
      INSERT INTO additional_charges (store_id, type, name, amount)
      VALUES ($1, $2, $3, 0)
      ON CONFLICT (store_id, type) DO UPDATE
        SET name = COALESCE(NULLIF(EXCLUDED.name, ''), additional_charges.name),
            updated_at = NOW()
      RETURNING id, store_id, type, name, amount
    `,
    [storeId, type, displayName(name, type)],
  );
}

async function applyEntry(db, {
  storeId,
  chargeId,
  chargeType,
  entryType,
  amount,
  source,
  transactionId = null,
  remark = null,
  userId = null,
}) {
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) {
    throw new ServerError('INVALID_DATA', 'Amount must be greater than 0');
  }
  if (!['credit', 'debit'].includes(entryType)) {
    throw new ServerError('INVALID_DATA', 'Invalid entry type');
  }

  const updated = await db.queryOne(
    `
      UPDATE additional_charges
      SET amount = amount + $2, updated_at = NOW()
      WHERE id = $1 AND store_id = $3
      RETURNING id, amount
    `,
    [chargeId, entryType === 'credit' ? amt : -amt, storeId],
  );
  if (!updated) throw new ServerError('NOT_FOUND', 'Additional charge not found');

  await db.query(
    `
      INSERT INTO additional_charge_logs (
        store_id, additional_charge_id, transaction_id,
        entry_type, amount, charge_type, source, remark, created_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    `,
    [storeId, chargeId, transactionId, entryType, amt, chargeType, source, remark, userId],
  );

  return updated;
}

async function getBillChargeNets(db, storeId, transactionId) {
  return db.queryAll(
    `
      SELECT
        additional_charge_id,
        charge_type,
        SUM(CASE WHEN entry_type = 'credit' THEN amount ELSE -amount END)::numeric AS net
      FROM additional_charge_logs
      WHERE store_id = $1
        AND transaction_id = $2
        AND source IN ('transaction', 'reversal')
      GROUP BY additional_charge_id, charge_type
      HAVING SUM(CASE WHEN entry_type = 'credit' THEN amount ELSE -amount END) <> 0
    `,
    [storeId, transactionId],
  );
}

async function reverseNet(db, {
  storeId,
  transactionId,
  row,
  userId = null,
  remark = 'Bill update/delete reversal',
}) {
  const net = Number(row.net);
  if (!Number.isFinite(net) || net === 0) return;
  await applyEntry(db, {
    storeId,
    chargeId: row.additional_charge_id,
    chargeType: row.charge_type,
    entryType: net > 0 ? 'debit' : 'credit',
    amount: Math.abs(net),
    source: 'reversal',
    transactionId,
    remark,
    userId,
  });
}

async function reverseForBill(db, { storeId, transactionId, userId = null }) {
  if (!storeId || !transactionId) return;
  const nets = await getBillChargeNets(db, storeId, transactionId);
  for (const row of nets) {
    await reverseNet(db, { storeId, transactionId, row, userId });
  }
}

async function postCredit(db, {
  storeId,
  transactionId,
  charge,
  userId = null,
}) {
  const master = await ensureCharge(db, storeId, charge.type, charge.name);
  await applyEntry(db, {
    storeId,
    chargeId: master.id,
    chargeType: charge.type,
    entryType: 'credit',
    amount: charge.amount,
    source: 'transaction',
    transactionId,
    remark: `Bill charge: ${charge.name}`,
    userId,
  });
}

function sameAmount(a, b) {
  return Math.round(Number(a) * 100) === Math.round(Number(b) * 100);
}

async function syncBillCharges(db, {
  storeId,
  transactionId,
  billType,
  charges,
  tax = null,
  userId = null,
}) {
  if (!storeId || !transactionId) return;

  const desired = String(billType || '').trim()
    ? sanitizeCharges(charges)
    : [];

  // Bill tax field → also put GST additional-charge entry
  const taxAmt = Number(tax);
  if (Number.isFinite(taxAmt) && taxAmt > 0) {
    const existingGst = desired.find((c) => c.type === 'gst');
    if (existingGst) existingGst.amount += taxAmt;
    else desired.push({ type: 'gst', name: 'GST', amount: taxAmt });
  }

  const pending = new Map(desired.map((c) => [c.type, c]));
  const nets = await getBillChargeNets(db, storeId, transactionId);

  for (const row of nets) {
    const net = Number(row.net);
    if (!Number.isFinite(net) || net === 0) continue;

    const next = pending.get(row.charge_type);
    if (next && net > 0 && sameAmount(net, next.amount)) {
      pending.delete(row.charge_type);
      continue;
    }

    await reverseNet(db, { storeId, transactionId, row, userId });
  }

  for (const charge of pending.values()) {
    await postCredit(db, { storeId, transactionId, charge, userId });
  }
}

async function settle(db, {
  storeId,
  chargeId,
  amount,
  remark = null,
  userId = null,
}) {
  const charge = await db.queryOne(
    `
      SELECT id, store_id, type, name, amount
      FROM additional_charges
      WHERE id = $1 AND store_id = $2
    `,
    [chargeId, storeId],
  );
  if (!charge) throw new ServerError('NOT_FOUND', 'Additional charge not found');

  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) {
    throw new ServerError('INVALID_DATA', 'Settle amount must be greater than 0');
  }

  await applyEntry(db, {
    storeId,
    chargeId: charge.id,
    chargeType: charge.type,
    entryType: 'debit',
    amount: amt,
    source: 'manual',
    remark: remark || 'Manual settle',
    userId,
  });

  return db.queryOne(
    `
      SELECT id, store_id, type, name, amount, created_at, updated_at
      FROM additional_charges
      WHERE id = $1
    `,
    [chargeId],
  );
}

module.exports = {
  reverseForBill,
  syncBillCharges,
  settle,
};
