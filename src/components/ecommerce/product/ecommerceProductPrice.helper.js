const {
  listInventoryBoxStock,
  listInventoryBoxStockMany,
} = require('@/components/barcode/inventoryBoxQty');

function buildInventoryOptions(unitPrice, boxStock) {
  const unit = Number(unitPrice) || 0;

  if (!boxStock.length) {
    return [{
      qty_per_box: 1,
      box_count: 0,
      unit_price: unit,
      price: unit,
    }];
  }

  return boxStock.map((row) => ({
    qty_per_box: row.qtyPerBox,
    box_count: row.boxCount,
    unit_price: unit,
    price: Number((unit * row.qtyPerBox).toFixed(2)),
  }));
}

async function listEcommerceInventoryOptions(db, storeId, productId, unitPrice) {
  const boxStock = await listInventoryBoxStock(db, storeId, productId);
  return buildInventoryOptions(unitPrice, boxStock);
}

async function resolveEcommerceBoxQty(db, storeId, productId, preferredQty) {
  const boxStock = await listInventoryBoxStock(db, storeId, productId);
  if (!boxStock.length) return 1;

  if (preferredQty) {
    const match = boxStock.find((row) => row.qtyPerBox === Number(preferredQty));
    if (!match) return null;
    return match.qtyPerBox;
  }

  return boxStock[0].qtyPerBox;
}

async function applyEcommerceProductPrice(db, storeId, product) {
  if (!product) return product;

  const unitPrice = Number(product.price) || 0;
  const inventoryOptions = await listEcommerceInventoryOptions(db, storeId, product.id, unitPrice);
  const defaultOption = inventoryOptions[0];

  return {
    ...product,
    unit_price: unitPrice,
    box_quantity: defaultOption.qty_per_box,
    price: defaultOption.price,
    inventory_options: inventoryOptions,
  };
}

async function applyEcommerceProductPrices(db, storeId, products) {
  if (!products.length) return [];

  const stockByProduct = await listInventoryBoxStockMany(
    db,
    storeId,
    products.map((product) => product.id),
  );

  return products.map((product) => {
    const unitPrice = Number(product.price) || 0;
    const inventoryOptions = buildInventoryOptions(
      unitPrice,
      stockByProduct.get(product.id) || [],
    );
    const defaultOption = inventoryOptions[0];
    return {
      ...product,
      unit_price: unitPrice,
      box_quantity: defaultOption.qty_per_box,
      price: defaultOption.price,
      inventory_options: inventoryOptions,
    };
  });
}

async function getEcommerceCartLinePrice(
  db,
  storeId,
  productId,
  unitPrice,
  boxQuantity,
  boxes,
  { skipStockCheck = false } = {},
) {
  const inventoryOptions = await listEcommerceInventoryOptions(db, storeId, productId, unitPrice);
  if (!inventoryOptions.length) {
    return { ok: false, message: 'No pack size available.' };
  }

  const qty = Number(boxQuantity) || (inventoryOptions.length === 1 ? inventoryOptions[0].qty_per_box : 0);
  if (!qty) {
    return { ok: false, message: 'Select a pack size.' };
  }
  const option = inventoryOptions.find((row) => row.qty_per_box === qty);

  if (!option) {
    return { ok: false, message: `${qty} qty per box not available.` };
  }

  const requestedBoxes = Number(boxes) || 0;
  if (
    !skipStockCheck &&
    requestedBoxes > 0 &&
    option.box_count > 0 &&
    option.box_count < requestedBoxes
  ) {
    return { ok: false, message: `Only ${option.box_count} box(es) in stock for qty ${qty}.` };
  }

  return {
    ok: true,
    unit_price: option.unit_price,
    box_quantity: option.qty_per_box,
    price: option.price,
    box_count: option.box_count,
  };
}

module.exports = {
  applyEcommerceProductPrice,
  applyEcommerceProductPrices,
  listEcommerceInventoryOptions,
  resolveEcommerceBoxQty,
  getEcommerceCartLinePrice,
};
