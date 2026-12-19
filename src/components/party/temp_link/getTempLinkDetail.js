const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
    temp_link_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, temp_link_id } = req.params;

  req.user.permissionCheck(store_id, 'party.temp_link.read');

  const link = await db.queryOne(
    'SELECT * FROM party_temp_link WHERE id = $1 AND store_id = $2',
    [temp_link_id, store_id],
  );
  if (!link) throw new ServerError('NOT_FOUND', 'Temp link not found');

  const activeParty = await db.queryOne(
    'SELECT id FROM parties WHERE id = $1 AND is_deleted = false',
    [link.party_id],
  );
  if (!activeParty) throw new ServerError('NOT_FOUND', 'Temp link not found');

  const parties = await db.queryAll(`
    SELECT p.id, p.name, p.phone_number, p.type
    FROM party_temp_link_parties ptlp
    JOIN parties p ON p.id = ptlp.party_id AND p.is_deleted = false
    WHERE ptlp.party_temp_link_id = $1
    ORDER BY p.name ASC
  `, [temp_link_id]);

  const linkProducts = await db.queryAll(`
    SELECT
      ptli.id AS item_id,
      p.id,
      p.name,
      ptli.rate,
      pc.name AS category_name,
      spc.name AS sub_category_name,
      pi.image AS product_image
    FROM party_temp_link_items ptli
    JOIN products p ON p.id = ptli.product_id
    LEFT JOIN product_categories pc ON p.category_id = pc.id
    LEFT JOIN product_categories spc ON p.sub_category_id = spc.id
    LEFT JOIN LATERAL (
      SELECT image
      FROM product_images
      WHERE product_id = p.id
      ORDER BY is_primary DESC, id ASC
      LIMIT 1
    ) pi ON TRUE
    WHERE ptli.party_temp_link_id = $1
    ORDER BY p.name ASC
  `, [temp_link_id]);

  const partiesWithProducts = parties.map((party) => ({
    ...party,
    products: linkProducts,
  }));

  const createdAt = link.created_at ? new Date(link.created_at) : null;
  const minutes = Number(link.time_limit_minutes);
  let is_expired = false;
  let expires_at = null;
  if (createdAt && Number.isFinite(minutes)) {
    const expiresAtMs = createdAt.getTime() + minutes * 60 * 1000;
    is_expired = Date.now() >= expiresAtMs;
    expires_at = new Date(expiresAtMs).toISOString();
  }

  res.status(200).json({
    ...link,
    is_expired,
    expires_at,
    parties: partiesWithProducts,
  });
};
