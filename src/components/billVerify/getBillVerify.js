const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { lineQty, isBillVerifyType } = require('./billVerify.service');
const { enrichProductsOldPrice } = require('@/components/transaction/transactionLinePrice');
const { excludeDeletedParty } = require('@/utils/partyActive');

exports.validationSchema = {
  params: Joi.object({
    transaction_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { transaction_id } = req.params;
  const db = await Database.getConnection();

  try {
    const bill = await db.queryOne(`
      SELECT
        t.id,
        t.store_id,
        t.transaction_number,
        t.type,
        t.date,
        t.sub_total,
        t.discount,
        t.cash_discount,
        t.tax,
        t.total,
        t.additional_charges,
        t.currency_rate,
        t.commission_amount,
        t.commission_party_id,
        t.bill_verified_at,
        t.bill_verified_by,
        t.bill_verify_mode,
        t.bill_verify_photo_url,
        t.party_id,
        p.name AS party_name
      FROM transactions t
      LEFT JOIN parties p ON p.id = t.party_id
      WHERE t.id = $1 AND t.is_deleted = FALSE
      ${excludeDeletedParty('t.party_id')}
    `, [transaction_id]);

    if (!bill) throw new ServerError('NOT_FOUND', 'Bill not found');
    if (!isBillVerifyType(bill.type)) {
      throw new ServerError('INVALID_DATA', 'This bill type cannot be verified');
    }

    req.user.permissionCheck(bill.store_id, 'bill.verify.read');

    const items = await db.queryAll(`
      SELECT
        ti.id,
        ti.product_id,
        p.name AS product_name,
        ti.box,
        ti.box_quantity,
        ti.total_quantity,
        ti.rate,
        ti.old_price,
        ti.line_serial,
        ti.discount,
        ti.total,
        ti.is_verified,
        ti.verified_boxes
      FROM transaction_items ti
      LEFT JOIN products p ON p.id = ti.product_id
      WHERE ti.transaction_id = $1
      ORDER BY ti.line_serial NULLS LAST, ti.rate, p.name ASC
    `, [transaction_id]);

    const mapped = items.map((row) => ({
      ...row,
      line_qty: lineQty(row.box, row.box_quantity),
    }));
    const enriched = await enrichProductsOldPrice(db, bill, mapped);

    res.status(200).json({
      ...bill,
      items: enriched,
    });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
