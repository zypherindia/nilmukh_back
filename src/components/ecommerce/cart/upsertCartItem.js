const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const {
  getOrCreateActiveCart,
  getStoreProduct,
} = require('./cart.helper');
const { getEcommerceCartLinePrice } = require('@/components/ecommerce/product/ecommerceProductPrice.helper');
const {
  getAvailableBoxesForCart,
} = require('@/components/ecommerce/reservation/reservation.helper');

exports.validationSchema = {
  body: Joi.object({
    product_id: Schema.uuid().required(),
    quantity: Joi.number().integer().min(0).required(),
    box_quantity: Joi.number().integer().positive().optional(),
  }),
};

/** Lightweight counts only — full cart is GET /cart */
async function getCartCounts(db, cartId) {
  const row = await db.queryOne(
    `
      SELECT
        COUNT(*)::int AS item_count,
        COALESCE(SUM(quantity), 0)::int AS total_quantity
      FROM cart_items
      WHERE cart_id = $1
    `,
    [cartId],
  );
  return {
    item_count: Number(row?.item_count) || 0,
    total_quantity: Number(row?.total_quantity) || 0,
  };
}

exports.controller = async (req, res, next, db) => {
  const { product_id, quantity, box_quantity: boxQuantity } = req.body;
  const partyId = req.customer.party_id;
  const storeId = req.customer.store_id;

  try {
    await db.query('BEGIN');

    const cart = await getOrCreateActiveCart(db, partyId, storeId);

    const existingItem = await db.queryOne(
      `
        SELECT id, box_quantity, quantity
        FROM cart_items
        WHERE cart_id = $1
          AND product_id = $2
          AND COALESCE(box_quantity, 0)::numeric = COALESCE($3::numeric, 0::numeric)
        ORDER BY updated_at DESC
        LIMIT 1
      `,
      [cart.id, product_id, boxQuantity ?? null],
    );

    // Delete / remove line
    if (quantity === 0) {
      if (boxQuantity) {
        await db.query(
          `
            DELETE FROM cart_items
            WHERE cart_id = $1
              AND product_id = $2
              AND COALESCE(box_quantity, 0)::numeric = COALESCE($3::numeric, 0::numeric)
          `,
          [cart.id, product_id, boxQuantity ?? null],
        );
      } else if (existingItem) {
        await db.query('DELETE FROM cart_items WHERE id = $1', [existingItem.id]);
      } else {
        await db.query(
          `
            DELETE FROM cart_items
            WHERE cart_id = $1 AND product_id = $2
          `,
          [cart.id, product_id],
        );
      }

      await db.query(
        'UPDATE carts SET updated_at = NOW() WHERE id = $1',
        [cart.id],
      );
      await db.query('COMMIT');

      const counts = await getCartCounts(db, cart.id);
      return res.status(200).json({
        success: true,
        action: 'removed',
        cart_id: cart.id,
        product_id,
        quantity: 0,
        ...counts,
      });
    }

    const product = await getStoreProduct(db, product_id, storeId);
    if (!product) {
      throw new ServerError('NOT_FOUND', 'Product not found');
    }

    const linePrice = await getEcommerceCartLinePrice(
      db,
      storeId,
      product_id,
      product.unit_price ?? product.price,
      boxQuantity ?? existingItem?.box_quantity,
      quantity,
    );

    if (!linePrice.ok) {
      throw new ServerError('INVALID_DATA', linePrice.message);
    }

    const resolvedBoxQty = linePrice.box_quantity;

    const avail = await getAvailableBoxesForCart(db, {
      storeId,
      productId: product_id,
      boxQuantity: resolvedBoxQty,
      cartId: cart.id,
    });
    if (quantity > avail.availableBoxes) {
      const productName = product.product_title || product.name || 'This product';
      throw new ServerError(
        'OUT_OF_STOCK',
        `"${productName}" — only ${avail.availableBoxes} box(es) available in stock.`,
        {
          product_id,
          product_name: productName,
          box_quantity: resolvedBoxQty,
          requested: quantity,
          available: avail.availableBoxes,
        },
      );
    }

    const matchedItem = await db.queryOne(
      `
        SELECT id
        FROM cart_items
        WHERE cart_id = $1
          AND product_id = $2
          AND COALESCE(box_quantity, 0)::numeric = COALESCE($3::numeric, 0::numeric)
      `,
      [cart.id, product_id, resolvedBoxQty],
    );

    const action = matchedItem ? 'updated' : 'added';

    if (matchedItem) {
      await db.query(
        `
          UPDATE cart_items
          SET quantity = $1,
              box = $2,
              price = $3,
              updated_at = NOW()
          WHERE id = $4
        `,
        [quantity, quantity, linePrice.price, matchedItem.id],
      );
    } else {
      await db.query(
        `
          INSERT INTO cart_items (cart_id, product_id, quantity, box, box_quantity, price)
          VALUES ($1, $2, $3, $4, $5, $6)
        `,
        [cart.id, product_id, quantity, quantity, resolvedBoxQty, linePrice.price],
      );
    }

    await db.query(
      'UPDATE carts SET updated_at = NOW() WHERE id = $1',
      [cart.id],
    );

    await db.query('COMMIT');

    const counts = await getCartCounts(db, cart.id);
    return res.status(200).json({
      success: true,
      action,
      cart_id: cart.id,
      product_id,
      quantity,
      box_quantity: resolvedBoxQty,
      price: linePrice.price,
      line_total: Number((Number(linePrice.price) * quantity).toFixed(2)),
      available_stock: avail.availableBoxes,
      ...counts,
    });
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    next(error);
  }
};
