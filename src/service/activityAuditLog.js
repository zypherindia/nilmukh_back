const Database = require('@/service/database');

function isProductModule(referenceType) {
  const v = String(referenceType || '').toLowerCase().trim();
  return v === 'product'
    || v.startsWith('product_')
    || v.startsWith('product-')
    || v.startsWith('product/');
}

async function insertAuditRow(db, row) {
  await db.namedQueryOne(
    `
      INSERT INTO activity_audit_logs (
        store_id, reference_type, reference_id, reference_label, action, summary,
        meta, old_data, new_data, ip, user_agent,
        created_by, updated_by
      ) VALUES (
        $store_id, $reference_type, $reference_id, $reference_label, $action, $summary,
        $meta, $old_data, $new_data, $ip, $user_agent,
        $created_by, $updated_by
      )
      RETURNING id
    `,
    row,
  );
}

/**
 * Record an activity row for daily reports.
 * Intentionally ignores product CRUD (referenceType starts with "product").
 */
async function recordActivityAudit(payload, options = {}) {
  const storeId = payload?.storeId || payload?.store_id;
  const referenceType = payload?.referenceType || payload?.reference_type || payload?.module;
  if (!storeId || !referenceType) return;
  if (isProductModule(referenceType)) return;

  const action = String(payload?.action || '');
  const summary = payload?.summary || {};
  const meta = {
    ...(summary?.meta && typeof summary.meta === 'object' ? summary.meta : {}),
    ...(payload?.meta && typeof payload.meta === 'object' ? payload.meta : {}),
  };
  if (summary.serial !== undefined && summary.serial !== null && meta.serial === undefined) {
    meta.serial = summary.serial;
  }
  if (summary.amount !== undefined && summary.amount !== null && meta.amount === undefined) {
    meta.amount = summary.amount;
  }

  let oldData = payload?.oldData || payload?.old_data || null;
  let newData = payload?.newData || payload?.new_data || null;
  if (!newData && action === 'create' && meta && Object.keys(meta).length > 0) {
    newData = meta;
  }
  if (!newData && action === 'create' && summary && Object.keys(summary).length > 0) {
    const { meta: _m, ...summaryWithoutMeta } = summary;
    if (Object.keys(summaryWithoutMeta).length > 0) {
      newData = { ...summaryWithoutMeta, ...meta };
    }
  }

  const row = {
    store_id: storeId,
    reference_type: String(referenceType),
    reference_id: payload?.referenceId || payload?.reference_id || payload?.entityId || null,
    reference_label: payload?.referenceLabel || payload?.reference_label || summary?.label || null,
    action,
    summary,
    meta,
    old_data: oldData,
    new_data: newData,
    ip: payload?.ip || null,
    user_agent: payload?.userAgent || payload?.user_agent || null,
    created_by: payload?.createdBy || payload?.created_by || payload?.actorUserId || payload?.actor_user_id || null,
    updated_by: payload?.updatedBy || payload?.updated_by || payload?.actorUserId || payload?.actor_user_id || null,
  };

  // allow callers to pass an existing db (within tx)
  const externalDb = options.db;
  if (externalDb) {
    try {
      await insertAuditRow(externalDb, row);
    } catch {
      // ignore if migration not applied yet
    }
    return;
  }

  const db = await Database.getConnection();
  try {
    await insertAuditRow(db, row);
  } catch {
    // ignore if migration not applied yet
  } finally {
    db.release();
  }
}

module.exports = { recordActivityAudit };

