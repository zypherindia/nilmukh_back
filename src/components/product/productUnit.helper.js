const ServerError = require('@/utils/serverError');

const UNIT_JSON = `
  CASE WHEN pu.id IS NOT NULL THEN
    json_build_object(
      'id', pu.id,
      'name', pu.name,
      'qty', pu.qty,
      'description', pu.description
    )
  ELSE NULL END
`;

exports.unitSelectSql = UNIT_JSON;

exports.assertProductUnitForStore = async (db, unit_id, store_id) => {
  if (!unit_id) return;
  const unit = await db.queryOne(
    'SELECT id FROM product_units WHERE id = $1 AND store_id = $2',
    [unit_id, store_id]
  );
  if (!unit) throw new ServerError('NOT_FOUND', 'Product unit not found for this store');
};
