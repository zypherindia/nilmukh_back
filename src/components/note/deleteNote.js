const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { auditNotify } = require('@/service/auditNotify');

// delete note

exports.validationSchema = {
  params: Joi.object({
    note_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { note_id } = req.params;

  const db = await Database.getConnection();

  try {
    const note = await db.queryOne('SELECT id, store_id, title FROM notes WHERE id = $1', [note_id]);

    if (!note) throw new ServerError('NOT_FOUND', 'Note not found');

    req.user.permissionCheck(note.store_id, 'note.delete');

    await db.queryOne('DELETE FROM notes WHERE id = $1', [note_id]);

    auditNotify({
      storeId: note.store_id,
      module: 'note',
      action: 'delete',
      actorUserId: req.user.id,
      entityId: note_id,
      summary: { label: note.title },
    });

    res.status(204).end();
  } finally {
    db.release();
  }
};
