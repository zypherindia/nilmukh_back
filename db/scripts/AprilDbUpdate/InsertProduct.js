const { Client } = require('pg');

const SOURCE_DB_NAME = process.env.SOURCE_DB_NAME || 'vb_brothers';
const TARGET_DB_NAME = process.env.TARGET_DB_NAME || 'vb_brothers_2026';
const DB_HOST = process.env.DB_HOST || 'ip';
const DB_PORT = Number(process.env.DB_PORT || 5432);
const DB_USER = process.env.DB_USER || 'postgres';
const DB_PASSWORD = process.env.DB_PASSWORD || 'password';

function getDbConfig(database) {
  return {
    host: DB_HOST,
    port: DB_PORT,
    user: DB_USER,
    password: DB_PASSWORD,
    database,
  };
}

async function fetchRows(client, table, columns) {
  const sql = `SELECT ${columns.join(', ')} FROM ${table}`;
  const res = await client.query(sql);
  return res.rows;
}

async function upsertRows(client, table, columns, conflictColumns, rows, updateColumns = null) {
  if (!rows.length) return;

  const cols = columns.join(', ');
  const updateCols = (updateColumns || columns.filter((c) => !conflictColumns.includes(c)));

  await rows.reduce(async (prev, row) => {
    await prev;
    const values = columns.map((c) => row[c]);
    const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');
    const updates = updateCols.map((c) => `${c} = EXCLUDED.${c}`).join(', ');

    // delete user from the new database

    const sql = `
      INSERT INTO ${table} (${cols})
      VALUES (${placeholders})
      ON CONFLICT (${conflictColumns.join(', ')})
      DO UPDATE SET ${updates}
    `;

    await client.query(sql, values);
  }, Promise.resolve());
}

async function main() {
  const sourceClient = new Client(getDbConfig(SOURCE_DB_NAME));
  const targetClient = new Client(getDbConfig(TARGET_DB_NAME));

  await sourceClient.connect();
  await targetClient.connect();

  try {
    await targetClient.query('BEGIN');

    // 1) Users
    const usersColumns = [
      'id',
      'name',
      'phone_number',
      'password',
      'is_root_user',
      'created_at',
      'updated_at',
      'email',
    ];
    const users = await fetchRows(sourceClient, 'users', usersColumns);
    /// delete user from the new database
    await targetClient.query('DELETE FROM users');
    await upsertRows(targetClient, 'users', usersColumns, ['id'], users);
    console.log(`Users upserted: ${users.length}`);

    // 2) Stores (whole table info)
    const storesColumns = [
      'id',
      'name',
      'address',
      'meta',
      'created_at',
      'updated_at',
      'phone_number',
      'logo',
      'email',
      'whatsapp_id',
    ];
    const stores = await fetchRows(sourceClient, 'stores', storesColumns);
    await upsertRows(targetClient, 'stores', storesColumns, ['id'], stores);
    console.log(`Stores upserted: ${stores.length}`);

    // 3) User permissions
    const userPermissionColumns = [
      'user_id',
      'store_id',
      'permissions',
      'created_at',
      'updated_at',
    ];
    const userPermissions = await fetchRows(sourceClient, 'user_permissions', userPermissionColumns);
    await upsertRows(
      targetClient,
      'user_permissions',
      userPermissionColumns,
      ['user_id', 'store_id'],
      userPermissions,
    );
    console.log(`User permissions upserted: ${userPermissions.length}`);

    // 4) Categories
    const categoryColumns = ['id', 'name', 'description', 'created_at', 'updated_at'];
    const productCategories = await fetchRows(sourceClient, 'product_categories', categoryColumns);
    const partyCategories = await fetchRows(sourceClient, 'party_categories', categoryColumns);
    await upsertRows(targetClient, 'product_categories', categoryColumns, ['id'], productCategories);
    await upsertRows(targetClient, 'party_categories', categoryColumns, ['id'], partyCategories);
    console.log(`Product categories upserted: ${productCategories.length}`);
    console.log(`Party categories upserted: ${partyCategories.length}`);

    // 5) Products
    const productColumns = [
      'id',
      'name',
      'code',
      'purchase_price',
      'price',
      'description',
      'meta',
      'created_at',
      'updated_at',
      'category_id',
      'is_raw_product',
    ];
    const products = await fetchRows(sourceClient, 'products', productColumns);
    await upsertRows(targetClient, 'products', productColumns, ['id'], products);
    console.log(`Products upserted: ${products.length}`);

    // 6) Product images
    const productImageColumns = [
      'id',
      'product_id',
      'image',
      'is_primary',
    ];
    const productImages = await fetchRows(sourceClient, 'product_images', productImageColumns);
    await upsertRows(targetClient, 'product_images', productImageColumns, ['id'], productImages);
    console.log(`Product images upserted: ${productImages.length}`);

    // 7) Barcodes
    const barcodeColumns = [
      'id',
      'serial_number',
      'code',
      'product_id',
      'quantity',
      'created_at',
      'updated_at',
      'created_by',
      'updated_by',
    ];
    const barcodes = await fetchRows(sourceClient, 'barcodes', barcodeColumns);
    await upsertRows(targetClient, 'barcodes', barcodeColumns, ['id'], barcodes);
    console.log(`Barcodes upserted: ${barcodes.length}`);

    // 8) Parties (opening_balance = balance)
    const partyColumns = [
      'id',
      'store_id',
      'name',
      'phone_number',
      'address',
      'meta',
      'created_at',
      'updated_at',
      'discount',
      'created_by',
      'updated_by',
      'opening_balance',
      'type',
      'associated_store_id',
      'balance',
    ];
    const parties = await fetchRows(sourceClient, 'parties', partyColumns);
    const partiesPrepared = parties.map((p) => ({ ...p, opening_balance: p.balance }));
    await upsertRows(targetClient, 'parties', partyColumns, ['id'], partiesPrepared);
    console.log(`Parties upserted (opening_balance from balance): ${partiesPrepared.length}`);

    // 9) Accounts (opening_balance = balance)
    const accountColumns = [
      'id',
      'store_id',
      'name',
      'account_number',
      'ifsc_code',
      'bank',
      'description',
      'created_by',
      'updated_by',
      'created_at',
      'updated_at',
      'branch',
      'upi_id',
      'holder_name',
      'type',
      'opening_balance',
      'balance',
    ];
    const accounts = await fetchRows(sourceClient, 'accounts', accountColumns);
    const accountsPrepared = accounts.map((a) => ({ ...a, opening_balance: a.balance }));
    await upsertRows(targetClient, 'accounts', accountColumns, ['id'], accountsPrepared);
    console.log(`Accounts upserted (opening_balance from balance): ${accountsPrepared.length}`);

    // 10) Product schemas + schema items
    const productSchemaColumns = [
      'id',
      'product_id',
      'additional_charges',
      'description',
      'created_by',
      'updated_by',
      'created_at',
      'updated_at',
    ];
    const schemaItemsColumns = [
      'product_schema_id',
      'product_id',
      'quantity',
      'remark',
    ];
    const productSchemas = await fetchRows(sourceClient, 'product_schemas', productSchemaColumns);
    const productSchemaItems = await fetchRows(sourceClient, 'product_schema_items', schemaItemsColumns);
    await upsertRows(targetClient, 'product_schemas', productSchemaColumns, ['id'], productSchemas);
    await upsertRows(
      targetClient,
      'product_schema_items',
      schemaItemsColumns,
      ['product_schema_id', 'product_id'],
      productSchemaItems,
    );
    console.log(`Product schemas upserted: ${productSchemas.length}`);
    console.log(`Product schema items upserted: ${productSchemaItems.length}`);

    // 11) Inventories
    const inventoryColumns = [
      'store_id',
      'product_id',
      'stock',
      'created_by',
      'updated_by',
      'created_at',
      'updated_at',
      'min_stock',
      'location',
      'remark',
    ];
    const inventories = await fetchRows(sourceClient, 'inventories', inventoryColumns);
    await upsertRows(targetClient, 'inventories', inventoryColumns, ['store_id', 'product_id'], inventories);
    console.log(`Inventories upserted: ${inventories.length}`);

    // 12) Inventory transactions: single opening transaction from inventory stock
    // await targetClient.query(
    //   'DELETE FROM inventory_transactions WHERE meta->>\'migration_key\' = $1',
    //   [MIGRATION_KEY],
    // );

    const openingRows = inventories.filter((i) => Number(i.stock) !== 0);
    await openingRows.reduce(async (prev, inv) => {
      await prev;
      await targetClient.query(
        `
        INSERT INTO inventory_transactions (
          type,
          quantity,
          before_stock,
          after_stock,
          created_by,
          remark,
          store_id,
          product_id
        ) VALUES (
          'in',
          $1,
          0,
          $1,
          $2,
          $3,
          $4,
          $5
        )
        `,
        [
          inv.stock,
          '52b7ab03-3122-41c4-8856-309e18be4ae5',
          'Opening stock Of 2026',
          inv.store_id,
          inv.product_id,
        ],
      );
    }, Promise.resolve());
    console.log(`Inventory opening transactions inserted: ${openingRows.length}`);

    await targetClient.query('COMMIT');
    console.log('Data transfer completed successfully.');
  } catch (error) {
    await targetClient.query('ROLLBACK');
    console.error('Data transfer failed. Rolled back.', error);
    process.exitCode = 1;
  } finally {
    await sourceClient.end();
    await targetClient.end();
  }
}

main();
