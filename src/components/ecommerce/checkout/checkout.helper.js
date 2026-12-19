const ServerError = require('@/utils/serverError');
const { getCartSummary, MIN_CHECKOUT_AMOUNT } = require('@/components/ecommerce/cart/cart.helper');
const { mapCustomerAddress } = require('@/components/ecommerce/address/customerAddress.helper');
const {
  listInventoryBoxStock,
  listInventoryBoxStockMany,
} = require('@/components/barcode/inventoryBoxQty');
const { collectCartStockConflicts, throwCartStockConflicts } = require('@/components/ecommerce/reservation/reservation.helper');
const { calculateCheckoutTotals } = require('./cartBenefit.helper');

async function getCustomerAddress(db, partyId, addressId) {
  const row = await db.queryOne(
    `
      SELECT *
      FROM customer_addresses
      WHERE id = $1 AND party_id = $2
    `,
    [addressId, partyId],
  );

  if (!row) {
    throw new ServerError('NOT_FOUND', 'Address not found');
  }

  return mapCustomerAddress(row);
}

function formatShippingAddress(address) {
  return [
    address.full_name,
    address.mobile,
    [
      address.house_no,
      address.office_name,
      address.address_line_1,
      address.address_line_2,
      address.landmark,
    ].filter(Boolean).join(', '),
    [address.city, address.state, address.pincode].filter(Boolean).join(', '),
    address.country,
  ].filter(Boolean).join('\n');
}

async function resolveCartBoxLine(db, storeId, productId, productName, requestedBoxes, preferredBoxQty = 0) {
  const boxes = Number(requestedBoxes) || 0;
  if (boxes <= 0) {
    throw new ServerError('ERROR', 'Invalid quantity');
  }

  const boxStock = await listInventoryBoxStock(db, storeId, productId);
  const match = Number(preferredBoxQty) > 0
    ? boxStock.find((row) => row.qtyPerBox === Number(preferredBoxQty) && row.boxCount >= boxes)
    : boxStock.find((row) => row.boxCount >= boxes);

  if (!match) {
    const available = boxStock.reduce((max, row) => Math.max(max, row.boxCount), 0);
    if (!boxStock.length) {
      throw new ServerError('ERROR', `No box stock for ${productName}`);
    }
    throw new ServerError('ERROR', `Only ${available} box(es) in stock for ${productName}`);
  }

  const box_quantity = match.qtyPerBox;
  return {
    box: boxes,
    box_quantity,
    total_quantity: boxes * box_quantity,
  };
}

/**
 * Prefer already-enriched available_stock from getCartSummary (no second DB stock pass).
 * Falls back to batched conflict scan when stock was skipped.
 */
async function validateCartInventory(db, storeId, items, cartId = null) {
  const list = items || [];
  const allEnriched = list.length > 0
    && list.every((item) => item.available_stock != null);

  if (allEnriched) {
    const conflicts = [];
    for (const item of list) {
      const need = Number(item.quantity) || 0;
      if (need <= 0) continue;
      const available = Number(item.available_stock) || 0;
      if (need <= available) continue;
      const qtyPerBox = Number(item.box_quantity) > 0 ? Number(item.box_quantity) : 1;
      conflicts.push({
        product_id: item.product_id,
        product_name: item.product?.name || item.product_name || 'This product',
        box_quantity: qtyPerBox,
        requested: need,
        available,
        stock: item.stock != null ? Number(item.stock) : undefined,
        booked: item.booked != null ? Number(item.booked) : undefined,
        qty_per_box: qtyPerBox,
      });
    }
    throwCartStockConflicts(conflicts);
    return;
  }

  const conflicts = await collectCartStockConflicts(db, {
    storeId,
    cartId,
    lines: list.map((item) => ({
      product_id: item.product_id,
      quantity: item.quantity,
      box_quantity: item.box_quantity,
      product_name: item.product?.name || item.product_name || null,
    })),
  });
  throwCartStockConflicts(conflicts);
}

function mapCheckoutSummary(cart, address, totals) {
  return {
    cart_id: cart.id,
    address,
    // items omitted — client already has cart; keeps large-cart payloads small
    // items: cart.items,
    item_count: cart.item_count,
    total_quantity: cart.total_quantity,
    subtotal: totals.subtotal,
    shipping: totals.shipping,
    discount: totals.discount,
    discount_percent: totals.discount_percent,
    coupon_id: cart.coupon_id || null,
    coupon_code: cart.coupon_code || null,
    coupon_discount: totals.coupon_discount || 0,
    tax: totals.tax,
    taxable: totals.taxable,
    tax_percent: totals.tax_percent,
    grand_total: totals.grand_total,
    free_shipping: totals.free_shipping,
    min_order_amount: cart.min_order_amount,
    checkout_allowed: cart.checkout_allowed,
  };
}

async function buildCheckoutContext(db, partyId, storeId, addressId, { address: addressHint } = {}) {
  // Checkout + Pay Now: re-check coupon and throw if no longer valid.
  // Skip product images — summary does not return line items.
  const cart = await getCartSummary(db, partyId, storeId, {
    onInvalidCoupon: 'throw',
    includeImages: false,
  });

  if (!cart.items.length) {
    throw new ServerError('ERROR', 'Cart is empty');
  }

  if (!cart.checkout_allowed) {
    throw new ServerError(
      'ERROR',
      `Minimum order amount after coupon is ₹${MIN_CHECKOUT_AMOUNT}`,
    );
  }

  const address = addressHint || await getCustomerAddress(db, partyId, addressId);
  // Uses enriched available_stock from getCartSummary — no second inventory scan
  await validateCartInventory(db, storeId, cart.items, cart.id);

  const totals = calculateCheckoutTotals(cart.subtotal, {
    couponDiscount: cart.coupon_discount || 0,
  });

  return {
    cart,
    address,
    totals,
    shipping_address: formatShippingAddress(address),
    summary: mapCheckoutSummary(cart, address, totals),
  };
}

function buildOrderItemFromCartLine(item, box, boxQuantity) {
  const rawBoxRate = Number(item.price) || 0;
  const boxRate = Number((rawBoxRate - (rawBoxRate * 0.03)).toFixed(2));
  const rate = boxQuantity > 0
    ? Number((boxRate / boxQuantity).toFixed(2))
    : boxRate;

  return {
    product_id: item.product_id,
    barcode_id: null,
    box,
    box_quantity: boxQuantity,
    total_quantity: box * boxQuantity,
    rate,
    discount: 0,
    total: Number((boxRate * box).toFixed(2)),
    remark: '',
    scanned_quantity: 0,
  };
}

/**
 * Convert cart lines → order items.
 * Prefer cart pack size (already stock-checked at checkout) so large carts
 * do not re-query box stock once per line during payment verify.
 */
async function cartItemsToOrderItems(db, storeId, cartItems) {
  const orderItems = [];
  const unresolved = [];

  for (const item of cartItems) {
    const boxes = Number(item.quantity) || 0;
    if (boxes <= 0) {
      throw new ServerError('ERROR', 'Invalid quantity');
    }
    const preferred = Number(item.box_quantity) || 0;
    if (preferred > 0) {
      orderItems.push(buildOrderItemFromCartLine(item, boxes, preferred));
    } else {
      unresolved.push(item);
    }
  }

  if (!unresolved.length) return orderItems;

  const stockByProduct = await listInventoryBoxStockMany(
    db,
    storeId,
    unresolved.map((item) => item.product_id),
  );

  for (const item of unresolved) {
    const boxes = Number(item.quantity) || 0;
    const productName = item.product?.name || 'product';
    const boxStock = stockByProduct.get(item.product_id) || [];
    const match = boxStock.find((row) => row.boxCount >= boxes);
    if (!match) {
      const available = boxStock.reduce((max, row) => Math.max(max, row.boxCount), 0);
      if (!boxStock.length) {
        throw new ServerError('ERROR', `No box stock for ${productName}`);
      }
      throw new ServerError('ERROR', `Only ${available} box(es) in stock for ${productName}`);
    }
    orderItems.push(buildOrderItemFromCartLine(item, boxes, match.qtyPerBox));
  }

  return orderItems;
}

module.exports = {
  buildCheckoutContext,
  calculateCheckoutTotals,
  cartItemsToOrderItems,
  formatShippingAddress,
  getCustomerAddress,
  mapCheckoutSummary,
};
