const whatsappProxy = require('@/service/whatsappProxy');
const ServerError = require('@/utils/serverError');

async function getStoreWhatsappId(db, storeId) {
  const row = await db.queryOne('SELECT whatsapp_id FROM stores WHERE id = $1', [storeId]);
  return row?.whatsapp_id || null;
}

function filterDevicesForStore(devices, storeId, linkedWhatsappId) {
  return devices.filter(
    (d) => d.store_id === storeId || d.id === linkedWhatsappId,
  );
}

async function listDevicesForStore(db, storeId) {
  const linkedId = await getStoreWhatsappId(db, storeId);
  const devices = await whatsappProxy.listDevices();
  return filterDevicesForStore(devices, storeId, linkedId);
}

async function assertStoreOwnsDevice(db, storeId, whatsappId) {
  const linkedId = await getStoreWhatsappId(db, storeId);
  const meta = await whatsappProxy.getDevice(whatsappId);
  if (!meta) throw new ServerError('NOT_FOUND', 'WhatsApp device not found');
  if (meta.store_id !== storeId && linkedId !== whatsappId) {
    throw new ServerError('FORBIDDEN', 'WhatsApp device does not belong to this store');
  }
}

module.exports = {
  getStoreWhatsappId,
  listDevicesForStore,
  assertStoreOwnsDevice,
};
