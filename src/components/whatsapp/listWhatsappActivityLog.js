const Joi = require('joi');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().optional(),
    status: Joi.string().valid('sent', 'failed', 'skipped').optional(),
    module: Joi.string().max(50).optional(),
    limit: Joi.number().integer().min(1).max(100).default(50),
    offset: Joi.number().integer().min(0).default(0),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, status, module, limit, offset } = req.query;
  const params = [];
  const where = ['1=1'];

  if (store_id) {
    params.push(store_id);
    where.push(`wal.store_id = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`wal.status = $${params.length}`);
  }
  if (module) {
    params.push(module);
    where.push(`wal.module = $${params.length}`);
  }

  params.push(limit, offset);

  try {
    const rows = await db.queryAll(
      `
      SELECT
        wal.id,
        wal.store_id,
        s.name AS store_name,
        wal.module,
        wal.action,
        wal.status,
        wal.recipient_phone,
        ru.name AS recipient_name,
        au.name AS actor_name,
        wal.message,
        wal.error,
        wal.created_at
      FROM whatsapp_activity_log wal
      LEFT JOIN stores s ON s.id = wal.store_id
      LEFT JOIN users ru ON ru.id = wal.recipient_user_id
      LEFT JOIN users au ON au.id = wal.actor_user_id
      WHERE ${where.join(' AND ')}
      ORDER BY wal.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}
      `,
      params,
    );
    res.status(200).json({ logs: rows });
  } catch (error) {
    next(error);
  }
};
