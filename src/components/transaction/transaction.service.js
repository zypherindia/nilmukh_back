const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { allocateEcommerceSerial } = require('@/utils/transactionSerial');
const FifoRateCalculateService = require('@/components/transaction/fiforatecalculate.service');
const { assertBoxInventory } = require('@/components/barcode/inventoryBoxQty');
const AttechedPriceService = require('@/components/transaction/attechedprice.service');
const {
  fetchPartyProductPrices,
  catalogRateForType,
  resolveStoredOldPrice,
} = require('@/components/transaction/transactionLinePrice');
const { assignLineSerials } = require('@/components/transaction/billLineSerial');
const { skipPartyBalanceOnSave } = require('@/components/billVerify/billVerify.service');
const { assertCanCreateSaleBill } = require('@/components/party/partyDue.service');
const { calcBillTotal } = require('@/utils/billTotalCalc');
const {
  syncBillCharges,
  reverseForBill,
} = require('@/components/additionalCharge/additionalCharge.service');

let nanoidModulePromise;

async function generateNanoId(length = 8) {
  if (!nanoidModulePromise) {
    nanoidModulePromise = import('nanoid');
  }
  const { nanoid } = await nanoidModulePromise;
  return nanoid(length);
}

function lineTotalQuantity(item) {
  const box = Number(item.box) || 0;
  const boxQty = Number(item.box_quantity) || 0;
  if (boxQty === 0 && box > 0) return box;
  return box * boxQty;
}

function mergeBillDateOnUpdate(existingDate, incomingDate) {
  if (incomingDate == null || incomingDate === '') return existingDate;
  const incoming = new Date(incomingDate);
  if (Number.isNaN(incoming.getTime())) return existingDate;
  const isDateOnly = typeof incomingDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(incomingDate.trim());
  if (!isDateOnly) return incoming;
  const existing = existingDate ? new Date(existingDate) : null;
  if (!existing || Number.isNaN(existing.getTime())) return incoming;
  existing.setFullYear(incoming.getFullYear(), incoming.getMonth(), incoming.getDate());
  return existing;
}


function normalizeProductLines(products) {
  return products.map((p) => ({
    id: p.id,
    barcode_id: p.barcode_id || null,
    box: Number(p.box),
    box_quantity: Number(p.box_quantity),
    rate: Number(p.rate),
    discount: Number(p.discount) || 0,
    remark: p.remark || '',
    amount_multiplier: Number(p.amount_multiplier) > 0 ? Number(p.amount_multiplier) : 1,
  }));
}

/** Purchase bills: keep foreign/main rate on lines — do not bake currency into rate. */
function applyPurchaseInrRates(lines, type, _currencyRate) {
  return lines;
}

async function assertValidBarcodes(db, lines) {
  for (const line of lines) {
    if (!line.barcode_id) continue;
    const row = await db.queryOne(
      'SELECT id FROM barcodes WHERE id = $1 AND product_id = $2',
      [line.barcode_id, line.id],
    );
    if (!row) throw new ServerError('INVALID_DATA', 'Barcode does not match product');
  }
}

function stockCheckQuantity(item) {
  const box = Number(item.box) || 0;
  const boxQty = Number(item.box_quantity) || 0;
  const totalQty = Number(item.total_quantity) || 0;
  if (box > 0) return box * (boxQty > 0 ? boxQty : 1);
  if (totalQty > 0) return totalQty;
  return boxQty > 0 ? boxQty : 1;
}

/** sale / purchase_return / stock_send cut stock on save; sale_order cuts stock on approve only. */
function deductsStock(type) {
  return ['sale', 'purchase_return', 'stock_send'].includes(type);
}

function isSaleOrder(type) {
  return type === 'sale_order';
}

/** Validate stock availability (create/edit) without deducting until approve. */
function checksStock(type) {
  return deductsStock(type) || isSaleOrder(type);
}

function affectsSaleBalance(type) {
  return type === 'sale';
}

// #region Inventory Check ===========================
function inventoryCheck(dbProducts, normalizedLines) {
  dbProducts.forEach((dbProduct) => {
    const sameItems = normalizedLines.filter((p) => p.id === dbProduct.id);
    if (sameItems.length === 0) throw new ServerError('NOT_FOUND', 'Product not found');

    const checkQuantity = sameItems.reduce((acc, item) => acc + stockCheckQuantity(item), 0);

    if (checkQuantity > dbProduct.stock) {
      throw new ServerError('ERROR', `Product '${dbProduct.name}' out of stock. You requested ${checkQuantity} but only ${dbProduct.stock} is available`, {
        message: `Product '${dbProduct.name}' out of stock. You requested ${checkQuantity} but only ${dbProduct.stock} is available`,
        product: {
          id: dbProduct.id,
          name: dbProduct.name,
          stock: dbProduct.stock,
          requested_quantity: checkQuantity,
        },
      });
    }
  });
}

// #region Insert Transaction Items ===========================
async function insertTransactionItems(db, transaction_id, transactionItems) {
  const pm = Database.parameter();

  const transactionItemsValues = transactionItems.map((item) => `(
    ${pm.i(transaction_id)},
    ${pm.i(item.product_id)},
    ${pm.i(item.barcode_id)},
    ${pm.i(item.box)}::numeric,
    ${pm.i(item.box_quantity)}::numeric,
    ${pm.i(item.total_quantity)}::numeric,
    ${pm.i(item.rate)}::numeric,
    ${pm.i(item.discount)}::numeric,
    ${pm.i(item.total)}::numeric,
    ${pm.i(item.purchase_fifo_rate)}::numeric,
    ${pm.i(item.old_price)}::numeric,
    ${pm.i(item.line_serial)}::integer,
    ${pm.i(item.remark)},
    ${pm.i(item.amount_multiplier ?? 1)}::numeric
  )`);

  await db.queryAll(`
    INSERT INTO transaction_items (
      transaction_id, product_id, barcode_id,
      box, box_quantity, total_quantity,
      rate, discount, total, purchase_fifo_rate, old_price, line_serial, remark,
      amount_multiplier
    )
    VALUES ${transactionItemsValues.join(',')}
  `, pm.values);
}

// #region Add Party Balance ===========================
async function addPartyBalance(db, party_id, amount) {
  await db.query('UPDATE parties SET balance = balance + $1 WHERE id = $2', [amount, party_id]);
}

// #region Calculate Transaction Items ===========================
function productsForFifoCalc(normalizedLines) {
  return normalizedLines.map((l) => ({
    id: l.id,
    rate: l.rate,
    discount: l.discount,
    box: l.box,
    box_quantity: l.box_quantity,
    total_quantity: lineTotalQuantity(l),
  }));
}

function billDiscountOpts(discount, cash_discount) {
  return {
    discount: Number(discount) || 0,
    cash_discount: Number(cash_discount) || 0,
  };
}

function buildTransactionItems(normalizedLines, dbProducts, type, partyPriceMap = new Map(), fifoCalc = null, fifoLookupProducts = null) {
  const fifoRows = fifoLookupProducts || dbProducts;
  return normalizedLines.map((line, index) => {
    const dbp = dbProducts.find((d) => d.id === line.id);
    const fifoDbp = fifoRows.find((d) => d.id === line.id);
    const totalQty = lineTotalQuantity(line);
    const gross = totalQty * line.rate;
    const total = gross - (gross * line.discount / 100);
    const purchaseFifoRate = type === 'purchase'
      ? (fifoCalc?.perLine[index]?.fifoRate ?? line.rate)
      : Number(fifoDbp?.purchase_fifo_rate ?? fifoDbp?.purchase_price ?? 0);
    const partyPrice = partyPriceMap.get(line.id);
    const referencePrice = partyPrice != null ? partyPrice : catalogRateForType(dbp, type);
    const old_price = resolveStoredOldPrice(line.rate, line.old_price, referencePrice);

    return {
      product_id: line.id,
      barcode_id: line.barcode_id,
      box: line.box,
      box_quantity: line.box_quantity,
      total_quantity: totalQty,
      rate: line.rate,
      discount: line.discount,
      total,
      purchase_fifo_rate: purchaseFifoRate,
      old_price,
      remark: line.remark,
      amount_multiplier: Number(line.amount_multiplier) > 0 ? Number(line.amount_multiplier) : 1,
    };
  });
}

// #region Inventory in for Transaction ===========================
async function inventoryInForTransaction(db, transaction_id) {
  await db.query(`
      WITH aggregated_items AS (
        SELECT
          ti.product_id,
          SUM(COALESCE(NULLIF(ti.box, 0), 0)) AS stock_boxes_change,
          SUM(
            COALESCE(
              NULLIF(ti.total_quantity, 0),
              COALESCE(NULLIF(ti.box, 0), 0) * COALESCE(NULLIF(ti.box_quantity, 0), 1),
              0
            )
          ) AS stock_qty_change
        FROM transaction_items ti
        WHERE ti.transaction_id = $1
        GROUP BY ti.product_id
      ),
      tx AS (
        SELECT store_id, type
        FROM transactions
        WHERE id = $1
      )
      UPDATE inventories i
      SET
        stock_boxes = i.stock_boxes + ai.stock_boxes_change,
        stock = i.stock + ai.stock_qty_change,
        max_quantity = CASE
          WHEN tx.type = 'purchase' THEN
            GREATEST(
              COALESCE(i.max_quantity, i.stock),
              i.stock + ai.stock_qty_change
            )
          ELSE i.max_quantity
        END
      FROM aggregated_items ai
      JOIN tx ON true
      WHERE i.store_id = tx.store_id
        AND i.product_id = ai.product_id
    `, [transaction_id]);

  await db.query(`
      WITH aggregated_items AS (
        SELECT
          ti.product_id,
          SUM(COALESCE(NULLIF(ti.box, 0), 0)) AS stock_boxes_change,
          SUM(
            COALESCE(
              NULLIF(ti.total_quantity, 0),
              COALESCE(NULLIF(ti.box, 0), 0) * COALESCE(NULLIF(ti.box_quantity, 0), 1),
              0
            )
          ) AS stock_qty_change
        FROM transaction_items ti
        WHERE ti.transaction_id = $1
        GROUP BY ti.product_id
      ),
      tx AS (
        SELECT store_id, type
        FROM transactions
        WHERE id = $1
      )
      INSERT INTO inventories (store_id, product_id, stock_boxes, stock, max_quantity)
      SELECT
        tx.store_id,
        ai.product_id,
        ai.stock_boxes_change,
        ai.stock_qty_change,
        CASE WHEN tx.type = 'purchase' THEN ai.stock_qty_change ELSE NULL END
      FROM aggregated_items ai
      JOIN tx ON true
      WHERE NOT EXISTS (
        SELECT 1
        FROM inventories i
        WHERE i.store_id = tx.store_id
          AND i.product_id = ai.product_id
      )
    `, [transaction_id]);

  await syncProductQtyFromInventory(db, transaction_id);
}

async function syncProductQtyFromInventory(db, transaction_id) {
  await db.query(`
    WITH tx AS (
      SELECT store_id FROM transactions WHERE id = $1
    ),
    txn_products AS (
      SELECT DISTINCT product_id FROM transaction_items WHERE transaction_id = $1
    ),
    box_stock AS (
      SELECT b.product_id, b.qty_per_box, SUM(b.boxes_change) AS box_count
      FROM (
        SELECT it.product_id, it.qty_per_box::numeric AS qty_per_box,
          CASE WHEN it.type = 'in' THEN it.boxes ELSE -it.boxes END AS boxes_change
        FROM inventory_transactions it
        INNER JOIN tx ON it.store_id = tx.store_id
        INNER JOIN txn_products tp ON tp.product_id = it.product_id
        WHERE it.qty_per_box > 0 AND it.boxes > 0

        UNION ALL

        SELECT ti.product_id, ti.box_quantity::numeric,
          CASE
            WHEN t.type IN ('purchase', 'sale_return', 'stock_receive') THEN ti.box::numeric
            WHEN t.type IN ('sale', 'purchase_return', 'stock_send') THEN -ti.box::numeric
            ELSE 0
          END
        FROM transaction_items ti
        INNER JOIN transactions t ON t.id = ti.transaction_id
        INNER JOIN tx ON t.store_id = tx.store_id
        INNER JOIN txn_products tp ON tp.product_id = ti.product_id
        WHERE ti.box_quantity > 0 AND ti.box > 0
          AND t.is_deleted = FALSE
          AND t.type IN ('purchase', 'sale', 'purchase_return', 'sale_return', 'stock_receive', 'stock_send')
      ) b
      GROUP BY b.product_id, b.qty_per_box
      HAVING SUM(b.boxes_change) > 0
    ),
    next_qty AS (
      SELECT product_id, MAX(qty_per_box) AS qty
      FROM box_stock
      GROUP BY product_id
    )
    UPDATE products p
    SET qty = nq.qty, updated_at = NOW()
    FROM txn_products tp
    INNER JOIN next_qty nq ON nq.product_id = tp.product_id
    WHERE p.id = tp.product_id
  `, [transaction_id]);
}

// #region Inventory out for Transaction ===========================
async function inventoryOutForTransaction(db, transaction_id) {
  await db.query(`
    INSERT INTO inventories (store_id, product_id, stock_boxes, stock)
    SELECT t.store_id, ti.product_id, 0 as stock_boxes, 0 as stock
    FROM transaction_items ti
    LEFT JOIN transactions t ON t.id = ti.transaction_id
    WHERE t.id = $1
    ON CONFLICT (store_id, product_id) DO NOTHING
  `, [transaction_id]);

  await db.query(`
    WITH aggregated_items AS (
      SELECT
        product_id,
        SUM(COALESCE(NULLIF(box, 0), 0)) AS stock_boxes_change,
        SUM(
          COALESCE(
            NULLIF(total_quantity, 0),
            COALESCE(NULLIF(box, 0), 0) * COALESCE(NULLIF(box_quantity, 0), 1),
            0
          )
        ) AS stock_qty_change
      FROM transaction_items
      WHERE transaction_id = $1
      GROUP BY product_id
    )
    UPDATE inventories i
    SET
      stock_boxes = i.stock_boxes - ai.stock_boxes_change,
      stock = i.stock - ai.stock_qty_change,
      max_quantity = COALESCE(i.max_quantity, 0)
    FROM aggregated_items ai
    JOIN transactions t ON t.id = $1
    WHERE
      i.store_id = t.store_id AND
      i.product_id = ai.product_id
  `, [transaction_id]);

  await syncProductQtyFromInventory(db, transaction_id);
}

exports.inventoryOutForTransaction = inventoryOutForTransaction;

/** Purchase edit: old lines must still be in stock so reverse OUT is safe (same as sale box check). */
async function assertCanReversePurchaseInventory(db, storeId, oldItems) {
  const lines = oldItems.map((item) => ({
    id: item.product_id,
    box: Number(item.box) || 0,
    box_quantity: Number(item.box_quantity) || 0,
  }));
  await assertBoxInventory(db, storeId, 'sale', lines);
}

async function normalizedLinesFromTxn(db, transactionId) {
  const rows = await db.queryAll(
    'SELECT product_id, box, box_quantity FROM transaction_items WHERE transaction_id = $1',
    [transactionId],
  );
  return rows.map((row) => ({
    id: row.product_id,
    box: Number(row.box),
    box_quantity: Number(row.box_quantity),
  }));
}

async function assertStockAvailable(db, storeId, lines) {
  const productIds = [...new Set(lines.map((l) => l.id))];
  const dbProducts = await db.queryAll(`
    SELECT p.*, COALESCE(i.stock, 0) AS stock
    FROM products p
    INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $1 AND psd.is_active = true
    LEFT JOIN inventories i ON i.product_id = p.id AND i.store_id = $1
    WHERE p.id = ANY($2)
  `, [storeId, productIds]);
  inventoryCheck(dbProducts, lines);
}

async function deductSaleStockAndBalance(db, transaction) {
  const lines = await normalizedLinesFromTxn(db, transaction.id);
  await assertStockAvailable(db, transaction.store_id, lines);
  await inventoryOutForTransaction(db, transaction.id);
  await addPartyBalance(db, transaction.party_id, -transaction.total);
}

// #region Create New Arrivals for Purchase ===========================
async function createNewArrivalForPurchase(db, transaction_id, store_id) {
  const uniqueProducts = await db.queryAll(`
    SELECT DISTINCT p.id as product_id, p.name
    FROM transaction_items ti
    JOIN products p ON ti.product_id = p.id
    WHERE ti.transaction_id = $1
  `, [transaction_id]);

  if (!uniqueProducts || uniqueProducts.length === 0) return;

  const productIds = uniqueProducts.map((p) => p.product_id);
  const title = "New Arrival";

  const priorityOffsetsMinutes = {
    'a': { from: 0, upto: 2 },
    'b': { from: 2, upto: 4 },
    'c': { from: 4, upto: 6 }
  };

  const now = new Date();

  for (const [priority, offsets] of Object.entries(priorityOffsetsMinutes)) {
    const fromDate = new Date(now.getTime() + (offsets.from * 60 * 1000 * 24 * 1));
    const uptoDate = new Date(now.getTime() + (offsets.upto * 60 * 1000 * 24 * 1));

    await db.query(`
      INSERT INTO new_arrival(
        product_ids, title, priority_type, visible_from, visible_upto, transaction_id, store_id
      ) VALUES($1, $2, $3, $4, $5, $6, $7)
    `, [
      productIds, title, priority, fromDate, uptoDate, transaction_id, store_id
    ]);
  }
}

async function getNextSerialNumber(db, storeId, type) {
  const row = await db.queryOne(
    `SELECT COALESCE(MAX(serial_number), 0) + 1 AS next_serial
     FROM transactions
     WHERE store_id = $1 AND type = $2 AND serial_number IS NOT NULL`,
    [storeId, type],
  );
  return row?.next_serial || 1;
}

// #region Create Transaction ===========================
exports.createTransaction = async (db, store_id, data) => {
  const {
    type, date, party_id, products, discount,
    cash_discount, tax, remark, additional_charges,
    stock_transfer_id, created_by,
    currency_rate = 1, commission_party_id = null, commission_amount = 0,
    scanned_by = null,
    taxAsAmount = false,
    taxInclusive = false,
  } = data;

  const normalizedLines = normalizeProductLines(products);
  await assertValidBarcodes(db, normalizedLines);
  await assertBoxInventory(db, store_id, type, normalizedLines);

  const uniqueProductIds = [...new Set(normalizedLines.map((product) => product.id))];

  const dbProducts = await db.queryAll(`
    SELECT
      p.*,
      psd.purchase_price,
      psd.purchase_fifo_rate,
      psd.price,
      psd.wholes_saller_price,
      psd.retailer_price,
      psd.resailer_price,
      COALESCE(i.stock, 0) AS stock,
      COALESCE(i.booked, 0) AS booked
    FROM products p
    INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $1 AND psd.is_active = true
    LEFT JOIN inventories i ON i.product_id = p.id AND i.store_id = $1
    WHERE p.id = ANY($2)
  `, [store_id, uniqueProductIds]);

  if (dbProducts.length !== uniqueProductIds.length) {
    throw new ServerError('ERROR', 'Product not found');
  }

  if (checksStock(type)) {
    inventoryCheck(dbProducts, normalizedLines);
  }

  const purchaseCurrencyRate = type === 'purchase' ? Number(currency_rate) || 1 : 1;
  const purchaseCommissionParty = type === 'purchase' ? commission_party_id : null;
  const purchaseCommissionAmount = type === 'purchase' ? Number(commission_amount) || 0 : 0;
  const linesForSave = applyPurchaseInrRates(normalizedLines, type, purchaseCurrencyRate);

  const fifoCalc = type === 'purchase'
    ? FifoRateCalculateService.computePurchaseFifoByProduct(
      dbProducts,
      productsForFifoCalc(linesForSave),
      billDiscountOpts(discount, cash_discount),
      purchaseCurrencyRate,
    )
    : null;

  const partyPriceMap = await fetchPartyProductPrices(db, party_id, uniqueProductIds);
  const transactionItems = assignLineSerials(
    buildTransactionItems(linesForSave, dbProducts, type, partyPriceMap, fifoCalc),
  );

  const subTotal = transactionItems.reduce((acc, item) => acc + item.total, 0);
  const total = calcBillTotal(type, {
    subTotal, discount, cash_discount, tax, additional_charges,
    currency_rate, commission_amount,
    taxAsAmount,
    taxInclusive,
  });

  if (type === 'sale' || type === 'sale_order') {
    await assertCanCreateSaleBill(db, party_id, store_id, total);
  }

  const serialNumber = await allocateEcommerceSerial(db, store_id, type);

  const transaction = await db.namedQueryOne(`
    INSERT INTO transactions (
      transaction_number, serial_number,
      store_id, type, date, party_id, sub_total, discount,
      cash_discount, tax, total, additional_charges, remark,
      created_by, stock_transfer_id,
      currency_rate, commission_party_id, commission_amount, scanned_by
    )
    VALUES (
      $transaction_number, $serial_number,
      $store_id, $type, $date, $party_id, $sub_total, $discount,
      $cash_discount, $tax, $total, $additional_charges, $remark,
      $created_by, $stock_transfer_id,
      $currency_rate, $commission_party_id, $commission_amount, $scanned_by
    )
    RETURNING *
  `, {
    transaction_number: await generateNanoId(8),
    serial_number: serialNumber,
    store_id, type, date, party_id, sub_total: subTotal,
    discount, cash_discount, tax, total, additional_charges,
    remark, created_by, stock_transfer_id,
    currency_rate: purchaseCurrencyRate,
    commission_party_id: purchaseCommissionParty,
    commission_amount: purchaseCommissionAmount,
    scanned_by,
  });

  await insertTransactionItems(db, transaction.id, transactionItems);
  const productsForAttached = normalizedLines.map((l) => ({
    id: l.id,
    rate: l.rate,
    box: l.box,
    box_quantity: l.box_quantity,
    total_quantity: lineTotalQuantity(l),
  }));
  await AttechedPriceService.upsertAttachedProductPrices(db, party_id, productsForAttached);

  if (deductsStock(type)) {
    await inventoryOutForTransaction(db, transaction.id);
  } else if (!isSaleOrder(type)) {
    if (type === 'purchase') {
      await FifoRateCalculateService.updatePurchaseRates(
        db, dbProducts, productsForFifoCalc(linesForSave), store_id,
        billDiscountOpts(discount, cash_discount),
        purchaseCurrencyRate,
      );
    }
    await inventoryInForTransaction(db, transaction.id);
    if (!skipPartyBalanceOnSave(type, null)) {
      await addPartyBalance(db, party_id, total);
      if (type === 'purchase' && purchaseCommissionParty && purchaseCommissionAmount > 0) {
        await addPartyBalance(db, purchaseCommissionParty, purchaseCommissionAmount);
      }
    }

    if (type === 'purchase') {
      await createNewArrivalForPurchase(db, transaction.id, store_id);
    }
  }

  if (affectsSaleBalance(type) && !skipPartyBalanceOnSave(type, null)) {
    await addPartyBalance(db, party_id, -total);
  }

  await syncBillCharges(db, {
    storeId: store_id,
    transactionId: transaction.id,
    billType: type,
    charges: additional_charges,
    tax,
    userId: created_by,
  });

  return transaction;
};

// #region Sale order approve (stock out + convert to sale bill) ===========================
exports.approveSaleOrder = async (db, transaction_id, userId) => {
  const tx = await db.queryOne(
    'SELECT * FROM transactions WHERE id = $1 AND is_deleted = FALSE',
    [transaction_id],
  );
  if (!tx) throw new ServerError('NOT_FOUND', 'Transaction not found');
  if (tx.type === 'sale') {
    throw new ServerError('INVALID_DATA', 'Sale order already approved');
  }
  if (tx.type !== 'sale_order') {
    throw new ServerError('INVALID_DATA', 'Only sale orders can be approved');
  }

  const approvedAt = new Date().toISOString();
  await db.query('BEGIN');
  try {
    await deductSaleStockAndBalance(db, tx);
    const serialNumber = await allocateEcommerceSerial(db, tx.store_id, 'sale');
    const updated = await db.queryOne(`
      UPDATE transactions
      SET
        type = 'sale',
        serial_number = $5,
        verified_by = $2,
        verified_at = $3,
        date = $3,
        updated_by = $2,
        updated_at = NOW(),
        meta = COALESCE(meta, '{}'::jsonb) || $4::jsonb
      WHERE id = $1
      RETURNING id, type, date, verified_at, created_at, store_id, serial_number, additional_charges, tax
    `, [transaction_id, userId, approvedAt, JSON.stringify({ message: 'Sale order accepted' }), serialNumber]);

    await syncBillCharges(db, {
      storeId: updated.store_id,
      transactionId: updated.id,
      billType: 'sale',
      charges: updated.additional_charges,
      tax: updated.tax,
      userId,
    });

    await db.query('COMMIT');
    return updated;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
};

exports.generateSaleBill = (db, transaction_id, userId) =>
  exports.approveSaleOrder(db, transaction_id, userId);

// #region Update Transaction ===========================
exports.updateTransaction = async (db, transaction_id, data) => {
  const {
    date, party_id, products, discount, cash_discount,
    tax, remark, additional_charges, updated_by, type,
    currency_rate, commission_party_id, commission_amount,
  } = data;

  const existingTransaction = await db.queryOne('SELECT * FROM transactions WHERE id = $1', [transaction_id]);
  if (!existingTransaction) throw new ServerError('NOT_FOUND', 'Transaction not found');
  const existingTransactionItems = await db.queryAll(
    'SELECT * FROM transaction_items WHERE transaction_id = $1 ORDER BY id ASC',
    [transaction_id],
  );

  if (existingTransaction.type === 'stock_receive') {
    throw new ServerError('ERROR', 'You are not allowed to update stock receive transaction');
  }

  if (existingTransaction.type === 'stock_send') {
    if (!existingTransaction.stock_transfer_id) {
      throw new ServerError('ERROR', 'Stock transfer id is required');
    }

    const stockTransfer = await db.queryOne(
      'SELECT * FROM stock_transfers WHERE id = $1 and sender_store_id = $2',
      [existingTransaction.stock_transfer_id, existingTransaction.store_id]
    );

    if (!stockTransfer) throw new ServerError('NOT_FOUND', 'Stock transfer not found');
    if (stockTransfer.status === 'completed' || stockTransfer.purchase_transaction_id) {
      throw new ServerError('ERROR', 'Stock transfer is already completed');
    }
    if (stockTransfer.sender_store_id !== existingTransaction.store_id) {
      throw new ServerError('ERROR', 'You are not allowed to update this transaction');
    }
    if (stockTransfer.sale_transaction_id !== existingTransaction.id) {
      throw new ServerError('ERROR', 'You are not allowed to update this transaction');
    }
  }

  const oldType = existingTransaction.type;
  const newType = type || oldType;
  const newPartyId = party_id || existingTransaction.party_id;

  const reverseOldPartyBalance = !skipPartyBalanceOnSave(oldType, existingTransaction.bill_verified_at);

  if (deductsStock(oldType)) {
    await inventoryInForTransaction(db, transaction_id);
    if (affectsSaleBalance(oldType) && reverseOldPartyBalance) {
      await addPartyBalance(db, existingTransaction.party_id, existingTransaction.total);
    }
  } else if (!isSaleOrder(oldType)) {
    // Purchase edit: stock must still cover original purchase, else block (e.g. already sold).
    if (oldType === 'purchase') {
      await assertCanReversePurchaseInventory(
        db,
        existingTransaction.store_id,
        existingTransactionItems,
      );
    }
    await inventoryOutForTransaction(db, transaction_id);
    if (reverseOldPartyBalance) {
      await addPartyBalance(db, existingTransaction.party_id, -existingTransaction.total);
      if (oldType === 'purchase' && existingTransaction.commission_party_id && Number(existingTransaction.commission_amount) > 0) {
        await addPartyBalance(db, existingTransaction.commission_party_id, -Number(existingTransaction.commission_amount));
      }
    }
  }

  await db.query('DELETE FROM transaction_items WHERE transaction_id = $1', [transaction_id]);

  const normalizedLines = normalizeProductLines(products);
  await assertValidBarcodes(db, normalizedLines);
  await assertBoxInventory(db, existingTransaction.store_id, newType, normalizedLines);

  const uniqueProductIds = [...new Set(normalizedLines.map((product) => product.id))];

  const dbProducts = await db.queryAll(`
    SELECT
      p.*,
      psd.purchase_price,
      psd.purchase_fifo_rate,
      psd.price,
      psd.wholes_saller_price,
      psd.retailer_price,
      psd.resailer_price,
      COALESCE(i.stock, 0) AS stock,
      COALESCE(i.booked, 0) AS booked
    FROM products p
    INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $1 AND psd.is_active = true
    LEFT JOIN inventories i ON i.product_id = p.id AND i.store_id = $1
    WHERE p.id = ANY($2)
  `, [existingTransaction.store_id, uniqueProductIds]);

  if (checksStock(newType)) {
    inventoryCheck(dbProducts, normalizedLines);
  }

  const partyPriceMap = await fetchPartyProductPrices(db, newPartyId, uniqueProductIds);

  let fifoBaseProducts = dbProducts;
  if (oldType === newType) {
    fifoBaseProducts = await FifoRateCalculateService.withReplayedFifoState(
      db,
      existingTransaction.store_id,
      dbProducts,
      transaction_id,
    );
  }

  const nextCurrencyRate = newType === 'purchase' ? Number(currency_rate ?? existingTransaction.currency_rate) || 1 : 1;
  const nextCommissionParty = newType === 'purchase' ? (commission_party_id ?? existingTransaction.commission_party_id) : null;
  const nextCommissionAmount = newType === 'purchase' ? Number(commission_amount ?? existingTransaction.commission_amount) || 0 : 0;
  const linesForSave = applyPurchaseInrRates(normalizedLines, newType, nextCurrencyRate);

  const fifoCalc = newType === 'purchase'
    ? FifoRateCalculateService.computePurchaseFifoByProduct(
      fifoBaseProducts,
      productsForFifoCalc(linesForSave),
      billDiscountOpts(
        discount ?? existingTransaction.discount,
        cash_discount ?? existingTransaction.cash_discount,
      ),
      nextCurrencyRate,
    )
    : null;
  const transactionItems = assignLineSerials(
    buildTransactionItems(linesForSave, dbProducts, newType, partyPriceMap, fifoCalc, fifoBaseProducts),
  );

  const subTotal = transactionItems.reduce((acc, item) => acc + item.total, 0);
  const total = calcBillTotal(newType, {
    subTotal, discount, cash_discount, tax, additional_charges,
    currency_rate: currency_rate ?? existingTransaction.currency_rate,
    commission_amount: commission_amount ?? existingTransaction.commission_amount,
  });

  const setValues = [
    'sub_total = $sub_total',
    'discount = $discount',
    'cash_discount = $cash_discount',
    'tax = $tax',
    'total = $total',
    'additional_charges = $additional_charges',
    'remark = $remark',
    'currency_rate = $currency_rate',
    'commission_party_id = $commission_party_id',
    'commission_amount = $commission_amount',
    'updated_at = NOW()',
    'updated_by = $updated_by',
    'party_id = $party_id',
  ];

  const nextDate = date != null
    ? mergeBillDateOnUpdate(existingTransaction.date, date)
    : existingTransaction.date;
  if (date != null) setValues.push('date = $date');

  const transaction = await db.namedQueryOne(`
    UPDATE transactions
    SET ${setValues.join(',')}
    WHERE id = $transaction_id
    RETURNING *
  `, {
    transaction_id,
    party_id: newPartyId,
    date: nextDate,
    sub_total: subTotal,
    discount,
    cash_discount,
    tax,
    total,
    additional_charges,
    remark,
    updated_by,
    currency_rate: nextCurrencyRate,
    commission_party_id: nextCommissionParty,
    commission_amount: nextCommissionAmount,
  });

  await insertTransactionItems(db, transaction.id, transactionItems);

  const actorId = updated_by || existingTransaction.updated_by || existingTransaction.created_by;
  if (actorId) {
    await db.namedQueryOne(`
      INSERT INTO transaction_history (
        bill_id, old_data, new_data, created_by
      )
      VALUES (
        $bill_id, $old_data, $new_data, $created_by
      )
      RETURNING id
    `, {
      bill_id: transaction_id,
      old_data: {
        transaction: existingTransaction,
        items: existingTransactionItems,
      },
      new_data: {
        transaction,
        items: transactionItems,
      },
      created_by: actorId,
    });
  }

  const productsForAttached = productsForFifoCalc(normalizedLines);
  await AttechedPriceService.upsertAttachedProductPrices(db, newPartyId, productsForAttached);

  const applyNewPartyBalance = !skipPartyBalanceOnSave(newType, existingTransaction.bill_verified_at);

  if (deductsStock(newType)) {
    await inventoryOutForTransaction(db, transaction_id);
    if (affectsSaleBalance(newType) && applyNewPartyBalance) {
      await addPartyBalance(db, newPartyId, -total);
    }
  } else if (!isSaleOrder(newType)) {
    if (newType === 'purchase') {
      await FifoRateCalculateService.updatePurchaseRates(
        db,
        fifoBaseProducts,
        productsForFifoCalc(linesForSave),
        existingTransaction.store_id,
        billDiscountOpts(
          discount ?? existingTransaction.discount,
          cash_discount ?? existingTransaction.cash_discount,
        ),
        nextCurrencyRate,
      );
    }
    await inventoryInForTransaction(db, transaction_id);
    if (applyNewPartyBalance) {
      await addPartyBalance(db, newPartyId, total);
      if (newType === 'purchase' && nextCommissionParty && nextCommissionAmount > 0) {
        await addPartyBalance(db, nextCommissionParty, nextCommissionAmount);
      }
    }
    if (newType === 'purchase') {
      await createNewArrivalForPurchase(db, transaction_id, existingTransaction.store_id);
    }
  }

  await syncBillCharges(db, {
    storeId: existingTransaction.store_id,
    transactionId: transaction.id,
    billType: newType,
    charges: additional_charges,
    tax: transaction.tax,
    userId: updated_by || existingTransaction.updated_by || existingTransaction.created_by,
  });

  return transaction;
};

// #region Delete Transaction ===========================
async function clearTransactionDependencies(db, transaction_id) {
  await db.query('DELETE FROM transaction_history WHERE bill_id = $1', [transaction_id]);
  await db.query('DELETE FROM new_arrival WHERE transaction_id = $1', [transaction_id]);
  await db.query(
    'UPDATE stock_transfers SET sale_transaction_id = NULL WHERE sale_transaction_id = $1',
    [transaction_id],
  );
  await db.query(
    'UPDATE stock_transfers SET purchase_transaction_id = NULL WHERE purchase_transaction_id = $1',
    [transaction_id],
  );
  await db.query(
    'UPDATE supplier_transactions SET purchanse_transaction_id = NULL WHERE purchanse_transaction_id = $1',
    [transaction_id],
  );
}

exports.getNextSerialNumber = getNextSerialNumber;

exports.deleteTransaction = async (db, transaction_id) => {
  const existingTransaction = await db.queryOne('SELECT * FROM transactions WHERE id = $1', [transaction_id]);
  if (!existingTransaction) throw new ServerError('NOT_FOUND', 'Transaction not found');

  const oldType = existingTransaction.type;

  const reversePartyBalance = !skipPartyBalanceOnSave(oldType, existingTransaction.bill_verified_at);

  if (deductsStock(oldType)) {
    await inventoryInForTransaction(db, transaction_id);
    if (affectsSaleBalance(oldType) && reversePartyBalance) {
      await addPartyBalance(db, existingTransaction.party_id, existingTransaction.total);
    }
  } else if (!isSaleOrder(oldType)) {
    await inventoryOutForTransaction(db, transaction_id);
    if (reversePartyBalance) {
      await addPartyBalance(db, existingTransaction.party_id, -existingTransaction.total);
      if (oldType === 'purchase' && existingTransaction.commission_party_id && Number(existingTransaction.commission_amount) > 0) {
        await addPartyBalance(db, existingTransaction.commission_party_id, -Number(existingTransaction.commission_amount));
      }
    }
  }

  await reverseForBill(db, {
    storeId: existingTransaction.store_id,
    transactionId: existingTransaction.id,
  });
  await db.query('DELETE FROM additional_charge_logs WHERE transaction_id = $1', [transaction_id]);

  await clearTransactionDependencies(db, transaction_id);
  await db.query('DELETE FROM transaction_items WHERE transaction_id = $1', [transaction_id]);
  await db.query('DELETE FROM transactions WHERE id = $1', [transaction_id]);
};

