const Database = require('@/service/database');
const whatsappProxy = require('@/service/whatsappProxy');
const AWS = require('@/service/aws');

const logoUrl = (logo) => {
  if (!logo) return null;
  return String(logo).startsWith('http') ? logo : AWS.generateS3Url(AWS.resolveS3Key(logo));
};

async function getWhatsappMeta(whatsappId) {
  if (!whatsappId) return null;
  try {
    return await whatsappProxy.getDevice(whatsappId);
  } catch {
    return null;
  }
}

exports.controller = async (req, res, next) => {
  const db = await Database.getConnection();

  try {
    const stores = await db.queryAll(`
      SELECT
        s.*,
        pa.name AS primary_account_name,
        pa.type AS primary_account_type
      FROM stores s
      LEFT JOIN accounts pa ON pa.id = s.primary_account_id
      ORDER BY s.created_at ASC
    `);

    const enriched = await Promise.all(stores.map(async (store) => ({
      ...store,
      logo: logoUrl(store.logo),
      has_permission: req.user.is_root_user
        || req.user.permissions.some((p) => p.store_id === store.id),
      whatsapp: await getWhatsappMeta(store.whatsapp_id),
    })));

    res.status(200).json(enriched);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
