const BILL_VERIFY_TYPES = ['sale', 'purchase', 'sale_return', 'purchase_return'];

const BILL_VERIFY_MODE = {
  SCANNED: 'scanned',
  DIRECT: 'direct',
};

/** Default scanned; direct only when finish-all verify is used. */
function resolveBillVerifyMode(finishAll) {
  return finishAll ? BILL_VERIFY_MODE.DIRECT : BILL_VERIFY_MODE.SCANNED;
}

function inferLegacyBillVerifyMode({ bill_verify_photo_url, item_count, verified_count }) {
  if (bill_verify_photo_url) return BILL_VERIFY_MODE.SCANNED;
  const total = Number(item_count) || 0;
  const verified = Number(verified_count) || 0;
  if (total > 0 && verified === total && !bill_verify_photo_url) {
    return BILL_VERIFY_MODE.DIRECT;
  }
  return BILL_VERIFY_MODE.SCANNED;
}

function lineQty(box, boxQuantity) {
  return (Number(box) || 0) * (Number(boxQuantity) || 0);
}

function lineTotal(rate, discount, box, boxQuantity) {
  const qty = lineQty(box, boxQuantity);
  const r = Number(rate) || 0;
  const d = Number(discount) || 0;
  return ((r - (r * d) / 100) * qty);
}

const { calcBillTotal } = require('@/utils/billTotalCalc');

function billTotalFromSubtotal(
  subTotal,
  discount,
  cashDiscount,
  tax,
  additionalCharges = [],
  type = 'sale',
  currencyRate = 1,
  commissionAmount = 0,
) {
  return calcBillTotal(type, {
    subTotal,
    discount,
    cash_discount: cashDiscount,
    tax,
    additional_charges: additionalCharges,
    currency_rate: currencyRate,
    commission_amount: commissionAmount,
  });
}

function isBillVerifyType(type) {
  return BILL_VERIFY_TYPES.includes(type);
}

/** Party ledger SQL: bill-verify types only after verify; others unchanged. */
const PARTY_LEDGER_BILL_SQL = `(
  type NOT IN ('sale', 'purchase', 'sale_return', 'purchase_return')
  OR bill_verified_at IS NOT NULL
)`;

function partyBalanceDeltas(bill) {
  const total = Number(bill.total) || 0;
  const commission = Number(bill.commission_amount) || 0;
  const rows = [];

  switch (bill.type) {
    case 'sale':
      rows.push({ partyId: bill.party_id, amount: -total });
      break;
    case 'purchase':
      rows.push({ partyId: bill.party_id, amount: total });
      if (bill.commission_party_id && commission > 0) {
        rows.push({ partyId: bill.commission_party_id, amount: commission });
      }
      break;
    case 'sale_return':
      rows.push({ partyId: bill.party_id, amount: total });
      break;
    case 'purchase_return':
      rows.push({ partyId: bill.party_id, amount: -total });
      break;
    default:
      break;
  }

  return rows;
}

async function applyPartyLedgerForBill(db, bill) {
  for (const { partyId, amount } of partyBalanceDeltas(bill)) {
    if (!partyId || amount === 0) continue;
    await db.query(
      'UPDATE parties SET balance = balance + $1 WHERE id = $2',
      [amount, partyId],
    );
  }
}

function skipPartyBalanceOnSave(type, billVerifiedAt) {
  return isBillVerifyType(type) && !billVerifiedAt;
}

/** Mark every line scanned + recalc totals in one UPDATE (no per-item loop). */
async function verifyAllBillItems(db, transactionId) {
  await db.query(`
    UPDATE transaction_items
    SET
      verified_boxes = COALESCE(box, 0),
      is_verified = COALESCE(box, 0) > 0,
      total = (
        (COALESCE(rate, 0) - (COALESCE(rate, 0) * COALESCE(discount, 0) / 100))
        * GREATEST(COALESCE(NULLIF(box, 0), 0) * COALESCE(NULLIF(box_quantity, 0), 1), 0)
      )
    WHERE transaction_id = $1
  `, [transactionId]);
}

module.exports = {
  BILL_VERIFY_TYPES,
  BILL_VERIFY_MODE,
  resolveBillVerifyMode,
  inferLegacyBillVerifyMode,
  PARTY_LEDGER_BILL_SQL,
  lineQty,
  lineTotal,
  billTotalFromSubtotal,
  isBillVerifyType,
  partyBalanceDeltas,
  applyPartyLedgerForBill,
  skipPartyBalanceOnSave,
  verifyAllBillItems,
};
