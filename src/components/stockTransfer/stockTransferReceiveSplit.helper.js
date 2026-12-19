const ServerError = require('@/utils/serverError');
const { scalePrices } = require('./ecommerceTransferMultiplier');

function lineTotalQty(line) {
  return (Number(line.box) || 0) * (Number(line.box_quantity) || 0);
}

function computeSplitSums(lines) {
  const seenQty = new Set();
  return (lines || []).reduce((acc, line) => {
    const boxes = Number(line.box);
    const boxQty = Number(line.box_quantity);
    if (!Number.isFinite(boxes) || boxes <= 0) {
      throw new ServerError('INVALID_DATA', 'Split boxes must be greater than 0');
    }
    if (!Number.isFinite(boxQty) || boxQty <= 0) {
      throw new ServerError('INVALID_DATA', 'Split qty per box must be greater than 0');
    }
    if (seenQty.has(boxQty)) {
      throw new ServerError(
        'INVALID_DATA',
        `Duplicate qty per box (${boxQty}) is not allowed. Use a different Qty for each split line.`,
      );
    }
    seenQty.add(boxQty);
    return { boxes: acc.boxes + boxes, qty: acc.qty + boxes * boxQty };
  }, { boxes: 0, qty: 0 });
}

function itemPrices(item) {
  const fromItem = item.purchase_price != null;
  const src = fromItem ? item : (item.lines || [])[0] || {};
  return {
    purchase_price: Number(src.purchase_price) || 0,
    wholes_saller_price: Number(src.wholes_saller_price) || 0,
    retailer_price: Number(src.retailer_price) || 0,
    resailer_price: Number(src.resailer_price) || 0,
  };
}

function validateReceiveSplits(sourceLines, receiveItems) {
  const sourceMap = new Map(sourceLines.map((l) => [l.id, l]));

  receiveItems.forEach((item) => {
    const src = sourceMap.get(item.source_product_id);
    if (!src) {
      throw new ServerError('INVALID_DATA', `Unknown source product: ${item.source_product_id}`);
    }

    const srcQty = Number(src.total_quantity) || lineTotalQty(src);
    const { qty: sumQty } = computeSplitSums(item.lines);

    if (sumQty !== srcQty) {
      throw new ServerError(
        'INVALID_DATA',
        `Split total qty (${sumQty}) must match transferred qty (${srcQty}) for ${src.name || 'product'}`,
      );
    }
  });

  const itemIds = new Set(receiveItems.map((i) => i.source_product_id));
  const missing = sourceLines.filter((l) => !itemIds.has(l.id));
  if (missing.length) {
    throw new ServerError('INVALID_DATA', 'All transferred products must have split lines');
  }
}

async function upsertReceiverPricing(db, { productId, receiverStoreId, prices, userId }) {
  await db.query(`
    INSERT INTO product_store_details (
      product_id, store_id, purchase_price, purchase_fifo_rate, price,
      wholes_saller_price, retailer_price, resailer_price,
      is_active, created_by, updated_by
    )
    VALUES ($1, $2, $3, $3, $5, $4, $5, $6, true, $7, $7)
    ON CONFLICT (product_id, store_id) DO UPDATE SET
      purchase_price = EXCLUDED.purchase_price,
      purchase_fifo_rate = EXCLUDED.purchase_fifo_rate,
      price = EXCLUDED.price,
      wholes_saller_price = EXCLUDED.wholes_saller_price,
      retailer_price = EXCLUDED.retailer_price,
      resailer_price = EXCLUDED.resailer_price,
      is_active = true,
      updated_by = EXCLUDED.updated_by,
      updated_at = CURRENT_TIMESTAMP
  `, [
    productId,
    receiverStoreId,
    prices.purchase_price,
    prices.wholes_saller_price,
    prices.retailer_price,
    prices.resailer_price,
    userId,
  ]);
}

/** Same product per source line; inventory splits by box × qty_per_box on transaction items. */
async function buildReceiveProductsFromSplits(db, {
  receiveItems,
  receiverStoreId,
  userId,
  amountMultiplier = 1,
  storeMultiplier = 1,
}) {
  const receiveProducts = [];
  const multiplier = Number(amountMultiplier) || 1;
  const storedMultiplier = Number(storeMultiplier) > 0 ? Number(storeMultiplier) : 1;

  for (const item of receiveItems) {
    const prices = scalePrices(itemPrices(item), multiplier);
    await upsertReceiverPricing(db, {
      productId: item.source_product_id,
      receiverStoreId,
      prices,
      userId,
    });

    for (const line of item.lines || []) {
      receiveProducts.push({
        id: item.source_product_id,
        box: Number(line.box),
        box_quantity: Number(line.box_quantity),
        rate: prices.purchase_price,
        discount: 0,
        remark: line.remark || '',
        amount_multiplier: storedMultiplier,
      });
    }
  }

  return receiveProducts;
}

/** Merge transaction / transfer lines by product for split validation. */
function aggregateSourceLinesByProduct(lines = []) {
  const map = new Map();

  lines.forEach((line) => {
    const id = line.id ?? line.product_id;
    if (!id) return;

    const box = Number(line.box) || 0;
    const boxQty = Number(line.box_quantity) || 0;
    const lineQty = Number(line.total_quantity) || lineTotalQty(line);
    const existing = map.get(id);

    if (existing) {
      existing.box += box;
      existing.total_quantity += lineQty;
      return;
    }

    map.set(id, {
      id,
      name: line.name ?? line.product_name ?? line.product?.name ?? 'Product',
      box,
      box_quantity: boxQty,
      total_quantity: lineQty,
      purchase_price: Number(line.purchase_price) || Number(line.rate) || 0,
      wholes_saller_price: Number(line.wholes_saller_price) || 0,
      retailer_price: Number(line.retailer_price) || 0,
      resailer_price: Number(line.resailer_price) || 0,
      rate: Number(line.rate) || 0,
      discount: Number(line.discount) || 0,
      remark: line.remark || '',
    });
  });

  return [...map.values()];
}

module.exports = {
  validateReceiveSplits,
  buildReceiveProductsFromSplits,
  upsertReceiverPricing,
  lineTotalQty,
  aggregateSourceLinesByProduct,
};
