const Joi = require('joi');
const fs = require('fs');
const xlsx = require('xlsx');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const createProduct = require('@/components/product/createProduct');
const updateProduct = require('@/components/product/updateProduct');
const { unitSelectSql } = require('./productUnit.helper');
const { addOpeningStockFromImport } = require('./importOpeningStock.helper');
const { parseExistingBarcode } = require('./parseExistingBarcode.helper');
const {
  norm,
  normKey,
  isFilled,
  resolveCategoryId,
  resolveSubCategoryId,
  resolveSupplierCode,
  resolveVariantName,
  resolveUnitId,
} = require('./importProductLookup.helper');

const SUB_CATEGORY_KEYS = [
  'sub_category',
  'subcategory',
  'sub_category_name',
  'subcategory_name',
  'sub_cateogry',
  'sub_cat',
  'child_category',
];

const VARIANT_KEYS = [
  'variant',
  'product_variant',
  'variant_name',
  'varient',
  'product_varient',
];

const STOCK_BOXES_KEYS = [
  'stock_boxes',
  'opening_stock_boxes',
  'opening_boxes',
];

const PRODUCT_QTY_KEYS = [
  'qty',
  'box_qty',
  'product_qty',
];

const EXISTING_BARCODE_KEYS = [
  'existing_barcode',
  'barcode',
  'barcode_code',
  'existing_barcode_code',
];

const pick = (row, keys) => {
  for (const k of keys) {
    if (isFilled(row[k])) return row[k];
  }
  return undefined;
};

async function findExistingProductId(db, storeId, storePrefix, supplierCode, model, variant) {
  if (!storePrefix || !norm(supplierCode) || !norm(model)) return null;

  const productName = [storePrefix, supplierCode, norm(model), variant].filter(Boolean).join('-');
  const existing = await db.queryOne('SELECT id FROM products WHERE name = $1', [productName]);
  if (!existing) return null;

  const existingInStore = await db.queryOne(
    'SELECT 1 FROM product_store_details WHERE product_id = $1 AND store_id = $2 AND is_active = true',
    [existing.id, storeId],
  );
  return existingInStore ? existing.id : null;
}

async function fetchImportedProductPayload(db, productId, storeId) {
  return db.namedQueryOne(`
    SELECT
      p.*,
      (${unitSelectSql}) AS unit,
      psd.store_id,
      psd.purchase_price,
      psd.purchase_fifo_rate,
      psd.price,
      psd.wholes_saller_price,
      psd.retailer_price,
      psd.resailer_price,
      psd.is_active AS store_detail_active,
      psd.show_on_web
    FROM products p
    INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $store_id AND psd.is_active = true
    LEFT JOIN product_units pu ON pu.id = p.unit_id
    WHERE p.id = $product_id
  `, { product_id: productId, store_id: storeId });
}

async function upsertExistingBarcodeLikeScan(db, userId, { productId, existingBarcode }) {
  const barcodeCode = String(existingBarcode.code).trim().toUpperCase();
  const boxes = Number(existingBarcode.boxes) || 0;
  const qtyPerBox = Number(existingBarcode.qty_per_box) || 0;
  let barcodeQuantity = Number(existingBarcode.quantity) || 0;

  if (boxes > 0 && qtyPerBox > 0) {
    barcodeQuantity = boxes * qtyPerBox;
  }

  if (!Number.isFinite(barcodeQuantity) || barcodeQuantity <= 0) {
    throw new ServerError('INVALID_DATA', 'Invalid barcode quantity or box configuration');
  }

  const taken = await db.queryOne(
    'SELECT id, product_id FROM barcodes WHERE code = $1 LIMIT 1',
    [barcodeCode],
  );

  if (taken) {
    if (taken.product_id !== productId) {
      throw new ServerError('INVALID_DATA', 'Barcode already exists on another product');
    }

    return db.queryOne(`
      UPDATE barcodes
      SET
        quantity = $2,
        qty_per_box = $3,
        boxes = $4,
        is_existing = true,
        updated_by = $5,
        updated_at = CURRENT_TIMESTAMP
      WHERE code = $1
      RETURNING *
    `, [barcodeCode, barcodeQuantity, qtyPerBox, boxes, userId]);
  }

  const productBarcodes = await db.queryAll(
    'SELECT id, code FROM barcodes WHERE product_id = $1 ORDER BY created_at ASC',
    [productId],
  );

  if (productBarcodes.length === 1) {
    return db.queryOne(`
      UPDATE barcodes
      SET
        code = $2,
        quantity = $3,
        qty_per_box = $4,
        boxes = $5,
        is_existing = true,
        updated_by = $6,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $1
      RETURNING *
    `, [productBarcodes[0].id, barcodeCode, barcodeQuantity, qtyPerBox, boxes, userId]);
  }

  try {
    return await db.queryOne(`
      INSERT INTO barcodes (
        product_id, quantity, code, qty_per_box, boxes,
        created_by, updated_by, price_type, is_existing
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)
      RETURNING *
    `, [productId, barcodeQuantity, barcodeCode, qtyPerBox, boxes, userId, userId, 'wholes_seller']);
  } catch (error) {
    if (error?.code === '23505') {
      throw new ServerError('INVALID_DATA', 'Barcode already exists');
    }
    throw error;
  }
}

function readExcelRows(filePath) {
  const wb = xlsx.readFile(filePath, { cellDates: true });
  const sheetName = wb.SheetNames?.[0];
  if (!sheetName) return [];
  const ws = wb.Sheets[sheetName];
  const raw = xlsx.utils.sheet_to_json(ws, { defval: '' });
  if (!Array.isArray(raw)) return [];

  return raw.map((r) => {
    const out = {};
    for (const [k, v] of Object.entries(r)) out[normKey(k)] = v;
    return out;
  });
}

function isEmptyRow(row) {
  return Object.values(row).every((v) => !isFilled(v));
}

function productKey(supplierCode, model, variant) {
  return `${norm(supplierCode)}|${norm(model)}|${norm(variant)}`.toLowerCase();
}

function parseOptionalNonNegative(raw, fail, label) {
  if (!isFilled(raw)) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    fail(`${label} must be 0 or greater`);
    return null;
  }
  return n;
}

function parseProductQty(row, fail) {
  const raw = pick(row, PRODUCT_QTY_KEYS);
  if (!isFilled(raw)) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    fail('Qty must be 0 or greater');
    return null;
  }
  return n;
}

function parseOpeningStock(row, productQty, fail) {
  const stockBoxesRaw = pick(row, STOCK_BOXES_KEYS);
  let stock_boxes = 0;

  if (isFilled(stockBoxesRaw)) {
    const parsed = parseOptionalNonNegative(stockBoxesRaw, fail, 'Stock boxes');
    if (parsed != null) stock_boxes = parsed;
  }

  if (stock_boxes <= 0) {
    return { stock_boxes: 0, box_qty: 0, stock: 0 };
  }

  const box_qty = Number(productQty) > 0 ? Number(productQty) : 0;
  if (box_qty <= 0) {
    fail('Qty is required when Stock boxes is greater than 0');
    return { stock_boxes, box_qty: 0, stock: 0 };
  }

  return {
    stock_boxes,
    box_qty,
    stock: stock_boxes * box_qty,
  };
}

async function validateImportRow(db, store_id, row, line, storePrefix, excelDuplicateRows, excelBarcodeRows) {
  const errors = [];
  const fail = (message) => {
    if (message && !errors.includes(message)) errors.push(message);
  };

  const categoryName = pick(row, ['category', 'category_name']);
  const subcategoryName = pick(row, SUB_CATEGORY_KEYS);
  const supplierCode = pick(row, ['supplier_code', 'supplier_name', 'supplier', 'suppliercode']);
  const model = pick(row, ['model']);
  const variantName = pick(row, VARIANT_KEYS);
  const purchasePrice = pick(row, ['purchase_price', 'purchase']);
  const wholes = pick(row, ['wholes_saller_price', 'wholesaler_price', 'wholesale_price', 'wholes']);
  const retailer = pick(row, ['retailer_price', 'retail_price', 'retail']);
  const resailer = pick(row, ['resailer_price', 'reseller_price', 'reseller']);
  const description = pick(row, ['description', 'desc']) ?? '';
  const unitValue = pick(row, ['unit', 'unit_name', 'product_unit', 'unit_id']);
  const isRaw = String(pick(row, ['is_raw_product', 'raw']) || '').toLowerCase();
  const is_raw_product = isRaw === 'true' || isRaw === '1' || isRaw === 'yes';

  if (!norm(categoryName)) fail('Missing category');
  if (!norm(supplierCode)) fail('Missing supplier_code');
  if (!norm(model)) fail('Missing model');
  if (!norm(unitValue)) fail('Missing product unit');

  const purchaseNum = Number(purchasePrice ?? 0);
  const wholesNum = Number(wholes ?? 0);
  const retailerNum = Number(retailer ?? 0);
  const resailerNum = Number(resailer ?? 0);

  if (!Number.isFinite(purchaseNum) || purchaseNum < 0) fail('Purchase price must be 0 or greater');
  if (!Number.isFinite(wholesNum) || wholesNum <= 0) fail('Wholes seller price must be greater than 0');
  if (!Number.isFinite(retailerNum) || retailerNum < 0) fail('Retailer price must be 0 or greater');
  if (!Number.isFinite(resailerNum) || resailerNum < 0) fail('Reseller price must be 0 or greater');

  let categoryId = null;
  let subCategoryId = null;
  let supplier_code = norm(supplierCode);
  let variant = '';
  let unit_id = null;

  if (norm(categoryName)) {
    try {
      categoryId = await resolveCategoryId(db, {
        storeId: store_id,
        name: categoryName,
        rowNo: line,
      });
    } catch (err) {
      fail(err?.message || String(err));
    }
  }

  if (isFilled(subcategoryName)) {
    if (!categoryId) {
      fail(`Subcategory "${norm(subcategoryName)}" provided but category is missing or invalid (row ${line})`);
    } else {
      try {
        subCategoryId = await resolveSubCategoryId(db, {
          storeId: store_id,
          name: subcategoryName,
          parentCategoryId: categoryId,
          rowNo: line,
        });
      } catch (err) {
        fail(err?.message || String(err));
      }
    }
  }

  if (norm(supplierCode)) {
    try {
      supplier_code = await resolveSupplierCode(db, {
        storeId: store_id,
        code: supplierCode,
        rowNo: line,
      });
    } catch (err) {
      fail(err?.message || String(err));
    }
  }

  if (isFilled(variantName)) {
    try {
      variant = await resolveVariantName(db, {
        storeId: store_id,
        name: variantName,
        rowNo: line,
      });
    } catch (err) {
      fail(err?.message || String(err));
    }
  }

  if (norm(unitValue)) {
    try {
      unit_id = await resolveUnitId(db, {
        storeId: store_id,
        value: unitValue,
        rowNo: line,
      });
    } catch (err) {
      fail(err?.message || String(err));
    }
  }

  if (!errors.length) {
    const dupRow = excelDuplicateRows.get(productKey(supplier_code, model, variant));
    if (dupRow != null && dupRow !== line) {
      fail(`Duplicate product in Excel (same supplier, model and variant as row ${dupRow})`);
    }
  }

  const productQty = parseProductQty(row, fail);
  const existingBarcodeRaw = pick(row, EXISTING_BARCODE_KEYS);
  const existingBarcode = parseExistingBarcode(existingBarcodeRaw, fail);
  const openingStock = parseOpeningStock(row, productQty, fail);

  let existingProductId = null;
  if (!errors.length && storePrefix) {
    existingProductId = await findExistingProductId(
      db,
      store_id,
      storePrefix,
      supplier_code,
      model,
      variant,
    );
  }

  if (!errors.length && existingBarcode) {
    const dupBarcodeRow = excelBarcodeRows.get(existingBarcode.code);
    if (dupBarcodeRow != null && dupBarcodeRow !== line) {
      fail(`Duplicate barcode in Excel (same code as row ${dupBarcodeRow})`);
    }

    const taken = await db.queryOne(
      'SELECT id, product_id FROM barcodes WHERE code = $1 LIMIT 1',
      [existingBarcode.code],
    );
    if (taken && taken.product_id !== existingProductId) {
      fail(`Barcode code "${existingBarcode.code}" already exists on another product`);
    }
  }

  if (errors.length) {
    return { errors };
  }

  return {
    body: {
      store_id,
      category_id: categoryId,
      sub_category_id: subCategoryId || null,
      supplier_code,
      model: norm(model),
      variant,
      purchase_price: purchaseNum,
      purchase_fifo_rate: purchaseNum,
      wholes_saller_price: wholesNum,
      retailer_price: retailerNum,
      resailer_price: resailerNum,
      description: norm(description),
      is_raw_product,
      unit_id,
      qty: productQty,
    },
    openingStock,
    existingBarcode,
    existingProductId,
  };
}

exports.validationSchema = {
  body: Joi.object({
    store_id: Schema.uuid().required(),
    mode: Joi.string().valid('create', 'upsert').default('upsert'),
  }),
};

exports.controller = async (req, res, next, db) => {
  if (!req.file?.path) throw new ServerError('INVALID_DATA', 'Excel file is required (field: file)');

  req.user.generalPermissionCheck('product.create');
  req.user.permissionCheck(req.body.store_id, 'product.create');

  const { store_id } = req.body;
  const filePath = req.file.path;

  try {
    const rows = readExcelRows(filePath);
    if (!rows.length) throw new ServerError('INVALID_DATA', 'Excel is empty');

    const store = await db.queryOne('SELECT id, prefix FROM stores WHERE id = $1', [store_id]);
    if (!store) throw new ServerError('NOT_FOUND', 'Store not found');

    const dataRows = [];
    for (let i = 0; i < rows.length; i += 1) {
      if (!isEmptyRow(rows[i])) {
        dataRows.push({ row: rows[i], line: i + 2 });
      }
    }

    if (!dataRows.length) throw new ServerError('INVALID_DATA', 'Excel has no product rows');

    const validationFailures = [];
    const preparedRows = [];
    const excelDuplicateRows = new Map();
    const excelBarcodeRows = new Map();

    for (const { row, line } of dataRows) {
      const supplierCode = pick(row, ['supplier_code', 'supplier_name', 'supplier', 'suppliercode']);
      const model = pick(row, ['model']);
      const variantName = pick(row, VARIANT_KEYS);
      const key = productKey(supplierCode, model, variantName);
      if (norm(supplierCode) && norm(model) && !excelDuplicateRows.has(key)) {
        excelDuplicateRows.set(key, line);
      }

      const barcodeRaw = pick(row, EXISTING_BARCODE_KEYS);
      if (isFilled(barcodeRaw)) {
        const preview = parseExistingBarcode(barcodeRaw, () => {});
        if (preview?.code && !excelBarcodeRows.has(preview.code)) {
          excelBarcodeRows.set(preview.code, line);
        }
      }

      const result = await validateImportRow(
        db,
        store_id,
        row,
        line,
        store.prefix,
        excelDuplicateRows,
        excelBarcodeRows,
      );

      if (result.errors?.length) {
        validationFailures.push({
          row: line,
          status: 'failed',
          errors: result.errors,
          error: result.errors.join(' | '),
        });
      } else {
        preparedRows.push({
          line,
          body: result.body,
          openingStock: result.openingStock,
          existingBarcode: result.existingBarcode || null,
          existingProductId: result.existingProductId || null,
        });
      }
    }

    const needsOpeningStock = preparedRows.some(
      (r) => !r.existingProductId && (r.openingStock?.stock || 0) > 0,
    );
    if (needsOpeningStock) {
      req.user.permissionCheck(store_id, 'inventory.create');
    }

    const needsUpdate = preparedRows.some((r) => r.existingProductId);
    if (needsUpdate) {
      req.user.permissionCheck(store_id, 'product.update');
    }

    if (validationFailures.length) {
      return res.status(400).json({
        message: `Import validation failed for ${validationFailures.length} of ${dataRows.length} row(s)`,
        created: 0,
        failed: validationFailures.length,
        total: dataRows.length,
        results: validationFailures,
      });
    }

    await db.query('BEGIN');
    const results = [];
    let created = 0;
    let updated = 0;
    let failedLine = null;

    try {
      for (const {
        line,
        body,
        openingStock,
        existingBarcode,
        existingProductId,
      } of preparedRows) {
        failedLine = line;
        let productId = existingProductId;
        let productPayload = null;

        if (existingProductId) {
          const fakeReq = {
            ...req,
            params: { product_id: existingProductId },
            body: {
              ...body,
              price: body.wholes_saller_price,
            },
          };
          const fakeRes = {
            status: () => fakeRes,
            send: () => fakeRes,
            json: () => fakeRes,
          };

          await updateProduct.controller(fakeReq, fakeRes, next, db);
          productPayload = await fetchImportedProductPayload(db, existingProductId, store_id);
        } else {
          const fakeReq = { ...req, body };
          const fakeRes = {
            status: () => fakeRes,
            json: (x) => {
              productPayload = x;
              return x;
            },
          };

          await createProduct.controller(fakeReq, fakeRes, next, db);
          productId = productPayload?.id;
        }

        if (existingBarcode?.code && productId) {
          await upsertExistingBarcodeLikeScan(db, req.user.id, {
            productId,
            existingBarcode,
          });
        }

        if (!existingProductId && openingStock?.stock > 0 && productId) {
          await addOpeningStockFromImport(db, {
            storeId: store_id,
            productId,
            stockBoxes: openingStock.stock_boxes,
            qtyPerBox: openingStock.box_qty,
            userId: req.user.id,
          });
        }

        if (existingProductId) {
          updated += 1;
          results.push({
            row: line,
            status: 'updated',
            product: productPayload || null,
          });
        } else {
          created += 1;
          results.push({
            row: line,
            status: 'created',
            product: productPayload || null,
          });
        }
      }

      await db.query('COMMIT');
      return res.status(200).json({
        created,
        updated,
        failed: 0,
        total: dataRows.length,
        results,
      });
    } catch (err) {
      await db.query('ROLLBACK');
      const message = err?.message || String(err);
      return res.status(400).json({
        message: `Import failed while creating products: ${message}`,
        created: 0,
        failed: 1,
        total: dataRows.length,
        results: [{
          row: failedLine,
          status: 'failed',
          errors: [message],
          error: message,
        }],
      });
    }
  } finally {
    try { fs.unlinkSync(filePath); } catch { /* ignore */ }
  }
};
