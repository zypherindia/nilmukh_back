const {
  fetchPartyProductPrices,
  catalogRateForType,
  oldPriceIfChanged,
  resolveStoredOldPrice,
  oldPriceOnRateEdit,
} = require('@/components/transaction/transactionLinePrice');

async function fetchCatalogPurchasePrices(db, storeId, productIds) {
  if (!productIds?.length) return new Map();
  const rows = await db.queryAll(
    `
    SELECT p.id AS product_id, psd.purchase_price, psd.price, psd.wholes_saller_price
    FROM products p
    INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $1
    WHERE p.id = ANY($2)
    `,
    [storeId, productIds],
  );
  return new Map(rows.map((r) => [r.product_id, r]));
}

function referencePriceForProduct(partyPriceMap, catalogMap, productId) {
  const partyPrice = partyPriceMap.get(productId);
  if (partyPrice != null) return partyPrice;
  return catalogRateForType(catalogMap.get(productId), 'purchase');
}

/** Fill old_price on read when not stored yet (party/catalog vs line price). */
async function enrichSupplierItemsOldPrice(db, bill, items) {
  if (!items?.length || !bill?.party_id) return items;

  const productIds = [...new Set(items.map((i) => i.product_id))];
  const partyPriceMap = await fetchPartyProductPrices(db, bill.party_id, productIds);
  const catalogMap = await fetchCatalogPurchasePrices(db, bill.store_id, productIds);

  return items.map((item) => {
    const stored = item.old_price != null ? Number(item.old_price) : null;
    if (stored > 0) return item;

    const ref = referencePriceForProduct(partyPriceMap, catalogMap, item.product_id);
    const old_price = oldPriceIfChanged(item.price, ref);
    return old_price != null ? { ...item, old_price } : item;
  });
}

/** Resolve old_price when creating/updating supplier_transaction_items. */
function resolveSupplierItemOldPrice({
  linePrice,
  clientOldPrice,
  referencePrice,
  previousLine,
}) {
  const price = Number(linePrice) || 0;
  const sent = clientOldPrice != null && clientOldPrice !== '' ? Number(clientOldPrice) : null;

  if (sent != null && sent > 0) {
    return resolveStoredOldPrice(price, sent, referencePrice);
  }

  if (previousLine) {
    const fromEdit = oldPriceOnRateEdit(previousLine.price, price, previousLine.old_price);
    if (fromEdit != null) return fromEdit;
  }

  return resolveStoredOldPrice(price, null, referencePrice);
}

module.exports = {
  enrichSupplierItemsOldPrice,
  resolveSupplierItemOldPrice,
  fetchCatalogPurchasePrices,
  referencePriceForProduct,
  fetchPartyProductPrices,
};
