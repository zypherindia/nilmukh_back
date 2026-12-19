const ServerError = require('@/utils/serverError');

const norm = (v) => String(v ?? '').trim();
const normKey = (v) => norm(v).toLowerCase().replace(/[\s.\-/]+/g, '_').replace(/_+/g, '_');

const EMPTY_MARKERS = new Set(['', '-', '—', 'na', 'n/a', 'none', 'null', 'nil']);

/** True when Excel cell has a real value (not blank, dash, or n/a). */
function isFilled(value) {
  if (value === null || value === undefined) return false;
  const s = norm(value);
  if (!s) return false;
  return !EMPTY_MARKERS.has(s.toLowerCase());
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return UUID_RE.test(norm(value));
}

function parseUnitLabel(value) {
  const s = norm(value);
  if (!s) return { qty: null, name: '' };

  const dashMatch = s.match(/^(\d+(?:\.\d+)?)\s*[-–]\s*(.+)$/i);
  if (dashMatch) {
    return { qty: Number(dashMatch[1]), name: norm(dashMatch[2]) };
  }

  return { qty: null, name: s };
}

/** Top-level category (product_categories.parent_id IS NULL). Empty name → null. */
async function resolveCategoryId(db, { storeId, name, rowNo }) {
  const trimmed = norm(name);
  if (!trimmed) return null;

  const existing = await db.queryOne(
    `
    SELECT id
    FROM product_categories
    WHERE store_id = $1
      AND parent_id IS NULL
      AND LOWER(name) = LOWER($2)
    LIMIT 1
    `,
    [storeId, trimmed],
  );

  if (existing?.id) return existing.id;

  throw new ServerError(
    'INVALID_DATA',
    `Category not found (row ${rowNo}): ${trimmed}. Create it under Product Categories and re-import.`,
  );
}

/** Child category under parent. Empty name → null. */
async function resolveSubCategoryId(db, { storeId, name, parentCategoryId, rowNo }) {
  if (!isFilled(name)) return null;

  const trimmed = norm(name);

  if (!parentCategoryId) {
    throw new ServerError(
      'INVALID_DATA',
      `Subcategory "${trimmed}" provided but category is missing or invalid (row ${rowNo})`,
    );
  }

  const existing = await db.queryOne(
    `
    SELECT id
    FROM product_categories
    WHERE store_id = $1
      AND parent_id = $2
      AND LOWER(name) = LOWER($3)
    LIMIT 1
    `,
    [storeId, parentCategoryId, trimmed],
  );

  if (existing?.id) return existing.id;

  throw new ServerError(
    'INVALID_DATA',
    `Subcategory not found (row ${rowNo}): ${trimmed} (under selected category). Create it first and re-import.`,
  );
}

/** product_variants by name. Empty → '' (no variant on product). */
async function resolveVariantName(db, { storeId, name, rowNo }) {
  if (!isFilled(name)) return '';

  const trimmed = norm(name);

  const variant = await db.queryOne(
    `
    SELECT name
    FROM product_variants
    WHERE store_id = $1 AND LOWER(TRIM(name)) = LOWER($2)
    LIMIT 1
    `,
    [storeId, trimmed],
  );

  if (variant?.name) return variant.name;

  // UI label format: "Name (description)"
  const parenMatch = trimmed.match(/^(.+?)\s*\((.+)\)\s*$/);
  if (parenMatch) {
    const byLabel = await db.queryOne(
      `
      SELECT name
      FROM product_variants
      WHERE store_id = $1 AND LOWER(TRIM(name)) = LOWER($2)
      LIMIT 1
      `,
      [storeId, norm(parenMatch[1])],
    );
    if (byLabel?.name) return byLabel.name;
  }

  throw new ServerError(
    'INVALID_DATA',
    `Variant not found (row ${rowNo}): ${trimmed}. Create it under Product Variants and re-import.`,
  );
}

async function resolveSupplierCode(db, { storeId, code, rowNo }) {
  const trimmed = norm(code);
  if (!trimmed) {
    throw new ServerError('INVALID_DATA', `Missing supplier_code (row ${rowNo})`);
  }

  const supplier = await db.queryOne(
    `
    SELECT id, code
    FROM parties
    WHERE store_id = $1
      AND type = 'supplier'
      AND LOWER(TRIM(code)) = LOWER($2)
    LIMIT 1
    `,
    [storeId, trimmed],
  );

  if (!supplier?.id) {
    throw new ServerError(
      'INVALID_DATA',
      `Supplier not found (row ${rowNo}): ${trimmed}. Please create the supplier first and re-import.`,
    );
  }

  return String(supplier.code || trimmed).trim();
}

async function resolveUnitId(db, { storeId, value, rowNo }) {
  const raw = norm(value);
  if (!raw) {
    throw new ServerError('INVALID_DATA', `Missing product unit (row ${rowNo})`);
  }

  if (isUuid(raw)) {
    const byId = await db.queryOne(
      'SELECT id FROM product_units WHERE id = $1 AND store_id = $2 LIMIT 1',
      [raw, storeId],
    );
    if (byId?.id) return byId.id;
    throw new ServerError(
      'INVALID_DATA',
      `Product unit not found (row ${rowNo}): ${raw}`,
    );
  }

  const { qty, name } = parseUnitLabel(raw);

  const byName = await db.queryOne(
    `
    SELECT id
    FROM product_units
    WHERE store_id = $1
      AND LOWER(name) = LOWER($2)
      ${qty != null && Number.isFinite(qty) ? 'AND qty = $3' : ''}
    ORDER BY qty ASC
    LIMIT 1
    `,
    qty != null && Number.isFinite(qty) ? [storeId, name, qty] : [storeId, name],
  );
  if (byName?.id) return byName.id;

  const units = await db.queryAll(
    'SELECT id, name, qty FROM product_units WHERE store_id = $1',
    [storeId],
  );
  const key = normKey(raw);
  const matched = units.filter((u) => {
    const label = `${Number(u.qty)} - ${u.name}`;
    return normKey(u.name) === key
      || normKey(label) === key
      || normKey(`${u.qty}-${u.name}`) === key.replace(/\s+/g, '');
  });

  if (matched.length === 1) return matched[0].id;
  if (matched.length > 1) {
    throw new ServerError(
      'INVALID_DATA',
      `Multiple product units match "${raw}" (row ${rowNo}). Use "qty - name" format (e.g. 24 - jodi).`,
    );
  }

  throw new ServerError(
    'INVALID_DATA',
    `Product unit not found (row ${rowNo}): ${raw}. Please create it under Product Units and re-import.`,
  );
}

// Backward-compatible alias
const getExistingCategoryId = resolveCategoryId;

module.exports = {
  norm,
  normKey,
  isFilled,
  getExistingCategoryId,
  resolveCategoryId,
  resolveSubCategoryId,
  resolveSupplierCode,
  resolveVariantName,
  resolveUnitId,
};
