/** Snapshot + write helpers for supplier_transaction_history (same shape as transaction_history). */

function normalizeItemForHistory(item) {
  return {
    product_id: item.product_id,
    id: item.product_id,
    barcode_id: item.barcode_id || null,
    box: Number(item.quantity) || 0,
    box_quantity: Number(item.box_quantity) || 0,
    total_quantity: Number(item.total_quantity) || 0,
    rate: Number(item.price) || 0,
    old_price: item.old_price != null ? Number(item.old_price) : null,
    discount: Number(item.discount) || 0,
    total: Number(item.total) || 0,
    remark: item.remark || '',
    meta: item.meta || null,
  };
}

async function loadSnapshot(db, supplierTransactionId) {
  const transaction = await db.queryOne(
    'SELECT * FROM supplier_transactions WHERE id = $1',
    [supplierTransactionId],
  );
  const items = await db.queryAll(
    `SELECT * FROM supplier_transaction_items
     WHERE transaction_id = $1
     ORDER BY product_id ASC`,
    [supplierTransactionId],
  );

  return {
    transaction,
    items: items.map(normalizeItemForHistory),
  };
}

async function recordSupplierTransactionHistory(db, {
  supplier_transaction_id,
  old_data,
  new_data,
  created_by,
}) {
  if (!created_by || !supplier_transaction_id) return;

  await db.query(
    `INSERT INTO supplier_transaction_history (
      supplier_transaction_id, old_data, new_data, created_by
    ) VALUES ($1, $2, $3, $4)`,
    [supplier_transaction_id, old_data, new_data, created_by],
  );
}

module.exports = {
  loadSnapshot,
  recordSupplierTransactionHistory,
  normalizeItemForHistory,
};
