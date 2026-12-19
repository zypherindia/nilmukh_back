const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const createNote = require('./createNote');
const ServerError = require('@/utils/serverError');
const { auditNotify } = require('@/service/auditNotify');

// update note

exports.validationSchema = {
  params: Joi.object({
    note_id: Schema.uuid().required(),
  }),
  body: createNote.validationSchema.body,
};

exports.controller = async (req, res, next) => {
  const { note_id } = req.params;
  const { title, content, party_id, date, expenses } = req.body;

  const db = await Database.getConnection();

  try {
    const note = await db.queryOne(`
      SELECT id, store_id FROM notes
      WHERE id = $1
    `, [note_id]);

    if (!note) throw new ServerError('NOT_FOUND', 'Note not found');

    req.user.permissionCheck(note.store_id, 'note.update');

    await db.queryOne(`
      UPDATE notes SET
        title = $2,
        content = $3,
        party_id = $4,
        date = $5,
        expenses = $6,
        updated_at = NOW(),
        updated_by = $7
      WHERE id = $1
      RETURNING id
    `, [note_id, title, content, party_id, date || null, expenses || null, req.user.id]);

    auditNotify({
      storeId: note.store_id,
      module: 'note',
      action: 'update',
      actorUserId: req.user.id,
      entityId: note_id,
      summary: {
        label: title,
        meta: { expenses: expenses || null, party_id: party_id || null, date: date || null },
      },
    });

    res.status(204).end();
  } finally {
    db.release();
  }
};
