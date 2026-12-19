exports.updateProductPriceBasedOnSchema = async (db, product_schema_id, store_id) => {
  const items = await db.queryAll(`
    SELECT
      psi.product_id,
      psi.quantity,
      psd.price,
      psd.purchase_price
    FROM product_schema_items psi
    LEFT JOIN product_store_details psd ON psd.product_id = psi.product_id AND psd.store_id = $2 AND psd.is_active = true
    WHERE psi.product_schema_id = $1
  `, [product_schema_id, store_id]);

  const schema = await db.queryOne('select * from product_schemas where id = $1', [product_schema_id]);
  if (!schema) return;

  const sub_total = items.reduce((acc, item) => acc + Number(item.purchase_price || 0) * Number(item.quantity || 0), 0);
  const additional_charges = (schema.additional_charges || []).reduce((acc, charge) => acc + charge.amount, 0);
  const product_price = sub_total + additional_charges;

  await db.query(
    'update product_store_details set purchase_price = $1, updated_at = CURRENT_TIMESTAMP where product_id = $2 and store_id = $3 and is_active = true',
    [product_price, schema.product_id, store_id],
  );
};
