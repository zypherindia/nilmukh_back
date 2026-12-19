const ServerError = require('@/utils/serverError');

async function loadPurchaseRequest(db, purchaseRequestId) {
  const bill = await db.queryOne(
    `SELECT id, store_id, status, purchanse_transaction_id, serial_number
     FROM supplier_transactions WHERE id = $1`,
    [purchaseRequestId],
  );
  if (!bill) throw new ServerError('NOT_FOUND', 'Purchase request not found');
  return bill;
}

function assertPurchaseRequestApproved(bill, message) {
  if (bill.status !== 'approved' || !bill.purchanse_transaction_id) {
    throw new ServerError('ERROR', message);
  }
}

async function loadLinkedPurchaseTransaction(db, bill) {
  const purchaseTransaction = await db.queryOne(
    'SELECT id, store_id, type FROM transactions WHERE id = $1 AND is_deleted = FALSE',
    [bill.purchanse_transaction_id],
  );
  if (!purchaseTransaction) throw new ServerError('NOT_FOUND', 'Purchase transaction not found');
  if (purchaseTransaction.type !== 'purchase') {
    throw new ServerError('ERROR', 'Linked transaction is not a purchase bill');
  }
  if (purchaseTransaction.store_id !== bill.store_id) {
    throw new ServerError('ERROR', 'Purchase transaction store mismatch');
  }
  return purchaseTransaction;
}

async function loadApprovedPurchaseRequest(db, purchaseRequestId, message) {
  const bill = await loadPurchaseRequest(db, purchaseRequestId);
  assertPurchaseRequestApproved(bill, message);
  return bill;
}

module.exports = {
  loadPurchaseRequest,
  assertPurchaseRequestApproved,
  loadLinkedPurchaseTransaction,
  loadApprovedPurchaseRequest,
};
