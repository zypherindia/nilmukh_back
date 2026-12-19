const { notifyActivity } = require('@/service/whatsappActivityNotify');

/** Fire-and-forget daily activity audit row. */
function auditNotify(payload) {
  notifyActivity(payload).catch(() => {});
}

module.exports = { auditNotify };
