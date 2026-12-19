function normalizeProducts(products) {
  const productMap = new Map();

  for (const item of products) {
    productMap.set(item.id, {
      product_id: item.id,
      rate: Number(item.rate) || 0,
    });
  }

  return Array.from(productMap.values());
}

async function upsertAttachedProductPrices(db, party_id, products) {
  if (!party_id || !products || products.length === 0) return;

  const normalizedProducts = normalizeProducts(products);
  if (normalizedProducts.length === 0) return;

  const values = [];
  const params = [];

  normalizedProducts.forEach((item, index) => {
    const base = index * 3;
    values.push(`($${base + 1}, $${base + 2}, $${base + 3})`);
    params.push(item.product_id, party_id, item.rate);
  });

  await db.query(`
    INSERT INTO product_party_price (product_id, party_id, price)
    VALUES ${values.join(', ')}
    ON CONFLICT (product_id, party_id) DO UPDATE
    SET
      price = EXCLUDED.price,
      updated_at = NOW()
  `, params);
}

module.exports = {
  upsertAttachedProductPrices,
};
