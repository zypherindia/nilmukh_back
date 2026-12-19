/** Party/catalog reference price vs bill line rate → store old_price when changed. */

async function fetchPartyProductPrices(db, partyId, productIds) {
  if (!partyId || !productIds?.length) return new Map();
  const rows = await db.queryAll(
    `
    SELECT product_id, price
    FROM product_party_price
    WHERE party_id = $1 AND product_id = ANY($2)
    `,
    [partyId, productIds],
  );
  return new Map(rows.map((r) => [r.product_id, Number(r.price)]));
}

function catalogRateForType(dbp, type) {
  if (!dbp) return 0;
  if (type === 'purchase' || type === 'purchase_return') {
    return Number(dbp.purchase_price) || 0;
  }
  return Number(dbp.price) || Number(dbp.wholes_saller_price) || 0;
}

function oldPriceIfChanged(lineRate, referencePrice) {
  const rate = Number(lineRate) || 0;
  const ref = Number(referencePrice) || 0;
  if (ref <= 0 || Math.abs(rate - ref) < 0.005) return null;
  return ref;
}

/** Client-sent reference price wins when valid; else party/catalog reference. */
function resolveStoredOldPrice(lineRate, clientOldPrice, referencePrice) {
  const sent = clientOldPrice != null && clientOldPrice !== '' ? Number(clientOldPrice) : null;
  if (sent != null && sent > 0) return oldPriceIfChanged(lineRate, sent);
  return oldPriceIfChanged(lineRate, referencePrice);
}

function oldPriceOnRateEdit(previousRate, newRate, existingOldPrice) {
  const prev = Number(previousRate) || 0;
  const next = Number(newRate) || 0;
  if (Math.abs(prev - next) < 0.005) {
    return existingOldPrice != null ? Number(existingOldPrice) : null;
  }
  if (existingOldPrice != null && Number(existingOldPrice) > 0) {
    return Number(existingOldPrice);
  }
  return prev > 0 ? prev : null;
}

async function enrichProductsOldPrice(db, transaction, products) {
  if (!products?.length || !transaction.party_id) return products;

  const productIds = [...new Set(products.map((p) => p.product_id || p.id))];
  const partyPriceMap = await fetchPartyProductPrices(db, transaction.party_id, productIds);

  const catalogRows = await db.queryAll(`
    SELECT p.id AS product_id, psd.purchase_price, psd.price, psd.wholes_saller_price
    FROM products p
    INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $1
    WHERE p.id = ANY($2)
  `, [transaction.store_id, productIds]);
  const catalogMap = new Map(catalogRows.map((r) => [r.product_id, r]));

  return products.map((item) => {
    const stored = item.old_price != null ? Number(item.old_price) : null;
    if (stored > 0) return item;

    const productId = item.product_id || item.id;
    const dbp = catalogMap.get(productId);
    const partyPrice = partyPriceMap.get(productId);
    const ref = partyPrice != null ? partyPrice : catalogRateForType(dbp, transaction.type);
    const old_price = oldPriceIfChanged(item.rate, ref);
    return old_price != null ? { ...item, old_price } : item;
  });
}

module.exports = {
  fetchPartyProductPrices,
  catalogRateForType,
  oldPriceIfChanged,
  resolveStoredOldPrice,
  oldPriceOnRateEdit,
  enrichProductsOldPrice,
};
