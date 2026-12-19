const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { applyPartyLedgerForBill, verifyAllBillItems, resolveBillVerifyMode } = require('./billVerify.service');
const { calcBillTotal } = require('@/utils/billTotalCalc');
const { loadActiveParty } = require('@/utils/partyActive');

exports.validationSchema = {
  params: Joi.object({
    transaction_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    verify_photo_url: Joi.when('finish_all', {
      is: true,
      then: Joi.string().trim().uri().allow('', null).optional(),
      otherwise: Joi.string().trim().uri().required(),
    }),
    finish_all: Joi.boolean().optional().default(false),
  }),
};

exports.controller = async (req, res, next) => {
  const { transaction_id } = req.params;
  const { verify_photo_url, finish_all: finishAll } = req.body;
  const db = await Database.getConnection();

  try {
    const bill = await db.queryOne(`
      SELECT
        id, store_id, type, party_id, commission_party_id, commission_amount,
        bill_verified_at, discount, cash_discount, tax,
        additional_charges, currency_rate
      FROM transactions
      WHERE id = $1 AND is_deleted = FALSE
    `, [transaction_id]);

    if (!bill) throw new ServerError('NOT_FOUND', 'Bill not found');

    await loadActiveParty(db, bill.party_id);
    if (bill.commission_party_id) await loadActiveParty(db, bill.commission_party_id);

    if (bill.bill_verified_at) {
      throw new ServerError('INVALID_DATA', 'Bill is already verified');
    }

    req.user.permissionCheck(bill.store_id, 'bill.verify.update');

    if (finishAll) {
      req.user.permissionCheck(bill.store_id, 'bill.verify.direct');
    }

    const photoUrl = finishAll ? (verify_photo_url || null) : verify_photo_url;

    await db.query('BEGIN');

    if (finishAll) {
      await verifyAllBillItems(db, transaction_id);
    }

    const counts = await db.queryOne(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE is_verified)::int AS verified
      FROM transaction_items
      WHERE transaction_id = $1
    `, [transaction_id]);

    if (!counts.total) throw new ServerError('INVALID_DATA', 'Bill has no items');
    if (counts.verified < counts.total) {
      throw new ServerError('INVALID_DATA', 'Verify all products before completing');
    }

    const sumRow = await db.queryOne(
      'SELECT COALESCE(SUM(total), 0)::numeric AS sub_total FROM transaction_items WHERE transaction_id = $1',
      [transaction_id],
    );
    const subTotal = Number(sumRow.sub_total) || 0;
    const total = calcBillTotal(bill.type, {
      subTotal,
      discount: bill.discount,
      cash_discount: bill.cash_discount,
      tax: bill.tax,
      additional_charges: bill.additional_charges || [],
      currency_rate: bill.currency_rate,
      commission_amount: bill.commission_amount,
    });

    const updated = await db.queryOne(`
      UPDATE transactions
      SET
        sub_total = $1,
        total = $2,
        bill_verified_at = NOW(),
        bill_verified_by = $3,
        bill_verify_photo_url = $5,
        bill_verify_mode = $6,
        updated_at = NOW(),
        updated_by = $3
      WHERE id = $4
      RETURNING *
    `, [subTotal, total, req.user.id, transaction_id, photoUrl, resolveBillVerifyMode(finishAll)]);

    await applyPartyLedgerForBill(db, updated);
    await db.query('COMMIT');

    res.status(200).json({
      id: updated.id,
      transaction_number: updated.transaction_number,
      bill_verified_at: updated.bill_verified_at,
      bill_verify_photo_url: updated.bill_verify_photo_url,
      bill_verify_mode: updated.bill_verify_mode,
      sub_total: updated.sub_total,
      total: updated.total,
    });
  } catch (error) {
    try { await db.query('ROLLBACK'); } catch (_) { /* ignore */ }
    next(error);
  } finally {
    db.release();
  }
};
