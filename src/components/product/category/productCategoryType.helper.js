const ServerError = require('@/utils/serverError');
const LEGACY_PRODUCT_TYPE_VALUES = ['men', 'women', 'kids'];

const ROOT_CATEGORY_JOINS = `
  LEFT JOIN product_categories pc_root
    ON pc_root.id = CASE WHEN pc.parent_id IS NULL THEN pc.id ELSE pc.parent_id END
  LEFT JOIN product_categories spc_root
    ON spc_root.id = CASE WHEN spc.parent_id IS NULL THEN spc.id ELSE spc.parent_id END
  LEFT JOIN category_types ct_root ON ct_root.id = pc_root.category_type_id
  LEFT JOIN category_types sct_root ON sct_root.id = spc_root.category_type_id
`;

const PRODUCT_TYPE_SELECT_SQL = `COALESCE(pc_root.product_type, spc_root.product_type) AS product_type`;

function productTypeFromCategoryTypeName(name) {
  if (!name) return null;
  const key = String(name).trim().toLowerCase();
  return LEGACY_PRODUCT_TYPE_VALUES.includes(key) ? key : null;
}

async function resolveCategoryTypeFields(db, storeId, categoryTypeId, parentId) {
  if (parentId || !categoryTypeId) {
    return { category_type_id: null, product_type: null };
  }

  const row = await db.queryOne(
    'SELECT id, name FROM category_types WHERE id = $1 AND store_id = $2',
    [categoryTypeId, storeId],
  );
  if (!row) {
    throw new ServerError('NOT_FOUND', 'Category type not found');
  }

  return {
    category_type_id: row.id,
    product_type: productTypeFromCategoryTypeName(row.name),
  };
}

function buildProductTypeFilterClause(pm, productType) {
  if (!productType) return '';

  return ` AND (
    pc_root.product_type = ${pm.i(productType)}::product_type
    OR spc_root.product_type = ${pm.i(productType)}::product_type
  )`;
}

function buildCategoryTypeFilterClause(pm, categoryTypeId) {
  if (!categoryTypeId) return '';

  return ` AND (
    pc_root.category_type_id = ${pm.i(categoryTypeId)}
    OR spc_root.category_type_id = ${pm.i(categoryTypeId)}
  )`;
}

const ECOMMERCE_ACTIVE_CATEGORY_WHERE = `
  pc.is_active = true
  AND (p.sub_category_id IS NULL OR spc.is_active = true)
`;

module.exports = {
  LEGACY_PRODUCT_TYPE_VALUES,
  PRODUCT_TYPE_VALUES: LEGACY_PRODUCT_TYPE_VALUES,
  ROOT_CATEGORY_JOINS,
  PRODUCT_TYPE_SELECT_SQL,
  ECOMMERCE_ACTIVE_CATEGORY_WHERE,
  productTypeFromCategoryTypeName,
  resolveCategoryTypeFields,
  buildProductTypeFilterClause,
  buildCategoryTypeFilterClause,
};
