const Joi = require('joi');
const ServerError = require('@/utils/serverError');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { resolveTempLink } = require('./tempLinkToken');

exports.validationSchema = {
  body: Joi.object({
    token: Joi.string().required(),
    items: Joi.array()
      .items(
        Joi.object({
          id: Schema.uuid().required(),
          quantity: Joi.number().min(0).required(),
        }),
      )
      .min(1)
      .required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { token, items } = req.body;
  const db = await Database.getConnection();

  try {
    const { tempLink } = await resolveTempLink(db, token);

    if (tempLink.is_consumed) {
      throw new ServerError('INVALID_DATA', 'Order already placed using this link');
    }

    const uniqueItemIds = [...new Set(items.map((item) => item.id))];
    if (uniqueItemIds.length !== items.length) {
      throw new ServerError('INVALID_DATA', 'Duplicate product items are not allowed');
    }

    const existingItems = await db.queryAll(
      `
        SELECT id
        FROM party_temp_link_items
        WHERE party_temp_link_id = $1 AND id = ANY($2::uuid[])
      `,
      [tempLink.id, uniqueItemIds],
    );

    if (existingItems.length !== uniqueItemIds.length) {
      throw new ServerError('INVALID_DATA', 'Some items do not belong to this temp link');
    }

    await db.query('BEGIN');
    try {
      for (const item of items) {
        await db.query(
          `
            UPDATE party_temp_link_items
            SET requirement = $1
            WHERE id = $2 AND party_temp_link_id = $3
          `,
          [String(item.quantity), item.id, tempLink.id],
        );
      }
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }

    return res.status(200).json({ message: 'Items updated successfully' });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
