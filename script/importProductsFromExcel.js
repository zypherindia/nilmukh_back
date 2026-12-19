require('module-alias/register');
const xlsx = require('xlsx');
const path = require('path');
const Database = require('@/service/database');
const Logger = require('@/service/logger');

// Store ID specified by user
const TARGET_STORE_ID = '40af014a-63d9-46c0-91ff-e36e55b603b1';
// Excel file path
const EXCEL_FILE_PATH = 'c:/ULLAS/SADHNA_ADMIN/ProductList (1).xlsx';

const getVal = (row, ...keys) => {
  for (const k of keys) {
    if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') {
      return String(row[k]).trim();
    }
  }
  return '';
};

async function getOrInsertCategory(client, storeId, name, parentId = null) {
  if (!name || String(name).trim() === '') return null;
  const cleanName = String(name).trim();

  const existing = await client.queryOne('SELECT id FROM product_categories WHERE name = $1 AND store_id = $2', [cleanName, storeId]);
  if (existing) return existing.id;

  Logger.info(`Inserting new category: "${cleanName}" (Parent: ${parentId || 'None'})`);
  const inserted = await client.queryOne(`
    INSERT INTO product_categories (name, store_id, parent_id)
    VALUES ($1, $2, $3)
    RETURNING id
  `, [cleanName, storeId, parentId || null]);
  return inserted.id;
}

async function runImport() {
  Logger.info('Starting product import from Excel...');
  const db = await Database.getConnection();

  try {
    // 1. Verify Store
    const store = await db.queryOne('SELECT id, name, prefix FROM stores WHERE id = $1', [TARGET_STORE_ID]);
    if (!store) {
      throw new Error(`Store not found for ID: ${TARGET_STORE_ID}`);
    }
    Logger.info(`Target Store: ${store.name} (Prefix: ${store.prefix || 'None'})`);

    // 2. Get Root or System User for created_by
    const rootUser = await db.queryOne('SELECT id FROM users WHERE is_root_user = true LIMIT 1') || await db.queryOne('SELECT id FROM users LIMIT 1');
    const userId = rootUser ? rootUser.id : '00000000-0000-0000-0000-000000000000';

    // 3. Read Excel
    const fullPath = path.resolve(EXCEL_FILE_PATH);
    Logger.info(`Reading Excel file: ${fullPath}`);
    const wb = xlsx.readFile(fullPath);
    const sheetName = wb.SheetNames[0];
    const rows = xlsx.utils.sheet_to_json(wb.Sheets[sheetName]);
    Logger.info(`Total rows read from sheet "${sheetName}": ${rows.length}`);

    // 4. Iterate and Insert
    let successCount = 0;
    let errorCount = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      try {
        const supplierCode = getVal(row, 'Supplier Name', 'supplier', 'supplier_name', 'supplier_code');
        const model = getVal(row, 'Model', 'model');
        const variant = getVal(row, 'Varient', 'varient', 'Variant', 'variant');
        const categoryName = getVal(row, 'Category', 'category', 'cateogry');
        const subCategoryName = getVal(row, 'Sub Category', 'sub_category', 'Sub Category Name', 'subcateogry');

        const purchasePrice = parseFloat(getVal(row, 'purchase price', 'purchase_price')) || 0;
        const wholesalePrice = parseFloat(getVal(row, 'wholes_saller_price', 'whole_saller_price', 'wholesale_price')) || 0;
        const retailerPrice = parseFloat(getVal(row, 'retailer_price')) || 0;
        const resellerPrice = parseFloat(getVal(row, 'resailer_price', 'reseller_price')) || 0;

        // Generate product name exactly as createProduct.js
        const generatedName = [store.prefix, supplierCode, model, variant].filter(Boolean).join('-');
        const productName = generatedName || `PRODUCT-${Date.now()}-${i}`;
        const meta = {
          supplier_code: supplierCode,
          model,
          variant,
        };

        // Handle Categories
        const categoryId = await getOrInsertCategory(db, TARGET_STORE_ID, categoryName, null);
        let subCategoryId = null;
        if (categoryId && subCategoryName) {
          subCategoryId = await getOrInsertCategory(db, TARGET_STORE_ID, subCategoryName, categoryId);
        }

        // Insert or Update Product
        const existingProduct = await db.queryOne('SELECT id FROM products WHERE name = $1', [productName]);
        let productId;
        let isNewCatalogRow = false;

        if (existingProduct) {
          productId = existingProduct.id;
          await db.query(`
            UPDATE products
            SET
              meta = COALESCE(meta, '{}'::jsonb) || $1::jsonb,
              category_id = $2,
              sub_category_id = $3
            WHERE id = $4
          `, [JSON.stringify(meta), categoryId || null, subCategoryId || null, productId]);
          Logger.info(`[Row ${i + 1}] Updated product: ${productName}`);
        } else {
          const insertedProduct = await db.queryOne(`
            INSERT INTO products (
              name, description, category_id, sub_category_id, is_raw_product, meta
            )
            VALUES (
              $1, '', $2, $3, false, $4::jsonb
            )
            RETURNING id
          `, [productName, categoryId || null, subCategoryId || null, JSON.stringify(meta)]);
          productId = insertedProduct.id;
          isNewCatalogRow = true;
          Logger.info(`[Row ${i + 1}] Created product: ${productName}`);
        }

        // Insert or Update Product Store Details
        const price = retailerPrice || wholesalePrice || purchasePrice;
        await db.query(`
          INSERT INTO product_store_details (
            product_id, store_id, purchase_price, purchase_fifo_rate, price,
            wholes_saller_price, retailer_price, resailer_price,
            is_active, created_by, updated_by
          )
          VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8,
            true, $9, $10
          )
          ON CONFLICT (product_id, store_id) DO UPDATE SET
            purchase_price = EXCLUDED.purchase_price,
            purchase_fifo_rate = EXCLUDED.purchase_fifo_rate,
            price = EXCLUDED.retailer_price,
            wholes_saller_price = EXCLUDED.wholes_saller_price,
            retailer_price = EXCLUDED.retailer_price,
            resailer_price = EXCLUDED.resailer_price,
            is_active = true,
            updated_by = EXCLUDED.updated_by,
            updated_at = CURRENT_TIMESTAMP
        `, [
          productId, TARGET_STORE_ID, purchasePrice, purchasePrice, price,
          wholesalePrice, retailerPrice, resellerPrice,
          userId, userId
        ]);

        // If new catalog row, create launch & notifications
        if (isNewCatalogRow) {
          const productLaunch = await db.queryOne(`
            INSERT INTO product_launches (product_id)
            VALUES ($1)
            RETURNING *
          `, [productId]);

          const now = new Date();
          const prioritySchedule = [
            { type: 'a', delayMinutes: 0, durationMinutes: 2 },
            { type: 'b', delayMinutes: 2, durationMinutes: 2 },
            { type: 'c', delayMinutes: 4, durationMinutes: 2880 },
          ];
          const allStores = await db.queryAll(`SELECT id FROM stores`);

          for (const { type, delayMinutes, durationMinutes } of prioritySchedule) {
            const visibleFrom = new Date(now.getTime() + delayMinutes * 60 * 1000);
            const visibleUpto = new Date(visibleFrom.getTime() + durationMinutes * 60 * 1000);

            for (const st of allStores) {
              await db.query(`
                INSERT INTO notifications (product_launch_id, priority_type, title, body, visible_from, visible_upto, product_id, store_id)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
              `, [
                productLaunch.id,
                type,
                `New Product Launch: ${productName}`,
                `Check out our new product - ${productName}`,
                visibleFrom,
                visibleUpto,
                productId,
                st.id
              ]);
            }
          }
        }

        successCount++;
      } catch (rowErr) {
        errorCount++;
        Logger.error(`Error processing row ${i + 1}: ${rowErr.message}`, rowErr);
      }
    }

    Logger.info(`Import complete! Successfully processed: ${successCount}, Errors: ${errorCount}`);
  } catch (err) {
    Logger.error(`Fatal import error: ${err.message}`, err);
  } finally {
    db.release();
    process.exit(0);
  }
}

runImport();
