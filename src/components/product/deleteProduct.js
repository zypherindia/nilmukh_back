const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    product_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { product_id } = req.params;
  const { store_id } = req.customQuery;

  req.user.permissionCheck(store_id, 'product.update');

  const { in_use: inUse } = await db.queryOne(`
    SELECT EXISTS (
      SELECT 1 FROM inventories i
      WHERE i.product_id = $1 AND i.store_id = $2

      UNION ALL

      SELECT 1 FROM transaction_items ti
      INNER JOIN transactions t ON t.id = ti.transaction_id
      WHERE ti.product_id = $1 AND t.store_id = $2 AND t.is_deleted = FALSE

      UNION ALL

      SELECT 1 FROM order_items oi
      INNER JOIN orders o ON o.id = oi.order_id
      WHERE oi.product_id = $1 AND o.store_id = $2

      UNION ALL

      SELECT 1 FROM inventory_transactions it
      WHERE it.product_id = $1 AND it.store_id = $2

      UNION ALL

      SELECT 1 FROM stock_count_items sci
      INNER JOIN stock_counts sc ON sc.id = sci.stock_count_id
      WHERE sci.product_id = $1 AND sc.store_id = $2

      UNION ALL

      SELECT 1 FROM product_conversions pc
      WHERE pc.product_id = $1 AND pc.store_id = $2

      UNION ALL

      SELECT 1 FROM product_conversion_items pci
      INNER JOIN product_conversions pc ON pc.id = pci.product_conversion_id
      WHERE pci.product_id = $1 AND pc.store_id = $2

      UNION ALL

      SELECT 1 FROM supplier_po_items spi
      INNER JOIN supplier_po sp ON sp.id = spi.po_id
      WHERE spi.product_id = $1 AND sp.store_id = $2

      UNION ALL

      SELECT 1 FROM supplier_transaction_items sti
      INNER JOIN supplier_transactions st ON st.id = sti.transaction_id
      WHERE sti.product_id = $1 AND st.store_id = $2
    ) AS in_use
  `, [product_id, store_id]);

  if (inUse) throw new ServerError('INVALID_DATA', 'Product is used in invoices');

  const row = await db.queryOne(`
    UPDATE product_store_details
    SET is_active = false, updated_at = CURRENT_TIMESTAMP
    WHERE product_id = $1 AND store_id = $2 AND is_active = true
    RETURNING id
  `, [product_id, store_id]);

  if (!row) throw new ServerError('NOT_FOUND', 'Product not found');

  res.status(204).end();
};
