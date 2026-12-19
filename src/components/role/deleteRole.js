const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({ role_id: Schema.uuid().required() }),
};

exports.controller = async (req, res, next) => {
  const { role_id } = req.params;
  const db = await Database.getConnection();
  try {
    const inUse = await db.queryOne(
      'SELECT id FROM user_store_wise_role_permission WHERE role_id = $1 LIMIT 1',
      [role_id],
    );
    if (inUse) {
      throw new ServerError('ERROR', 'Role is assigned to users. Remove assignments first.');
    }

    await db.query('DELETE FROM role WHERE id = $1', [role_id]);
    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
