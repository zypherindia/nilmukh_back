const Joi = require('joi');
const bcrypt = require('bcryptjs');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const jwt = require('@/utils/jwtToken');
const Schema = require('@/config/validationSchema');
const { resolveTempLink } = require('./tempLinkToken');
const { createOrderFromTempLink } = require('./createOrderFromTempLink');

exports.validationSchema = {
  body: Joi.object({
    token: Joi.string().required(),
    verification_token: Joi.string().required(),
    code: Joi.string().length(6).required(),
    items: Joi.array()
      .items(
        Joi.object({
          id: Schema.uuid().required(),
          quantity: Joi.number().min(0).required(),
        })
      )
      .min(1)
      .required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { token, verification_token, code, items } = req.body;
  const db = await Database.getConnection();

  try {
    const { tempLink } = await resolveTempLink(db, token);

    if (tempLink.is_consumed) {
      throw new ServerError('INVALID_DATA', 'This link has already been used to place an order');
    }

    const verificationPayload = jwt.decode(verification_token);
    if (!verificationPayload || verificationPayload?.type !== "party_temp_link_otp") {
      throw new ServerError("INVALID_DATA", "Invalid verification token");
    }

    const tokenTempLinkId = verificationPayload?.data?.temp_link_id;
    if (tokenTempLinkId !== tempLink.id) {
      throw new ServerError("INVALID_DATA", "Verification token mismatch");
    }

    const tokenData = await db.queryOne(
      `
        SELECT token, code, meta, expires_at
        FROM tokens
        WHERE token = $1 AND expires_at > NOW()
      `,
      [verification_token]
    );
    if (!tokenData) throw new ServerError("INVALID_DATA", "Verification token expired");

    const retryCount = Number(tokenData.meta?.retry_count || 0);
    if (retryCount >= 3) {
      throw new ServerError("ERROR", "You have exceeded the maximum number of attempts");
    }

    const isValidCode = await bcrypt.compare(code, tokenData.code || "");
    if (!isValidCode) {
      await db.query(
        "UPDATE tokens SET meta = $1 WHERE token = $2",
        [{ ...tokenData.meta, retry_count: retryCount + 1 }, verification_token]
      );
      throw new ServerError("INVALID_DATA", `Invalid code, now you have ${2 - retryCount} attempts left`);
    }

    const uniqueItemIds = [...new Set(items.map((item) => item.id))];
    if (uniqueItemIds.length !== items.length) {
      throw new ServerError("INVALID_DATA", "Duplicate product items are not allowed");
    }

    const existingItems = await db.queryAll(
      `
        SELECT id
        FROM party_temp_link_items
        WHERE party_temp_link_id = $1 AND id = ANY($2::uuid[])
      `,
      [tempLink.id, uniqueItemIds]
    );
    if (existingItems.length !== uniqueItemIds.length) {
      throw new ServerError("INVALID_DATA", "Some items do not belong to this temp link");
    }

    await db.query("BEGIN");
    try {
      for (const item of items) {
        await db.query(
          `
            UPDATE party_temp_link_items
            SET requirement = $1
            WHERE id = $2 AND party_temp_link_id = $3
          `,
          [String(item.quantity), item.id, tempLink.id]
        );
      }

      await db.query(
        `
          UPDATE tokens
          SET consumed_at = NOW(), status = 'VERIFIED'
          WHERE token = $1
        `,
        [verification_token]
      );

      const order = await createOrderFromTempLink(db, tempLink);

      await db.query("COMMIT");

      return res.status(200).json({
        message: "Order placed successfully",
        order: { id: order.id, order_number: order.order_number },
      });
    } catch (err) {
      await db.query("ROLLBACK");
      throw err;
    }
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
