const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const Database = require('@/service/database');
const jwt = require('@/utils/jwtToken');

const PRICE_TYPES = ['wholes_seller', 'retailer', 'reseller'];

const RATE_SQL = `
  CASE $5::text
    WHEN 'retailer' THEN COALESCE(ppp.price, psd.retailer_price, psd.price, 0)
    WHEN 'reseller' THEN COALESCE(ppp.price, psd.resailer_price, 0)
    ELSE COALESCE(ppp.price, psd.wholes_saller_price, 0)
  END
`;

exports.validationSchema = {
  body: Joi.object({
    party_ids: Joi.array().items(Schema.uuid().required()).min(1).required(),
    time_limit_minutes: Joi.number().integer().min(1).required(),
    product_ids: Joi.array().items(Schema.uuid().required()).min(1).required(),
    price_type: Joi.string().valid(...PRICE_TYPES).default('wholes_seller'),
  }),
};

async function createLinkForParty(db, partyId, storeId, productIds, timeLimitMinutes, endTimeMs, priceType) {
  const tempLink = await db.queryOne(`
    INSERT INTO party_temp_link (party_id, store_id, token, time_limit_minutes)
    VALUES ($1, $2, gen_random_uuid()::text, $3)
    RETURNING *
  `, [partyId, storeId, timeLimitMinutes]);

  const token = jwt.encode(
    { t: 'ptl', l: tempLink.id, e: endTimeMs },
    { expiresIn: `${timeLimitMinutes}m` },
  );

  await db.query('UPDATE party_temp_link SET token = $1 WHERE id = $2', [token, tempLink.id]);

  await db.query(
    `
      INSERT INTO party_temp_link_parties (party_temp_link_id, party_id)
      VALUES ($1, $2)
      ON CONFLICT DO NOTHING
    `,
    [tempLink.id, partyId],
  );

  await db.query(`
    INSERT INTO party_temp_link_items (party_temp_link_id, product_id, rate, requirement)
    SELECT $1, p.id, ${RATE_SQL}, NULL
    FROM products p
    LEFT JOIN product_party_price ppp ON ppp.product_id = p.id AND ppp.party_id = $4
    LEFT JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $3
    WHERE p.id = ANY($2::uuid[])
  `, [tempLink.id, productIds, storeId, partyId, priceType]);

  return {
    ...tempLink,
    token,
    end_time: new Date(endTimeMs).toISOString(),
    party_id: partyId,
    party_ids: [partyId],
  };
}

exports.controller = async (req, res, next) => {
  const { party_ids, time_limit_minutes, product_ids, price_type = 'wholes_seller' } = req.body;
  const uniquePartyIds = [...new Set(party_ids)];

  const db = await Database.getConnection();
  try {
    const parties = await db.queryAll(
      'SELECT id, store_id, type FROM parties WHERE id = ANY($1::uuid[]) AND is_deleted = false',
      [uniquePartyIds],
    );

    if (parties.length !== uniquePartyIds.length) {
      throw new ServerError('NOT_FOUND', 'One or more parties not found');
    }

    const storeId = parties[0].store_id;
    if (parties.some((p) => p.store_id !== storeId)) {
      throw new ServerError('INVALID_DATA', 'All parties must belong to the same store');
    }

    req.user.permissionCheck(storeId, 'party.temp_link.create');

    const uniqueProductIds = [...new Set(product_ids)];

    const matchedProducts = await db.queryOne(`
      SELECT COUNT(*)::int AS total
      FROM products p
      WHERE p.id = ANY($1::uuid[])
    `, [uniqueProductIds]);

    if (matchedProducts.total !== uniqueProductIds.length) {
      throw new ServerError('INVALID_DATA', 'Some products are invalid');
    }

    const endTimeMs = Date.now() + time_limit_minutes * 60 * 1000;

    await db.query('BEGIN');
    try {
      const links = [];
      for (const party of parties) {
        links.push(
          await createLinkForParty(
            db,
            party.id,
            storeId,
            product_ids,
            time_limit_minutes,
            endTimeMs,
            price_type,
          ),
        );
      }
      await db.query('COMMIT');

      res.status(200).json({ links, count: links.length });
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
