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

module.exports = {
  toWaChatId,
  isValidWaChatId,
};
