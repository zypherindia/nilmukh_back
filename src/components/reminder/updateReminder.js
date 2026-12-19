const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const createReminder = require('./createReminder');
const ServerError = require('@/utils/serverError');
const { auditNotify } = require('@/service/auditNotify');

// update reminder

exports.validationSchema = {
  params: Joi.object({
    reminder_id: Schema.uuid().required(),
  }),
  body: createReminder.validationSchema.body,
};

exports.controller = async (req, res, next) => {
  const { title, note, remind_at, party_id } = req.body;
  const { reminder_id } = req.params;

  const db = await Database.getConnection();

  try {
    const reminder = await db.queryOne('SELECT id, store_id FROM reminders WHERE id = $1', [reminder_id]);

    if (!reminder) throw new ServerError('NOT_FOUND', 'Reminder not found');

    req.user.permissionCheck(reminder.store_id, 'reminder.update');

    await db.queryOne(`
      UPDATE reminders
      SET
        title = $1,
        note = $2,
        remind_at = $3,
        party_id = $4,
        updated_by = $5,
        updated_at = NOW()
      WHERE id = $6
    `, [title, note, remind_at, party_id, req.user.id, reminder_id]);

    auditNotify({
      storeId: reminder.store_id,
      module: 'reminder',
      action: 'update',
      actorUserId: req.user.id,
      entityId: reminder_id,
      summary: {
        label: title,
        meta: { remind_at: remind_at || null, party_id: party_id || null, note: note || '' },
      },
    });

    res.status(204).send();
  } finally {
    db.release();
  }
};
