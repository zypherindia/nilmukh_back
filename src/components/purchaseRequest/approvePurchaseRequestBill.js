const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { notifyActivity } = require('@/service/whatsappActivityNotify');
const {
  loadSnapshot,
  recordSupplierTransactionHistory,
} = require('@/components/purchaseRequest/supplierTransactionHistory.service');

// Approve/Reject Purchase Request Bill

exports.validationSchema = {
  params: Joi.object({
    purchase_request_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    status: Joi.string().valid('approved', 'rejected').required(),
    purchanse_transaction_id: Schema.uuid().when('status', {
      is: 'approved',
      then: Joi.required(),
      otherwise: Joi.optional().allow(null),
    }),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { purchase_request_id } = req.params;
  const { status, purchanse_transaction_id } = req.body;

  const bill = await db.queryOne(
    'SELECT id, store_id, status FROM supplier_transactions WHERE id = $1',
    [purchase_request_id],
  );
  if (!bill) throw new ServerError('NOT_FOUND', 'Purchase request bill not found');

  req.user.permissionCheck(bill.store_id, 'transaction.update');

  const oldSnapshot = await loadSnapshot(db, purchase_request_id);

  if (status === 'approved') {
    const purchaseTransaction = await db.queryOne(
      `SELECT id, type, store_id
       FROM transactions
       WHERE id = $1`,
      [purchanse_transaction_id],
    );

    if (!purchaseTransaction) throw new ServerError('NOT_FOUND', 'Purchase transaction not found');
    if (purchaseTransaction.type !== 'purchase') {
      throw new ServerError('ERROR', 'Only purchase transaction can be linked');
    }
    if (purchaseTransaction.store_id !== bill.store_id) {
      throw new ServerError('ERROR', 'Purchase transaction store mismatch');
    }
  }

  let updatedBill;
  if (status === 'approved') {
    updatedBill = await db.queryOne(
      `UPDATE supplier_transactions
       SET
        status = $2,
        purchanse_transaction_id = $3,
        updated_by = $4,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [purchase_request_id, status, purchanse_transaction_id, req.user.id],
    );
  } else {
    updatedBill = await db.queryOne(
      `UPDATE supplier_transactions
       SET
        status = $2,
        purchanse_transaction_id = NULL,
        updated_by = $3,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [purchase_request_id, status, req.user.id],
    );
  }

  const newSnapshot = await loadSnapshot(db, purchase_request_id);
  await recordSupplierTransactionHistory(db, {
    supplier_transaction_id: purchase_request_id,
    old_data: oldSnapshot,
    new_data: newSnapshot,
    created_by: req.user.id,
  });

  notifyActivity({
    storeId: bill.store_id,
    module: 'purchase_request',
    action: 'update',
    actorUserId: req.user.id,
    entityId: purchase_request_id,
    summary: { label: `PR ${status}`, extra: updatedBill?.serial_number || '' },
  }).catch(() => {});

  return res.status(200).json(updatedBill);
};
