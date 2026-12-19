const ServerError = require('@/utils/serverError');

async function upsertSupplierPartyPrice(db, { productId, storeId, supplierCode, price }) {
  const supplier = await db.queryOne(
    `
      SELECT id FROM parties
      WHERE store_id = $1 AND type = 'supplier' AND TRIM(code) = $2
      LIMIT 1
    `,
    [storeId, supplierCode],
  );
  if (!supplier) {
    throw new ServerError('NOT_FOUND', 'Supplier not found for this store and code');
  }

  await db.namedQueryOne(
    `
      INSERT INTO product_party_price (product_id, party_id, price)
      VALUES ($product_id, $party_id, $price)
      ON CONFLICT (product_id, party_id) DO UPDATE SET
        price = EXCLUDED.price,
        updated_at = CURRENT_TIMESTAMP
    `,
    { product_id: productId, party_id: supplier.id, price },
  );
}

module.exports = { upsertSupplierPartyPrice };
