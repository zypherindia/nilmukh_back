const Database = require('@/service/database');
const whatsappProxy = require('@/service/whatsappProxy');
const { buildMessage } = require('@/config/activityNotifyMessages');
const { getRecipients } = require('@/service/whatsappActivityNotify.recipients');
const Logger = require('@/service/logger');
const { recordActivityAudit } = require('@/service/activityAuditLog');

async function logActivity(db, row) {
  await db.namedQueryOne(
    `
    INSERT INTO whatsapp_activity_log (
      store_id, actor_user_id, recipient_user_id, recipient_phone,
      module, action, entity_id, message, status, error
    ) VALUES (
      $store_id, $actor_user_id, $recipient_user_id, $recipient_phone,
      $module, $action, $entity_id, $message, $status, $error
    )
    `,
    row,
  );
}

async function logStoreSkip(db, payload, reason) {
  await logActivity(db, {
    store_id: payload.storeId,
    actor_user_id: payload.actorUserId || null,
    recipient_user_id: null,
    recipient_phone: null,
    module: payload.module,
    action: payload.action,
    entity_id: payload.entityId || null,
    message: reason,
    status: 'skipped',
    error: reason,
  });
}

async function notifyActivity(payload) {
  if (!payload?.storeId) return;

  // Always record internal audit row (even if WhatsApp is off).
  recordActivityAudit({
    storeId: payload.storeId,
    referenceType: payload.module,
    referenceId: payload.entityId || null,
    action: payload.action,
    actorUserId: payload.actorUserId || null,
    summary: payload.summary || {},
    meta: payload.meta || payload.summary?.meta || {},
    oldData: payload.oldData || null,
    newData: payload.newData || null,
  }).catch(() => {});

  if (!whatsappProxy.isEnabled()) return;

  const db = await Database.getConnection();
  try {
    const store = await db.queryOne(
      `
      SELECT id, name, whatsapp_id, COALESCE(activity_whatsapp_notify, true) AS activity_whatsapp_notify
      FROM stores WHERE id = $1
      `,
      [payload.storeId],
    );
    if (!store?.activity_whatsapp_notify) {
      await logStoreSkip(db, payload, 'store_notify_off');
      return;
    }
    if (!store.whatsapp_id) {
      await logStoreSkip(db, payload, 'no_whatsapp_device');
      return;
    }

    let meta;
    try {
      meta = await whatsappProxy.getDevice(store.whatsapp_id);
    } catch {
      await logStoreSkip(db, payload, 'client_unavailable');
      return;
    }
    if (!meta || meta.status !== 'active') {
      await logStoreSkip(db, payload, 'client_inactive');
      return;
    }

    const actor = payload.actorUserId
      ? await db.queryOne('SELECT name FROM users WHERE id = $1', [payload.actorUserId])
      : null;
    const text = buildMessage({
      storeName: store.name,
      module: payload.module,
      action: payload.action,
      summary: payload.summary || {},
      actorName: actor?.name,
    });
    Logger.info(`[whatsappActivityNotify] message:\n${text}`);

    const recipients = await getRecipients(db, payload.storeId);
    if (!recipients.length) return;

    for (const r of recipients) {
      const waId = whatsappProxy.toWaChatId(r.phone_number);
      const base = {
        store_id: payload.storeId,
        actor_user_id: payload.actorUserId || null,
        recipient_user_id: r.id,
        recipient_phone: r.phone_number,
        module: payload.module,
        action: payload.action,
        entity_id: payload.entityId || null,
        message: text,
      };
      if (!waId) {
        await logActivity(db, { ...base, status: 'skipped', error: 'invalid_phone' });
        continue;
      }
      try {
        await whatsappProxy.sendText(store.whatsapp_id, waId, text);
        await logActivity(db, { ...base, status: 'sent', error: null });
      } catch (err) {
        await logActivity(db, {
          ...base,
          status: 'failed',
          error: err?.message || 'send_failed',
        });
      }
    }
  } catch (err) {
    console.error('[whatsappActivityNotify]', err?.message || err);
  } finally {
    db.release();
  }
}

module.exports = { notifyActivity };
