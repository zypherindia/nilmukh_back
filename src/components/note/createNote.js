const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { auditNotify } = require('@/service/auditNotify');

// create note

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),

  body: Joi.object({
    party_id: Schema.uuid(),
    title: Joi.string().min(2).max(255).required(),
    content: Joi.string().max(5000).allow(''),
    date: Joi.date().iso().allow(null, ''),
    expenses: Joi.number().min(0).allow(null, ''),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const { title, content, party_id, date, expenses } = req.body;

  req.user.permissionCheck(store_id, 'note.create');

  const db = await Database.getConnection();

  try {
    const note = await db.queryOne(`
      INSERT INTO notes
        (title, content, party_id, store_id, date, expenses, created_by, updated_by)
      VALUES
        ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *
    `, [title, content, party_id, store_id, date || null, expenses || null, req.user.id, req.user.id]);

    auditNotify({
      storeId: store_id,
      module: 'note',
      action: 'create',
      actorUserId: req.user.id,
      entityId: note.id,
      summary: {
        label: title,
        meta: { expenses: expenses || null, party_id: party_id || null, date: date || null },
      },
    });

    res.status(200).json(note);
  } finally {
    db.release();
  }
};
