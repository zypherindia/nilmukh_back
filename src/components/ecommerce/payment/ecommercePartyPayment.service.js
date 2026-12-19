const ServerError = require('@/utils/serverError');
const { updatePartyPendingAmount } = require('@/components/party/creditCheck');

const ENTRY_TYPE = 'ecommerce_order_payment';

async function recordEcommerceOrderPaymentCredit(db, {
  storeId,
  partyId,
  orderId,
  orderNumber,
  amount,
}) {
  const creditAmount = Number(amount) || 0;
  if (!orderId || !partyId || creditAmount <= 0) return null;

  const orderIdText = String(orderId);

  await db.query('SELECT id FROM parties WHERE id = $1 FOR UPDATE', [partyId]);

  const existing = await db.queryOne(
    `
      SELECT id, amount
      FROM account_transactions
      WHERE category = 'party_payment'
        AND associated_party_id = $1
        AND meta->>'order_id' = $2
      LIMIT 1
      FOR UPDATE
    `,
    [partyId, orderIdText],
  );

  if (existing) {
    updatePartyPendingAmount(partyId).catch(() => {});
    return existing;
  }

  const store = await db.queryOne(
    'SELECT primary_account_id FROM stores WHERE id = $1',
    [storeId],
  );
  if (!store?.primary_account_id) {
    throw new ServerError('ERROR', 'Store primary account is not configured for ecommerce payments');
  }

  const description = `Ecommerce online payment — Order ${orderNumber || orderIdText}`;

  const paymentTxn = await db.queryOne(
    `
      INSERT INTO account_transactions (
        account_id, type, date, category, amount, description,
        associated_party_id, meta
      )
      VALUES ($1, 'credit', NOW(), 'party_payment', $2, $3, $4, $5::jsonb)
      RETURNING id
    `,
    [
      store.primary_account_id,
      creditAmount,
      description,
      partyId,
      JSON.stringify({
        entry_type: ENTRY_TYPE,
        order_id: orderIdText,
        order_number: orderNumber || null,
      }),
    ],
  );

  await db.query(
    'UPDATE accounts SET balance = balance + $1 WHERE id = $2',
    [creditAmount, store.primary_account_id],
  );

  await db.query(
    'UPDATE parties SET balance = balance + $1 WHERE id = $2',
    [creditAmount, partyId],
  );

  updatePartyPendingAmount(partyId).catch(() => {});

  return paymentTxn;
}

module.exports = {
  ENTRY_TYPE,
  recordEcommerceOrderPaymentCredit,
};
