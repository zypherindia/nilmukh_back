const { GetObjectCommand } = require('@aws-sdk/client-s3');
const AWS = require('@/service/aws');
const Vars = require('@/config/var');
const whatsappProxy = require('@/service/whatsappProxy');
const ServerError = require('@/utils/serverError');
const Logger = require('@/service/logger');

const PHOTO_CHAIN_TYPES = [
  'customer_to_same_store_supplier',
  'customer_to_another_store_supplier',
];

function formatSettlementTime(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function buildCaption(settlement) {
  const amount = Number(settlement.amount).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const serial = settlement.serial_number ? `#${settlement.serial_number}` : '';
  const remark = settlement.remark?.trim();
  const createdAt = formatSettlementTime(settlement.created_at);
  return [
    `Chain settlement ${serial}`.trim(),
    `Amount: ₹${amount}`,
    createdAt ? `Created: ${createdAt}` : null,
    remark ? `Remark: ${remark}` : null,
  ].filter(Boolean).join('\n');
}

async function buildMediaFromPhotoUrl(photoUrl) {
  const key = AWS.resolveS3Key(photoUrl);
  if (!key) throw new ServerError('INVALID_DATA', 'Invalid settlement photo URL');

  const response = await AWS.s3.send(new GetObjectCommand({
    Bucket: Vars.aws.s3.bucket,
    Key: key,
  }));

  const chunks = [];
  for await (const chunk of response.Body) {
    chunks.push(chunk);
  }
  const buffer = Buffer.concat(chunks);
  const mimeType = response.ContentType || 'image/jpeg';
  const ext = (mimeType.split('/')[1] || 'jpg').replace('jpeg', 'jpg');

  return {
    mime_type: mimeType,
    data_base64: buffer.toString('base64'),
    filename: `chain-settlement.${ext}`,
  };
}

async function getPayeePartyWhatsapp(db, payeePartyId) {
  return db.queryOne(`
    SELECT
      p.id,
      p.phone_number,
      p.store_id,
      s.whatsapp_id
    FROM parties p
    JOIN stores s ON s.id = p.store_id
    WHERE p.id = $1
  `, [payeePartyId]);
}

async function sendChainSettlementPhoto({ db, settlement, strict = false }) {
  try {
    if (!whatsappProxy.isEnabled()) {
      if (strict) throw new ServerError('NOT_FOUND', 'Whatsapp service is not enabled');
      return false;
    }
    if (!PHOTO_CHAIN_TYPES.includes(settlement.chain_type)) {
      if (strict) throw new ServerError('INVALID_DATA', 'Photo share is not available for this settlement type');
      return false;
    }
    if (!settlement.photo_url || !settlement.payee_party_id) {
      if (strict) throw new ServerError('INVALID_DATA', 'Settlement photo or supplier not found');
      return false;
    }

    const party = await getPayeePartyWhatsapp(db, settlement.payee_party_id);
    if (!party) {
      if (strict) throw new ServerError('NOT_FOUND', 'Supplier party not found');
      return false;
    }
    if (!party.whatsapp_id || !(await whatsappProxy.isValidWhatsappId(party.whatsapp_id))) {
      if (strict) throw new ServerError('NOT_FOUND', 'WhatsApp is not connected for supplier store');
      Logger.info('[chainSettlement] WhatsApp share skipped: store client not linked');
      return false;
    }

    const status = await whatsappProxy.getDeviceStatus(party.whatsapp_id);
    if (!status?.ready) {
      if (strict) throw new ServerError('INVALID_DATA', 'WhatsApp client is not connected');
      Logger.info('[chainSettlement] WhatsApp share skipped: client not ready');
      return false;
    }

    const chatId = whatsappProxy.toWaChatId(party.phone_number);
    if (!chatId) {
      if (strict) throw new ServerError('INVALID_DATA', 'Invalid supplier phone number');
      return false;
    }

    const media = await buildMediaFromPhotoUrl(settlement.photo_url);
    await whatsappProxy.sendMedia(party.whatsapp_id, chatId, {
      ...media,
      caption: buildCaption(settlement),
    });
    return true;
  } catch (err) {
    if (strict) throw err;
    Logger.warn(`[chainSettlement] WhatsApp photo send failed: ${err?.message || err}`);
    return false;
  }
}

module.exports = { sendChainSettlementPhoto, PHOTO_CHAIN_TYPES };
