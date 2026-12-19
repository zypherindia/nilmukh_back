const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { notifyActivity } = require('@/service/whatsappActivityNotify');
const { sendChainSettlementPhoto, PHOTO_CHAIN_TYPES } = require('./chainSettlementWhatsapp');

const { CHAIN_TYPES: chainTypes } = require('./chainTypes');

const ECOMMERCE_TRANSFER_MULTIPLIER = 10;

function resolveTransferAmounts(amount, payerStore, receiverStore) {
  const debitAmount = Number(amount) || 0;
  const payerEcom = Boolean(payerStore?.is_ecommarce);
  const receiverEcom = Boolean(receiverStore?.is_ecommarce);
  let creditAmount = debitAmount;
  let ecommerceMultiplier = 1;

  if (!payerEcom && receiverEcom) {
    creditAmount = debitAmount * ECOMMERCE_TRANSFER_MULTIPLIER;
    ecommerceMultiplier = ECOMMERCE_TRANSFER_MULTIPLIER;
  } else if (payerEcom && !receiverEcom) {
    creditAmount = Math.round((debitAmount / ECOMMERCE_TRANSFER_MULTIPLIER) * 100) / 100;
    ecommerceMultiplier = 0.1;
  }

  return { debitAmount, creditAmount, ecommerceMultiplier };
}

/** Attach amount_multiplier per leg: 1 (normal) or 0.1 (is_ecommarce). */
async function withLegMultipliers(db, legs) {
  const ids = [...new Set(legs.map((l) => l.store_id).filter(Boolean))];
  const mult = new Map();
  if (ids.length) {
    const rows = await db.queryAll(
      'SELECT id, is_ecommarce FROM stores WHERE id = ANY($1::uuid[])',
      [ids],
    );
    rows.forEach((r) => mult.set(r.id, r.is_ecommarce ? 0.1 : 1));
  }
  return legs.map((leg) => ({ ...leg, amount_multiplier: mult.get(leg.store_id) ?? 1 }));
}

async function getStoreById(db, storeId) {
  return db.queryOne('SELECT id, is_ecommarce FROM stores WHERE id = $1', [storeId]);
}

const photoUrlRequired = Joi.string().trim().uri().required();

const baseSchema = {
  chain_type: Joi.string().valid(...chainTypes).required(),
  amount: Joi.number().greater(0).required(),
  payer_party_id: Schema.uuid().required(),
  payer_store_id: Schema.uuid().required(),
  remark: Joi.string().allow('').max(1000).optional(),
};

const schemaMap = {
  customer_to_same_store_supplier: Joi.object({
    ...baseSchema,
    photo_url: photoUrlRequired,
    payee_party_id: Schema.uuid().required(),
    payee_store_id: Schema.uuid().optional(),
    receiver_store_id: Schema.uuid().optional(),
    receiver_account_id: Schema.uuid().optional(),
  }).custom((value, helpers) => {
    if (value.payer_party_id === value.payee_party_id) {
      return helpers.error('any.invalid');
    }
    if (value.payee_store_id && value.payee_store_id !== value.payer_store_id) {
      return helpers.message('payee_store_id must be same as payer_store_id');
    }
    return value;
  }),
  store_account_to_another_store_account: Joi.object({
    amount: Joi.number().greater(0).required(),
    payer_store_id: Schema.uuid().required(),
    payer_account_id: Schema.uuid().required(),
    receiver_store_id: Schema.uuid().required(),
    receiver_account_id: Schema.uuid().required(),
    payer_party_id: Schema.uuid().optional(),
    payee_party_id: Schema.uuid().optional(),
    payee_store_id: Schema.uuid().optional(),
    remark: Joi.string().allow('').max(1000).optional(),
    chain_type: Joi.string().valid('store_account_to_another_store_account').required(),
  }).custom((value, helpers) => {
    if (value.payer_store_id === value.receiver_store_id) {
      return helpers.message('receiver_store_id must be different from payer_store_id');
    }
    return value;
  }),
  customer_to_another_store_cash: Joi.object({
    ...baseSchema,
    receiver_store_id: Schema.uuid().required(),
    receiver_account_id: Schema.uuid().required(),
    payee_party_id: Schema.uuid().optional(),
    payee_store_id: Schema.uuid().optional(),
    angadiya_id: Schema.uuid().optional(),
  }).custom((value, helpers) => {
    if (value.payer_store_id === value.receiver_store_id) {
      return helpers.message('receiver_store_id must be different from payer_store_id');
    }
    return value;
  }),
  customer_to_another_store_supplier: Joi.object({
    ...baseSchema,
    photo_url: photoUrlRequired,
    receiver_store_id: Schema.uuid().required(),
    payee_party_id: Schema.uuid().required(),
    payee_store_id: Schema.uuid().required(),
    receiver_account_id: Schema.uuid().optional(),
  }).custom((value, helpers) => {
    if (value.payer_store_id === value.receiver_store_id) {
      return helpers.message('receiver_store_id must be different from payer_store_id');
    }
    if (value.payee_store_id !== value.receiver_store_id) {
      return helpers.message('payee_store_id must be same as receiver_store_id');
    }
    if (value.payer_party_id === value.payee_party_id) {
      return helpers.error('any.invalid');
    }
    return value;
  }),
  store_account_to_another_store_account_supplier: Joi.object({
    amount: Joi.number().greater(0).required(),
    payer_store_id: Schema.uuid().required(),
    payer_account_id: Schema.uuid().required(),
    receiver_store_id: Schema.uuid().required(),
    receiver_account_id: Schema.uuid().required(),
    payee_party_id: Schema.uuid().required(),
    payee_store_id: Schema.uuid().optional(),
    payer_party_id: Schema.uuid().optional(),
    remark: Joi.string().allow('').max(1000).optional(),
    chain_type: Joi.string().valid('store_account_to_another_store_account_supplier').required(),
  }).custom((value, helpers) => {
    if (value.payer_store_id === value.receiver_store_id) {
      return helpers.message('receiver_store_id must be different from payer_store_id');
    }
    if (value.payee_store_id && value.payee_store_id !== value.receiver_store_id) {
      return helpers.message('payee_store_id must be same as receiver_store_id');
    }
    return value;
  }),
};

exports.validationSchema = {
  body: Joi.object({
    chain_type: Joi.string().valid(...chainTypes).required(),
    amount: Joi.number().greater(0).required(),
    payer_party_id: Schema.uuid().allow(null).optional(),
    payer_store_id: Schema.uuid().required(),
    payer_account_id: Schema.uuid().allow(null).optional(),
    receiver_store_id: Schema.uuid().allow(null).optional(),
    receiver_account_id: Schema.uuid().allow(null).optional(),
    payee_party_id: Schema.uuid().allow(null).optional(),
    payee_store_id: Schema.uuid().allow(null).optional(),
    angadiya_id: Schema.uuid().allow(null).optional(),
    remark: Joi.string().allow('').max(1000).optional(),
    photo_url: Joi.string().trim().uri().optional(),
  }),
};

async function getPartyByIdAndStore(db, partyId, storeId) {
  return db.queryOne(`
    SELECT id, store_id, associated_store_id, type, name, balance
    FROM parties
    WHERE id = $1 AND store_id = $2
  `, [partyId, storeId]);
}

async function getInterStoreParty(db, storeId, associatedStoreId) {
  return db.queryOne(`
    SELECT id, store_id, associated_store_id, type, name, balance
    FROM parties
    WHERE store_id = $1 AND associated_store_id = $2 AND type = 'store'
  `, [storeId, associatedStoreId]);
}

async function updatePartyBalance(db, partyId, amountDelta) {
  await db.query(`
    UPDATE parties
    SET balance = balance + $1
    WHERE id = $2
  `, [amountDelta, partyId]);
}

async function increaseAccountBalance(db, accountId, amount) {
  await db.query(`
    UPDATE accounts
    SET balance = balance + $1
    WHERE id = $2
  `, [amount, accountId]);
}

async function decreaseAccountBalance(db, accountId, amount) {
  await db.query(`
    UPDATE accounts
    SET balance = balance - $1
    WHERE id = $2
  `, [amount, accountId]);
}

async function getStoreAccount(db, accountId, storeId) {
  return db.queryOne(`
    SELECT id, store_id, balance, name
    FROM accounts
    WHERE id = $1 AND store_id = $2
  `, [accountId, storeId]);
}

async function insertAccountTxn(db, {
  accountId, type, amount, remark, userId, meta, category = 'other', partyId = null,
}) {
  await db.query(`
    INSERT INTO account_transactions
      (account_id, type, date, category, amount, description, created_by, associated_party_id, meta)
    VALUES ($1, $2, NOW(), $3, $4, $5, $6, $7, $8::jsonb)
  `, [accountId, type, category, amount, remark, userId, partyId, JSON.stringify(meta)]);
}

async function insertLegs(db, legs) {
  const enrichedLegs = await withLegMultipliers(db, legs);
  const values = enrichedLegs
    .map((_, i) => {
      const b = i * 7;
      return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7})`;
    })
    .join(', ');

  const params = enrichedLegs.flatMap((leg) => [
    leg.chain_settlement_id,
    leg.store_id,
    leg.party_id,
    leg.amount,
    leg.type,
    leg.role,
    leg.amount_multiplier,
  ]);

  await db.query(`
    INSERT INTO chain_settlement_legs
      (chain_settlement_id, store_id, party_id, amount, type, role, amount_multiplier)
    VALUES ${values}
  `, params);
}

async function createHeader(db, data, userId) {
  return db.queryOne(`
    INSERT INTO chain_settlements
      (
        amount, chain_type, remark, created_by,
        payer_party_id, payer_store_id, receiver_store_id,
        receiver_account_id, payee_party_id, payee_store_id, photo_url
      )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    RETURNING *
  `, [
    data.amount,
    data.chain_type,
    data.remark || null,
    userId,
    data.payer_party_id,
    data.payer_store_id,
    data.receiver_store_id || null,
    data.receiver_account_id || null,
    data.payee_party_id || null,
    data.payee_store_id || null,
    data.photo_url || null,
  ]);
}

async function handleSameStoreSupplier(db, data, req) {
  const payer = await getPartyByIdAndStore(db, data.payer_party_id, data.payer_store_id);
  if (!payer || payer.type !== 'customer') throw new ServerError('NOT_FOUND', 'Payer party not found');

  const payee = await getPartyByIdAndStore(db, data.payee_party_id, data.payer_store_id);
  if (!payee || payee.type !== 'supplier') throw new ServerError('NOT_FOUND', 'Payee party not found');

  if (payer.id === payee.id) throw new ServerError('INVALID_DATA', 'Payer and payee cannot be same');
  req.user.permissionCheck(data.payer_store_id, 'store.account');

  await db.query('BEGIN');
  try {
    const settlement = await createHeader(db, {
      ...data,
      payee_store_id: data.payer_store_id,
    }, req.user.id);

    await insertLegs(db, [
      { chain_settlement_id: settlement.id, store_id: payer.store_id, party_id: payer.id, amount: data.amount, type: 'credit', role: 'payer' },
      { chain_settlement_id: settlement.id, store_id: payee.store_id, party_id: payee.id, amount: data.amount, type: 'debit', role: 'payee' },
    ]);

    await updatePartyBalance(db, payer.id, Number(data.amount)); // customer: negative -> toward zero
    await updatePartyBalance(db, payee.id, -Number(data.amount)); // supplier: positive -> toward zero

    await db.query('COMMIT');
    return settlement;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

/** Store account (sender) → store account (receiver) across stores. */
async function handleAccountToAnotherStore(db, data, req) {
  const senderAccount = await getStoreAccount(db, data.payer_account_id, data.payer_store_id);
  if (!senderAccount) throw new ServerError('NOT_FOUND', 'Sender account not found');

  const payerStore = await getStoreById(db, data.payer_store_id);
  const receiverStore = await getStoreById(db, data.receiver_store_id);
  if (!payerStore || !receiverStore) throw new ServerError('NOT_FOUND', 'Store not found');

  const { debitAmount, creditAmount, ecommerceMultiplier } = resolveTransferAmounts(
    data.amount,
    payerStore,
    receiverStore,
  );

  const interSender = await getInterStoreParty(db, data.payer_store_id, data.receiver_store_id);
  if (!interSender) throw new ServerError('NOT_FOUND', 'Receiver store party not found in payer store');

  const interReceiver = await getInterStoreParty(db, data.receiver_store_id, data.payer_store_id);
  if (!interReceiver) throw new ServerError('NOT_FOUND', 'Payer store party not found in receiver store');

  const receiverAccount = await getStoreAccount(db, data.receiver_account_id, data.receiver_store_id);
  if (!receiverAccount) throw new ServerError('NOT_FOUND', 'Receiver account not found');

  if (Number(senderAccount.balance) < debitAmount) {
    throw new ServerError('INVALID_DATA', 'Insufficient balance in sender account');
  }

  req.user.permissionCheck(data.payer_store_id, 'store.account');
  req.user.permissionCheck(data.receiver_store_id, 'store.account');

  const header = {
    ...data,
    payer_party_id: interSender.id,
    chain_type: 'store_account_to_another_store_account',
  };

  await db.query('BEGIN');
  try {
    const settlement = await createHeader(db, header, req.user.id);
    const meta = {
      chain_settlement_id: settlement.id,
      chain_type: settlement.chain_type,
      payer_account_id: senderAccount.id,
      receiver_account_id: receiverAccount.id,
      debit_amount: debitAmount,
      credit_amount: creditAmount,
      ecommerce_multiplier: ecommerceMultiplier,
    };
    const desc = data.remark || `Chain settlement #${settlement.serial_number}`;

    await insertLegs(db, [
      { chain_settlement_id: settlement.id, store_id: interSender.store_id, party_id: interSender.id, amount: debitAmount, type: 'debit', role: 'inter_sender' },
      { chain_settlement_id: settlement.id, store_id: interReceiver.store_id, party_id: interReceiver.id, amount: creditAmount, type: 'credit', role: 'inter_receiver' },
    ]);

    await insertAccountTxn(db, {
      accountId: senderAccount.id,
      type: 'debit',
      amount: debitAmount,
      remark: desc,
      userId: req.user.id,
      meta: { ...meta, leg: 'sender_account' },
    });
    await insertAccountTxn(db, {
      accountId: receiverAccount.id,
      type: 'credit',
      amount: creditAmount,
      remark: desc,
      userId: req.user.id,
      meta: { ...meta, leg: 'receiver_account' },
    });

    await decreaseAccountBalance(db, senderAccount.id, debitAmount);
    await increaseAccountBalance(db, receiverAccount.id, creditAmount);
    await updatePartyBalance(db, interSender.id, -debitAmount);
    await updatePartyBalance(db, interReceiver.id, creditAmount);

    await db.query('COMMIT');
    return settlement;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function handleAnotherStore(db, data, req) {
  const payer = await getPartyByIdAndStore(db, data.payer_party_id, data.payer_store_id);
  if (!payer || payer.type !== 'customer') throw new ServerError('NOT_FOUND', 'Payer party not found');

  const payerStore = await getStoreById(db, data.payer_store_id);
  const receiverStore = await getStoreById(db, data.receiver_store_id);
  if (!payerStore || !receiverStore) throw new ServerError('NOT_FOUND', 'Store not found');

  const { debitAmount, creditAmount, ecommerceMultiplier } = resolveTransferAmounts(
    data.amount,
    payerStore,
    receiverStore,
  );

  const interSender = await getInterStoreParty(db, data.payer_store_id, data.receiver_store_id);
  if (!interSender) throw new ServerError('NOT_FOUND', 'Receiver store party not found in payer store');

  const interReceiver = await getInterStoreParty(db, data.receiver_store_id, data.payer_store_id);
  if (!interReceiver) throw new ServerError('NOT_FOUND', 'Payer store party not found in receiver store');

  const receiverAccount = await db.queryOne(`
    SELECT id, store_id, balance, name
    FROM accounts
    WHERE id = $1 AND store_id = $2
  `, [data.receiver_account_id, data.receiver_store_id]);
  if (!receiverAccount) throw new ServerError('NOT_FOUND', 'Receiver account not found');

  req.user.permissionCheck(data.payer_store_id, 'store.account');
  req.user.permissionCheck(data.receiver_store_id, 'store.account');

  const meta = {
    chain_settlement_id: null, // Will be set after creation
    chain_type: data.chain_type,
    payer_party_id: payer.id,
    payer_store_id: payer.store_id,
    receiver_account_id: receiverAccount.id,
    receiver_store_id: receiverAccount.store_id,
    debit_amount: debitAmount,
    credit_amount: creditAmount,
    ecommerce_multiplier: ecommerceMultiplier,
  };

  if (data.angadiya_id) {
    meta.angadiya_id = data.angadiya_id;
  }

  await db.query('BEGIN');
  try {
    if (data.angadiya_id) {
      const ang = await db.queryOne(`SELECT status FROM angadiyas WHERE id = $1 FOR UPDATE`, [data.angadiya_id]);
      if (!ang || ang.status !== 'pending') {
        throw new ServerError('INVALID_ACTION', 'Angadiya not found or not pending');
      }
      await db.query(`UPDATE angadiyas SET status = 'completed', updated_by = $1, updated_at = NOW() WHERE id = $2`, [req.user.id, data.angadiya_id]);
    }

    const settlement = await createHeader(db, data, req.user.id);
    meta.chain_settlement_id = settlement.id;

    // Payer-store legs use debitAmount; receiver-store legs use creditAmount (ecom ×10 / ÷10).
    await insertLegs(db, [
      { chain_settlement_id: settlement.id, store_id: payer.store_id, party_id: payer.id, amount: debitAmount, type: 'credit', role: 'payer' },
      { chain_settlement_id: settlement.id, store_id: interSender.store_id, party_id: interSender.id, amount: debitAmount, type: 'debit', role: 'inter_sender' },
      { chain_settlement_id: settlement.id, store_id: interReceiver.store_id, party_id: interReceiver.id, amount: creditAmount, type: 'credit', role: 'inter_receiver' },
    ]);

    await db.query(`
      INSERT INTO account_transactions
        (account_id, type, date, category, amount, description, created_by, meta)
      VALUES (
        $1, 'credit', NOW(), 'other', $2, $3, $4, $5::jsonb
      )
    `, [
      receiverAccount.id,
      creditAmount,
      data.remark || `Chain settlement #${settlement.serial_number}`,
      req.user.id,
      JSON.stringify(meta),
    ]);

    await increaseAccountBalance(db, receiverAccount.id, creditAmount);
    await updatePartyBalance(db, payer.id, debitAmount); // customer: negative -> toward zero
    await updatePartyBalance(db, interSender.id, -debitAmount); // payable: positive -> toward zero
    await updatePartyBalance(db, interReceiver.id, creditAmount); // receivable: negative -> toward zero

    await db.query('COMMIT');
    return settlement;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

/** Sender store account → receiver store account → supplier at receiver store. */
async function handleStoreAccountToStoreAccountSupplier(db, data, req) {
  const senderAccount = await getStoreAccount(db, data.payer_account_id, data.payer_store_id);
  if (!senderAccount) throw new ServerError('NOT_FOUND', 'Sender account not found');

  const payerStore = await getStoreById(db, data.payer_store_id);
  const receiverStore = await getStoreById(db, data.receiver_store_id);
  if (!payerStore || !receiverStore) throw new ServerError('NOT_FOUND', 'Store not found');

  const { debitAmount, creditAmount, ecommerceMultiplier } = resolveTransferAmounts(
    data.amount,
    payerStore,
    receiverStore,
  );

  const receiverAccount = await getStoreAccount(db, data.receiver_account_id, data.receiver_store_id);
  if (!receiverAccount) throw new ServerError('NOT_FOUND', 'Receiver account not found');

  const interSender = await getInterStoreParty(db, data.payer_store_id, data.receiver_store_id);
  if (!interSender) throw new ServerError('NOT_FOUND', 'Receiver store party not found in payer store');

  const interReceiver = await getInterStoreParty(db, data.receiver_store_id, data.payer_store_id);
  if (!interReceiver) throw new ServerError('NOT_FOUND', 'Payer store party not found in receiver store');

  const payee = await getPartyByIdAndStore(db, data.payee_party_id, data.receiver_store_id);
  if (!payee || payee.type !== 'supplier') throw new ServerError('NOT_FOUND', 'Supplier not found at receiver store');

  if (Number(senderAccount.balance) < debitAmount) {
    throw new ServerError('INVALID_DATA', 'Insufficient balance in sender account');
  }

  req.user.permissionCheck(data.payer_store_id, 'store.account');
  req.user.permissionCheck(data.receiver_store_id, 'store.account');

  const payeeStoreId = data.receiver_store_id;
  const header = {
    ...data,
    payer_party_id: interSender.id,
    payee_store_id: payeeStoreId,
    chain_type: 'store_account_to_another_store_account_supplier',
  };

  await db.query('BEGIN');
  try {
    const settlement = await createHeader(db, header, req.user.id);
    const meta = {
      chain_settlement_id: settlement.id,
      chain_type: settlement.chain_type,
      payer_account_id: senderAccount.id,
      receiver_account_id: receiverAccount.id,
      payee_party_id: payee.id,
      debit_amount: debitAmount,
      credit_amount: creditAmount,
      ecommerce_multiplier: ecommerceMultiplier,
    };
    const desc = data.remark || `Chain settlement #${settlement.serial_number}`;

    await insertLegs(db, [
      { chain_settlement_id: settlement.id, store_id: interSender.store_id, party_id: interSender.id, amount: debitAmount, type: 'debit', role: 'inter_sender' },
      { chain_settlement_id: settlement.id, store_id: interReceiver.store_id, party_id: interReceiver.id, amount: creditAmount, type: 'credit', role: 'inter_receiver' },
      { chain_settlement_id: settlement.id, store_id: payee.store_id, party_id: payee.id, amount: creditAmount, type: 'debit', role: 'payee' },
    ]);

    await insertAccountTxn(db, {
      accountId: senderAccount.id,
      type: 'debit',
      amount: debitAmount,
      remark: desc,
      userId: req.user.id,
      meta: { ...meta, leg: 'sender_account' },
    });
    await insertAccountTxn(db, {
      accountId: receiverAccount.id,
      type: 'credit',
      amount: creditAmount,
      remark: desc,
      userId: req.user.id,
      meta: { ...meta, leg: 'receiver_account_in' },
    });
    await insertAccountTxn(db, {
      accountId: receiverAccount.id,
      type: 'debit',
      amount: creditAmount,
      remark: desc,
      userId: req.user.id,
      category: 'party_payment',
      partyId: payee.id,
      meta: { ...meta, leg: 'receiver_account_supplier_payment' },
    });

    await decreaseAccountBalance(db, senderAccount.id, debitAmount);
    await increaseAccountBalance(db, receiverAccount.id, creditAmount);
    await decreaseAccountBalance(db, receiverAccount.id, creditAmount);
    await updatePartyBalance(db, interSender.id, -debitAmount);
    await updatePartyBalance(db, interReceiver.id, creditAmount);
    await updatePartyBalance(db, payee.id, -creditAmount);

    await db.query('COMMIT');
    return settlement;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function handleAnotherStoreSupplier(db, data, req) {
  const payer = await getPartyByIdAndStore(db, data.payer_party_id, data.payer_store_id);
  if (!payer || payer.type !== 'customer') throw new ServerError('NOT_FOUND', 'Payer party not found');

  const payerStore = await getStoreById(db, data.payer_store_id);
  const receiverStore = await getStoreById(db, data.receiver_store_id);
  if (!payerStore || !receiverStore) throw new ServerError('NOT_FOUND', 'Store not found');

  const { debitAmount, creditAmount } = resolveTransferAmounts(
    data.amount,
    payerStore,
    receiverStore,
  );

  const interSender = await getInterStoreParty(db, data.payer_store_id, data.receiver_store_id);
  if (!interSender) throw new ServerError('NOT_FOUND', 'Receiver store party not found in payer store');

  const interReceiver = await getInterStoreParty(db, data.receiver_store_id, data.payer_store_id);
  if (!interReceiver) throw new ServerError('NOT_FOUND', 'Payer store party not found in receiver store');

  const payee = await getPartyByIdAndStore(db, data.payee_party_id, data.payee_store_id);
  if (!payee || payee.type !== 'supplier') throw new ServerError('NOT_FOUND', 'Payee party not found');

  req.user.permissionCheck(data.payer_store_id, 'store.account');
  req.user.permissionCheck(data.receiver_store_id, 'store.account');

  await db.query('BEGIN');
  try {
    const settlement = await createHeader(db, data, req.user.id);

    await insertLegs(db, [
      { chain_settlement_id: settlement.id, store_id: payer.store_id, party_id: payer.id, amount: debitAmount, type: 'credit', role: 'payer' },
      { chain_settlement_id: settlement.id, store_id: interSender.store_id, party_id: interSender.id, amount: debitAmount, type: 'debit', role: 'inter_sender' },
      { chain_settlement_id: settlement.id, store_id: interReceiver.store_id, party_id: interReceiver.id, amount: creditAmount, type: 'credit', role: 'inter_receiver' },
      { chain_settlement_id: settlement.id, store_id: payee.store_id, party_id: payee.id, amount: creditAmount, type: 'debit', role: 'payee' },
    ]);

    await updatePartyBalance(db, payer.id, debitAmount); // customer: negative -> toward zero
    await updatePartyBalance(db, interSender.id, -debitAmount); // payable: positive -> toward zero
    await updatePartyBalance(db, interReceiver.id, creditAmount); // receivable: negative -> toward zero
    await updatePartyBalance(db, payee.id, -creditAmount); // supplier: positive -> toward zero

    await db.query('COMMIT');
    return settlement;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function loadSavedSettlement(db, settlementId) {
  return db.queryOne(`
    SELECT *
    FROM chain_settlements
    WHERE id = $1
  `, [settlementId]);
}

/** After DB commit: share photo on WhatsApp only when store client is connected. */
async function shareSettlementPhotoAfterCreate(db, settlement) {
  if (!settlement?.id || !PHOTO_CHAIN_TYPES.includes(settlement.chain_type)) return false;
  return sendChainSettlementPhoto({ db, settlement });
}

function sanitizeChainSettlementBody(body) {
  const cleaned = { ...body };
  [
    'payer_party_id',
    'payer_account_id',
    'receiver_store_id',
    'receiver_account_id',
    'payee_party_id',
    'payee_store_id',
  ].forEach((key) => {
    if (cleaned[key] === '' || cleaned[key] == null) delete cleaned[key];
  });
  return cleaned;
}

exports.controller = async (req, res, next) => {
  const db = await Database.getConnection();
  try {
    const body = sanitizeChainSettlementBody(req.body);
    const schema = schemaMap[body.chain_type];
    if (!schema) {
      throw new ServerError(
        'INVALID_DATA',
        `Invalid chain type. Allowed: ${chainTypes.join(', ')}`,
      );
    }

    const { error, value } = schema.validate(body, { abortEarly: false });
    if (error) throw new ServerError('INVALID_DATA', error.details.map((d) => d.message).join(', '));

    let settlement;
    if (value.chain_type === 'customer_to_same_store_supplier') {
      settlement = await handleSameStoreSupplier(db, value, req);
    } else if (value.chain_type === 'store_account_to_another_store_account') {
      settlement = await handleAccountToAnotherStore(db, value, req);
    } else if (value.chain_type === 'customer_to_another_store_cash') {
      settlement = await handleAnotherStore(db, value, req);
    } else if (value.chain_type === 'store_account_to_another_store_account_supplier') {
      settlement = await handleStoreAccountToStoreAccountSupplier(db, value, req);
    } else {
      settlement = await handleAnotherStoreSupplier(db, value, req);
    }

    const saved = await loadSavedSettlement(db, settlement.id);

    notifyActivity({
      storeId: settlement.payer_store_id,
      module: 'chain_settlement',
      action: 'create',
      actorUserId: req.user.id,
      entityId: settlement.id,
      summary: {
        label: settlement.chain_type,
        serial: saved?.serial_number ?? settlement.serial_number,
        amount: settlement.amount,
      },
    }).catch(() => { });

    const whatsapp_sent = await shareSettlementPhotoAfterCreate(db, saved || settlement);

    res.status(201).json({ ...(saved || settlement), whatsapp_sent });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
