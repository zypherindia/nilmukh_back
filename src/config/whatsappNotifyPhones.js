/** Parse MESSAGE_WHATSAPP_NO — comma-separated or JSON array. Sent on every store's alerts. */
function parseMessageWhatsappNos() {
  const raw = process.env.MESSAGE_WHATSAPP_NO;
  if (!raw || !String(raw).trim()) return [];

  const trimmed = String(raw).trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((p) => String(p).trim()).filter(Boolean);
      }
    } catch {
      // fall through to comma split
    }
  }

  return trimmed.split(',').map((p) => p.trim()).filter(Boolean);
}

module.exports = { parseMessageWhatsappNos };
