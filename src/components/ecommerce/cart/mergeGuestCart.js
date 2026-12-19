const Joi = require("joi");
const Schema = require("@/config/validationSchema");
const {
  getOrCreateActiveCart,
  getStoreProductByPassCheck,
  getCartSummary,
} = require("./cart.helper");
const {
  getEcommerceCartLinePrice,
} = require("@/components/ecommerce/product/ecommerceProductPrice.helper");
const {
  recoverPendingCapturedPayment,
} = require("@/components/ecommerce/payment/payment.helper");

exports.validationSchema = {
  body: Joi.object({
    items: Joi.array()
      .items(
        Joi.object({
          product_id: Schema.uuid().required(),
          quantity: Joi.number().integer().positive().required(),
          box_quantity: Joi.number().integer().positive().optional(),
        }),
      )
      .min(1)
      .max(100)
      .required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { items } = req.body;
  const partyId = req.customer.party_id;
  const storeId = req.customer.store_id;

  try {
    try {
      await recoverPendingCapturedPayment(db, partyId, storeId);
    } catch (recoverError) {
      console.warn(
        "recoverPendingCapturedPayment skipped during guest cart merge:",
        recoverError?.message || recoverError,
      );
    }
    await db.query("BEGIN");

    const cart = await getOrCreateActiveCart(db, partyId, storeId);

    for (const line of items) {
      const productId = line.product_id;
      const addQty = line.quantity;
      const boxQuantity = line.box_quantity;

      const product = await getStoreProductByPassCheck(db, productId, storeId);
      if (!product) {
        await db.query(
          `DELETE FROM cart_items WHERE cart_id = $1 AND product_id = $2`,
          [cart.id, productId],
        );
        continue;
      }

      const existingItem = await db.queryOne(
        `
          SELECT id, quantity, box_quantity
          FROM cart_items
          WHERE cart_id = $1
            AND product_id = $2
            AND COALESCE(box_quantity, 0)::numeric = COALESCE($3::numeric, 0::numeric)
          ORDER BY updated_at DESC
          LIMIT 1
        `,
        [cart.id, productId, boxQuantity ?? null],
      );

      const desiredQty = (existingItem?.quantity ?? 0) + addQty;

      const linePrice = await getEcommerceCartLinePrice(
        db,
        storeId,
        productId,
        product.unit_price ?? product.price,
        boxQuantity ?? existingItem?.box_quantity,
        Math.max(1, desiredQty),
        { skipStockCheck: true },
      );

      if (!linePrice.ok) {
        continue;
      }

      const resolvedBoxQty = linePrice.box_quantity;
      const nextQuantity = desiredQty;
      if (nextQuantity < 1) {
        continue;
      }

      const matchedItem = await db.queryOne(
        `
          SELECT id
          FROM cart_items
          WHERE cart_id = $1
            AND product_id = $2
            AND COALESCE(box_quantity, 0)::numeric = COALESCE($3::numeric, 0::numeric)
        `,
        [cart.id, productId, resolvedBoxQty],
      );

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
          [nextQuantity, nextQuantity, linePrice.price, matchedItem.id],
        );
      } else {
        await db.query(
          `
            INSERT INTO cart_items (cart_id, product_id, quantity, box, box_quantity, price)
            VALUES ($1, $2, $3, $4, $5, $6)
          `,
          [
            cart.id,
            productId,
            nextQuantity,
            nextQuantity,
            resolvedBoxQty,
            linePrice.price,
          ],
        );
      }
    }

    await db.query("UPDATE carts SET updated_at = NOW() WHERE id = $1", [
      cart.id,
    ]);

    await db.query("COMMIT");

    const summary = await getCartSummary(db, partyId, storeId);
    return res.status(200).json({ cart: summary });
  } catch (error) {
    await db.query("ROLLBACK");
    next(error);
  }
};
