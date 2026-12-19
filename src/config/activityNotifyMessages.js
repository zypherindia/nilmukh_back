const MODULE_LABEL = {
  transaction: 'Bill',
  account: 'Account',
  account_transaction: 'Account entry',
  order: 'Order',
  inventory: 'Inventory',
  party: 'Party',
  stock_transfer: 'Stock transfer',
  stock_receive: 'Stock receive',
  chain_settlement: 'JV settlement',
  purchase_request: 'Purchase request',
};

const ACTION_LABEL = { create: 'created', update: 'updated', delete: 'deleted', complete: 'completed' };

const fmtAmount = (n) => (n == null || n === '' ? '' : `₹${Number(n).toLocaleString('en-IN')}`);

const fmtTime = () => new Date().toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const titleCaseKey = (key) => String(key || '')
  .replace(/_/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .replace(/\b\w/g, (c) => c.toUpperCase());

const fmtValue = (key, value) => {
  if (value == null || value === '') return '';
  if (key === 'amount' || key.endsWith('_amount') || key.endsWith('_total')) return fmtAmount(value);
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try { return JSON.stringify(value); } catch { return String(value); }
};

function buildMessage({ storeName, module, action, summary = {}, actorName }) {
  const mod = MODULE_LABEL[module] || module;
  const act = ACTION_LABEL[action] || action;
  const lines = [];

  // Header
  lines.push('SADHNA ALERT');
  lines.push(`Store: ${storeName || '-'}`);
  lines.push(`Event: ${mod} ${act}`);
  if (actorName) lines.push(`By: ${actorName}`);
  lines.push(`Time: ${fmtTime()}`);

  // Key fields (kept near top)
  const serialLabelByModule = {
    transaction: 'Bill No',
    order: 'Order No',
    stock_transfer: 'Stock No',
    stock_receive: 'Stock No',
    chain_settlement: 'JV No',
    purchase_request: 'PR No',
    account_transaction: 'Entry No',
  };
  const serialLabel = serialLabelByModule[module] || `${mod} No`;

  const labelLabelByModule = {
    order: 'Status',
  };
  const labelLabel = labelLabelByModule[module] || 'Name';

  lines.push('');
  if (summary.serial) lines.push(`${serialLabel}: #${summary.serial}`);
  if (summary.label) lines.push(`${labelLabel}: ${String(summary.label)}`);
  if (summary.amount != null) lines.push(`Amount: ${fmtAmount(summary.amount)}`);

  // All summary details (including unknown/new keys)
  const ignoreKeys = new Set(['serial', 'label', 'amount']);
  const entries = Object.entries(summary || {}).filter(([k, v]) => !ignoreKeys.has(k) && v != null && v !== '');
  if (entries.length) {
    lines.push('');
    lines.push('Details:');
    for (const [k, v] of entries) {
      const val = fmtValue(k, v);
      if (!val) continue;
      lines.push(`- ${titleCaseKey(k)}: ${val}`);
    }
  }

  // Hard cap to avoid WhatsApp message length issues
  return lines.join('\n').trim().slice(0, 900);
}

module.exports = { buildMessage };
