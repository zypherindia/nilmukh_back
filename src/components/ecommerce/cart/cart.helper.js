const ServerError = require("@/utils/serverError");
const env = require("@/config/env");
const {
  ECOMMERCE_ACTIVE_CATEGORY_WHERE,
} = require("@/components/product/category/productCategoryType.helper");
const {
  applyEcommerceProductPrice,
} = require("@/components/ecommerce/product/ecommerceProductPrice.helper");
const {
  calculateCheckoutTotals,
} = require("@/components/ecommerce/checkout/cartBenefit.helper");
const {
  getAvailableBoxesForCartMany,
  cartStockLineKey,
  normalizeQtyPerBox,
} = require("@/components/ecommerce/reservation/reservation.helper");
const {
  getStoreCoupon,
  evaluateCouponAgainstCart,
  assertPartyUsageAllowed,
} = require("@/components/coupon/coupon.helper");
const { mapCustomerAddress } = require("@/components/ecommerce/address/customerAddress.helper");

const MIN_CHECKOUT_AMOUNT = Number(env.minOrderAmount);

async function getOrCreateActiveCart(db, partyId, storeId) {
  let cart = await db.queryOne(
    `
      SELECT *
      FROM carts
      WHERE party_id = $1
        AND store_id = $2
        AND status = 'active'
      LIMIT 1
    `,
    [partyId, storeId],
  );

  if (!cart) {
    cart = await db.queryOne(
      `
        INSERT INTO carts (party_id, store_id, status)
        VALUES ($1, $2, 'active')
        RETURNING *
      `,
      [partyId, storeId],
    );
  }

  return cart;
}

async function setCartCustomerAddress(db, cartId, partyId, addressId) {
  const address = await db.queryOne(
    `
      SELECT *
      FROM customer_addresses
      WHERE id = $1 AND party_id = $2
    `,
    [addressId, partyId],
  );

  if (!address) {
    throw new ServerError("NOT_FOUND", "Address not found");
  }

  await db.query(
    `
      UPDATE carts
      SET customer_address_id = $2, updated_at = NOW()
      WHERE id = $1
    `,
    [cartId, addressId],
  );

  return mapCustomerAddress(address);
}

async function getStoreProduct(db, productId, storeId) {
  const product = await db.queryOne(
    `
      SELECT
        p.id,
        p.slug,
        p.name,
        p.product_title,
        COALESCE(psd.retailer_price, psd.price, 0) AS price
      FROM products p
      INNER JOIN product_store_details psd
        ON psd.product_id = p.id
       AND psd.store_id = $2
       AND psd.is_active = true
       AND psd.show_on_web = true
      LEFT JOIN product_categories pc ON pc.id = psd.category_id
      LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
      WHERE p.id = $1
        AND p.is_raw_product = false
        AND ${ECOMMERCE_ACTIVE_CATEGORY_WHERE}
    `,
    [productId, storeId],
  );

  if (!product) throw new ServerError("NOT_FOUND", "Product not found");

  return applyEcommerceProductPrice(db, storeId, product);
}

/** Guest cart merge: resolve store product + pack pricing without category/stock gates. */
async function getStoreProductByPassCheck(db, productId, storeId) {
  const product = await db.queryOne(
    `
      SELECT
        p.id,
        p.slug,
        p.name,
        p.product_title,
        COALESCE(psd.retailer_price, psd.price, 0) AS price
      FROM products p
      INNER JOIN product_store_details psd
        ON psd.product_id = p.id
       AND psd.store_id = $2
       AND psd.is_active = true
       AND psd.show_on_web = true
      WHERE p.id = $1
        AND p.is_raw_product = false
    `,
    [productId, storeId],
  );

  if (!product) return null;

  return applyEcommerceProductPrice(db, storeId, product);
}
function mapCartItemRow(row) {
  const price = Number(row.price) || 0;
  const quantity = Number(row.quantity) || 0;
  const boxQuantity = Number(row.box_quantity) || 0;
  const images = Array.isArray(row.images)
    ? row.images
    : row.image
      ? [row.image]
      : [];

  return {
    id: row.id,
    product_id: row.product_id,
    quantity,
    box_quantity: boxQuantity,
    price,
    line_total: Number((price * quantity).toFixed(2)),
    available_stock:
      row.available_stock != null ? Number(row.available_stock) : undefined,
    product: {
      id: row.product_id,
      slug: row.slug,
      name: row.product_title?.trim() || row.name?.trim() || row.slug,
      category: row.category
        ? {
            id: row.category.id ?? null,
            name: row.category.name ?? null,
            slug: row.category.slug ?? null,
          }
        : null,
      images,
    },
  };
}

async function enrichCartItemsWithStock(db, storeId, items, cartId = null) {
  if (!items.length) return items;

  const availByKey = await getAvailableBoxesForCartMany(db, {
    storeId,
    cartId,
    lines: items.map((item) => ({
      productId: item.product_id,
      boxQuantity: normalizeQtyPerBox(item.box_quantity),
    })),
  });

  return items.map((item) => {
    const key = cartStockLineKey(item.product_id, normalizeQtyPerBox(item.box_quantity));
    const avail = availByKey.get(key) || {
      availableBoxes: 0,
      stock: 0,
      booked: 0,
    };
    return {
      ...item,
      // Cart UI only needs available boxes; omit raw stock/booked from payload
      available_stock: avail.availableBoxes,
    };
  });
}

async function removeUnavailableCartItems(db, cartId, storeId) {
  await db.query(
    `
      DELETE FROM cart_items ci
      WHERE ci.cart_id = $1
        AND NOT EXISTS (
          SELECT 1
          FROM products p
          INNER JOIN product_store_details psd
            ON psd.product_id = p.id
           AND psd.store_id = $2
           AND psd.is_active = true
           AND psd.show_on_web = true
          WHERE p.id = ci.product_id
            AND p.is_raw_product = false
        )
    `,
    [cartId, storeId],
  );
}

async function listCartItems(db, cartId, storeId, { includeImages = true } = {}) {
  // Cart UI only needs one thumbnail — skip aggregating every product image
  const imagesSelect = includeImages
    ? `COALESCE((
          SELECT json_agg(img)
          FROM (
            SELECT json_build_object(
              'id', pi.id,
              'image', pi.image,
              'is_primary', pi.is_primary
            ) AS img
            FROM product_images pi
            WHERE pi.product_id = p.id
            ORDER BY pi.is_primary DESC NULLS LAST, pi.sequence_no ASC, pi.id ASC
            LIMIT 1
          ) t
        ), '[]'::json) AS images`
    : `'[]'::json AS images`;

  return db.queryAll(
    `
      SELECT
        ci.id,
        ci.product_id,
        ci.quantity,
        ci.box_quantity,
        ci.price,
        p.slug,
        p.name,
        p.product_title,
        json_build_object(
          'id', pc.id,
          'name', pc.name,
          'slug', pc.slug
        ) AS category,
        ${imagesSelect}
      FROM cart_items ci
      INNER JOIN products p ON p.id = ci.product_id
      INNER JOIN product_store_details psd
        ON psd.product_id = p.id
       AND psd.store_id = $2
       AND psd.is_active = true
       AND psd.show_on_web = true
      LEFT JOIN product_categories pc ON pc.id = psd.category_id
      WHERE ci.cart_id = $1
        AND p.is_raw_product = false
      ORDER BY ci.created_at ASC
    `,
    [cartId, storeId],
  );
}

async function clearCartCoupon(db, cartId) {
  await db.query(
    `
      UPDATE carts
      SET
        coupon_id = NULL,
        coupon_code = NULL,
        coupon_discount = 0,
        updated_at = NOW()
      WHERE id = $1
    `,
    [cartId],
  );
}

function couponInvalidError(reason, code) {
  const label = code ? `Coupon ${code}` : 'Coupon';
  const detail = reason || 'is no longer valid';
  return new ServerError(
    'INVALID_DATA',
    `${label}: ${detail}. Please remove or re-apply the coupon.`,
  );
}

/**
 * Re-validate applied coupon against current cart lines.
 * - onInvalid: 'clear' (default) — cart browsing; drop invalid coupon quietly
 * - onInvalid: 'throw' — checkout / payment; clear + throw so UI can show the reason
 */
async function syncAppliedCoupon(db, cart, items, subtotal, { onInvalid = 'clear' } = {}) {
  if (!cart.coupon_id) {
    return {
      ...cart,
      coupon_id: null,
      coupon_code: null,
      coupon_discount: 0,
    };
  }

  const appliedCode = cart.coupon_code || null;

  try {
    const coupon = await getStoreCoupon(db, cart.store_id, cart.coupon_id);
    await assertPartyUsageAllowed(db, coupon, cart.party_id);
    const result = await evaluateCouponAgainstCart(db, coupon, items, subtotal, {
      partyId: cart.party_id,
    });

    if (!result.ok) {
      await clearCartCoupon(db, cart.id);
      if (onInvalid === 'throw') {
        throw couponInvalidError(result.reason, coupon.code || appliedCode);
      }
      return {
        ...cart,
        coupon_id: null,
        coupon_code: null,
        coupon_discount: 0,
      };
    }

    const discount = Number(result.discount_amount) || 0;
    if (
      Number(cart.coupon_discount) !== discount ||
      cart.coupon_code !== coupon.code
    ) {
      await db.query(
        `
          UPDATE carts
          SET
            coupon_code = $2,
            coupon_discount = $3,
            updated_at = NOW()
          WHERE id = $1
        `,
        [cart.id, coupon.code, discount],
      );
    }

    return {
      ...cart,
      coupon_id: coupon.id,
      coupon_code: coupon.code,
      coupon_discount: discount,
    };
  } catch (error) {
    // couponInvalidError thrown after clear above — rethrow as-is
    if (
      onInvalid === 'throw'
      && error instanceof ServerError
      && typeof error.message === 'string'
      && error.message.includes('Please remove or re-apply the coupon')
    ) {
      throw error;
    }

    try {
      await clearCartCoupon(db, cart.id);
    } catch {
      /* ignore clear failure */
    }

    if (onInvalid === 'throw') {
      const reason = error instanceof ServerError
        ? error.message
        : 'is no longer valid';
      throw couponInvalidError(reason, appliedCode);
    }

    return {
      ...cart,
      coupon_id: null,
      coupon_code: null,
      coupon_discount: 0,
    };
  }
}

function buildCartSummary(cart, items) {
  const subtotal = items.reduce((sum, item) => sum + item.line_total, 0);
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const couponDiscount = Number(cart.coupon_discount) || 0;
  const totals = calculateCheckoutTotals(subtotal, { couponDiscount });
  // Payable merchandise after coupon/discount must be ≥ MIN_ORDER_AMOUNT to allow checkout
  const checkoutAmount = Math.max(
    0,
    totals.subtotal - totals.discount - totals.coupon_discount,
  );

  return {
    id: cart.id,
    store_id: cart.store_id,
    status: cart.status,
    items,
    item_count: items.length,
    total_quantity: totalQuantity,
    subtotal: totals.subtotal,
    shipping: totals.shipping,
    discount: totals.discount,
    discount_percent: totals.discount_percent,
    coupon_id: cart.coupon_id || null,
    coupon_code: cart.coupon_code || null,
    coupon_discount: totals.coupon_discount,
    tax: totals.tax,
    taxable: totals.taxable,
    tax_percent: totals.tax_percent,
    grand_total: totals.grand_total,
    free_shipping: totals.free_shipping,
    min_order_amount: MIN_CHECKOUT_AMOUNT,
    checkout_allowed: checkoutAmount >= MIN_CHECKOUT_AMOUNT,
  };
}

async function getCartSummary(
  db,
  partyId,
  storeId,
  {
    onInvalidCoupon = 'clear',
    includeStock = true,
    includeImages = true,
  } = {},
) {
  const cart = await getOrCreateActiveCart(db, partyId, storeId);
  await removeUnavailableCartItems(db, cart.id, storeId);
  const rows = await listCartItems(db, cart.id, storeId, { includeImages });
  const mapped = rows.map(mapCartItemRow);
  const items = includeStock
    ? await enrichCartItemsWithStock(db, storeId, mapped, cart.id)
    : mapped;
  const subtotal = items.reduce((sum, item) => sum + item.line_total, 0);
  const synced = await syncAppliedCoupon(db, cart, items, subtotal, {
    onInvalid: onInvalidCoupon,
  });

  return buildCartSummary(synced, items);
}

module.exports = {
  MIN_CHECKOUT_AMOUNT,
  getOrCreateActiveCart,
  getStoreProduct,
  getStoreProductByPassCheck,
  mapCartItemRow,
  listCartItems,
  buildCartSummary,
  getCartSummary,
  syncAppliedCoupon,
  clearCartCoupon,
  setCartCustomerAddress,
};
