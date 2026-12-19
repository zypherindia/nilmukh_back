const Logger = require('@/service/logger');

/** @type {RegExp} */
const WA_CHAT_ID_RE = /^(\d{10,15})@(c\.us|g\.us|s\.whatsapp\.net)$/;

/**
 * Build a WhatsApp user chat id from a phone number (India default +91).
 * @param {string|number} phone
 * @returns {string|null}
 */
function toWaChatId(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.length < 10) return null;
  return `91${digits.slice(-10)}@c.us`;
}

/**
 * @param {string} chatId
 * @returns {boolean}
 */
function isValidWaChatId(chatId) {
  return typeof chatId === 'string' && WA_CHAT_ID_RE.test(chatId);
}

/**
 * @param {import('whatsapp-web.js').Client} client
 * @returns {Promise<boolean>}
 */
async function isClientReady(client) {
  if (!client) return false;
  if (client.info?.wid) return true;
  if (!client.pupPage) return false;
  try {
    const state = await client.getState();
    return state === 'CONNECTED';
  } catch {
    return false;
  }
}

/**
 * Patch in-browser WWebJS.sendSeen to survive WhatsApp Web API changes (e.g. markedUnread).
 * @param {import('whatsapp-web.js').Client} client
 */
async function patchSendSeen(client) {
  if (!client?.pupPage) {
    Logger.warn('[whatsapp] patchSendSeen skipped: puppeteer page not available');
    return;
  }

  try {
    await client.pupPage.evaluate(() => {
      if (!window.WWebJS) return;

      window.WWebJS.sendSeen = async (chatId) => {
        try {
          if (!chatId || typeof chatId !== 'string') {
            console.warn('[WWebJS] sendSeen skipped: invalid chatId', chatId);
            return false;
          }
          if (!chatId.includes('@')) {
            console.warn('[WWebJS] sendSeen skipped: malformed chatId', chatId);
            return false;
          }

          const chat = await window.WWebJS.getChat(chatId, { getAsModel: false });
          if (!chat) {
            console.warn('[WWebJS] sendSeen skipped: chat not found or unloaded', chatId);
            return false;
          }

          const sendSeenFn = window.Store?.SendSeen?.sendSeen;
          if (typeof sendSeenFn !== 'function') {
            console.warn('[WWebJS] sendSeen skipped: Store.SendSeen.sendSeen unavailable');
            return false;
          }

          try {
            window.Store.WAWebStreamModel?.Stream?.markAvailable?.();
            await sendSeenFn.call(window.Store.SendSeen, chat);
            window.Store.WAWebStreamModel?.Stream?.markUnavailable?.();
            return true;
          } catch (apiErr) {
            console.warn(
              '[WWebJS] sendSeen Store API failed (markedUnread etc.):',
              chatId,
              apiErr?.message || apiErr,
            );
            return false;
          }
        } catch (err) {
          console.warn('[WWebJS] sendSeen error:', chatId, err?.message || err);
          return false;
        }
      };
    });
    Logger.info('[whatsapp] WWebJS.sendSeen patched with safe handler');
  } catch (err) {
    Logger.error(`[whatsapp] patchSendSeen failed: ${err?.message || err}`);
  }
}

/**
 * Send a message without marking chat seen; validates chatId and client readiness.
 * @param {import('whatsapp-web.js').Client} client
 * @param {string} chatId
 * @param {string|import('whatsapp-web.js').MessageMedia} content
 * @param {object} [options]
 */
async function safeSendMessage(client, chatId, content, options = {}) {
  if (!isValidWaChatId(chatId)) {
    const msg = `Invalid WhatsApp chatId: ${chatId}`;
    Logger.warn(`[whatsapp] safeSendMessage: ${msg}`);
    throw new Error(msg);
  }

  const ready = await isClientReady(client);
  if (!ready) {
    const msg = 'WhatsApp client is not ready (wait for CONNECTED state)';
    Logger.warn(`[whatsapp] safeSendMessage skipped for ${chatId}: ${msg}`);
    throw new Error(msg);
  }

  const opts = { sendSeen: false, ...options };

  try {
    const result = await client.sendMessage(chatId, content, opts);
    if (!result) {
      Logger.warn(`[whatsapp] sendMessage returned no message for chatId=${chatId}`);
    }
    return result;
  } catch (err) {
    Logger.error(`[whatsapp] sendMessage failed for ${chatId}: ${err?.message || err}`);
    throw err;
  }
}

/**
 * Safe wrapper for Client.sendSeen (optional manual use).
 * @param {import('whatsapp-web.js').Client} client
 * @param {string} chatId
 */
async function safeSendSeen(client, chatId) {
  if (!isValidWaChatId(chatId)) {
    Logger.warn(`[whatsapp] safeSendSeen: invalid chatId ${chatId}`);
    return false;
  }
  if (!(await isClientReady(client))) {
    Logger.warn(`[whatsapp] safeSendSeen skipped: client not ready (${chatId})`);
    return false;
  }
  try {
    return await client.sendSeen(chatId);
  } catch (err) {
    Logger.warn(`[whatsapp] safeSendSeen failed for ${chatId}: ${err?.message || err}`);
    return false;
  }
}

module.exports = {
  toWaChatId,
  isValidWaChatId,
  isClientReady,
  patchSendSeen,
  safeSendMessage,
  safeSendSeen,
};
