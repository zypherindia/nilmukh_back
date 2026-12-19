const Joi = require('joi');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  body: Joi.object({
    name: Joi.string().trim().min(1).max(100).required(),
    description: Joi.string().max(500).allow('').default(''),
  }),
};

exports.controller = async (req, res, next) => {
  const { name, description } = req.body;
  const db = await Database.getConnection();
  try {
    const existing = await db.queryOne(
      'SELECT id FROM role WHERE LOWER(name) = LOWER($1)',
      [name.trim()],
    );
    if (existing) throw new ServerError('INVALID_DATA', 'Role name already exists');

    const role = await db.queryOne(`
      INSERT INTO role (name, description)
      VALUES ($1, $2)
      RETURNING id, name, description, created_at, updated_at
    `, [name.trim().toLowerCase(), description || '']);

    res.status(201).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
