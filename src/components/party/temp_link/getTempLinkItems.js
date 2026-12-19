const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { resolveTempLink } = require('./tempLinkToken');

exports.validationSchema = {
  query: Joi.object({
    token: Joi.string().required(),
    limit: Schema.pagination.limit(),
    offset: Schema.pagination.offset(),
  }),
};

exports.controller = async (req, res, next) => {
  const { token, limit = 30, offset = 0 } = req.customQuery;

  const Database = require('@/service/database');
  const db = await Database.getConnection();
  try {
    const { endTime, tempLink } = await resolveTempLink(db, token);

    const order = await db.queryOne(
      'SELECT id, order_number FROM orders WHERE party_temp_link_id = $1',
      [tempLink.id],
    );

    const items = await db.queryAll(
      `
        SELECT
          ptli.id,
          p.id AS product_id,
          p.name AS product_name,
          pi.image AS product_image,
          COALESCE(NULLIF(TRIM(ptli.requirement), '')::numeric, 0) AS boxes,
          COALESCE(
            NULLIF((
              SELECT b.qty_per_box
              FROM barcodes b
              WHERE b.product_id = p.id
                AND COALESCE(b.qty_per_box, 0) > 0
              ORDER BY b.created_at DESC
              LIMIT 1
            ), 0),
            1
          )::numeric AS box_quantity,
          ptli.rate
        FROM party_temp_link_items ptli
        LEFT JOIN products p ON p.id = ptli.product_id
        LEFT JOIN LATERAL (
          SELECT image
          FROM product_images
          WHERE product_id = p.id
          ORDER BY is_primary DESC, id ASC
          LIMIT 1
        ) pi ON TRUE
        WHERE ptli.party_temp_link_id = $1
        ORDER BY p.name ASC, ptli.id ASC
        LIMIT $2 OFFSET $3
      `,
      [tempLink.id, limit, offset],
    );

    res.status(200).json({
      party_id: tempLink.party_id,
      token: tempLink.token,
      end_time: endTime.toISOString(),
      is_consumed: Boolean(tempLink.is_consumed),
      order_number: order?.order_number ?? null,
      items,
    });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
