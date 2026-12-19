const Vars = require('@/config/var');
const ServerError = require('@/utils/serverError');
const { toWaChatId, isValidWaChatId } = require('./helpers');

const isEnabled = () => Boolean(Vars.whatsapp.service && Vars.whatsapp.backendUrl);

function baseUrl() {
  return Vars.whatsapp.backendUrl.replace(/\/$/, '').replace('localhost', '127.0.0.1');
}

async function apiRequest(method, path, body) {
  if (!isEnabled()) {
    throw new ServerError('NOT_FOUND', 'Whatsapp service is not enabled');
  }

  const options = {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Internal-Key': Vars.whatsapp.internalKey,
    },
  };

  if (body !== undefined) {
    options.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(`${baseUrl()}/internal/v1${path}`, options);
  } catch (err) {
    throw new ServerError('ERROR', `WhatsApp backend unreachable: ${err.message}`);
  }

  if (res.status === 204) return null;

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }

  if (!res.ok) {
    const message = data?.message || `WhatsApp backend error (${res.status})`;
    if (res.status === 404) throw new ServerError('NOT_FOUND', message);
    if (res.status === 401 || res.status === 403) throw new ServerError('FORBIDDEN', message);
    if (res.status === 409 || res.status === 400) throw new ServerError('INVALID_DATA', message);
    throw new ServerError('ERROR', message);
  }

  return data;
}

async function listDevices(storeId = null) {
  const query = storeId ? `?store_id=${encodeURIComponent(storeId)}` : '';
  return apiRequest('GET', `/devices${query}`);
}

async function createDevice(name, storeId = null) {
  return apiRequest('POST', '/devices', { name, store_id: storeId });
}

async function getDevice(id) {
  return apiRequest('GET', `/devices/${id}`);
}

async function updateDevice(id, name) {
  return apiRequest('PUT', `/devices/${id}`, { name });
}

async function deleteDevice(id) {
  return apiRequest('DELETE', `/devices/${id}`);
}

async function activateDevice(id) {
  return apiRequest('POST', `/devices/${id}/activate`);
}

async function getDeviceStatus(id) {
  return apiRequest('GET', `/devices/${id}/status`);
}

async function sendText(deviceId, chatId, text) {
  return apiRequest('POST', '/send/text', {
    device_id: deviceId,
    chat_id: chatId,
    text,
  });
}

async function sendMedia(deviceId, chatId, { mime_type, data_base64, filename, caption }) {
  return apiRequest('POST', '/send/media', {
    device_id: deviceId,
    chat_id: chatId,
    mime_type,
    data_base64,
    filename,
    caption,
  });
}

async function isValidWhatsappId(id) {
  try {
    await getDevice(id);
    return true;
  } catch (err) {
    if (err instanceof ServerError && err.code === 'NOT_FOUND') return false;
    throw err;
  }
}

module.exports = {
  isEnabled,
  listDevices,
  createDevice,
  getDevice,
  updateDevice,
  deleteDevice,
  activateDevice,
  getDeviceStatus,
  sendText,
  sendMedia,
  isValidWhatsappId,
  toWaChatId,
  isValidWaChatId,
};
