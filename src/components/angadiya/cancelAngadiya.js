const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
    id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id, id } = req.params;

  req.user.permissionCheck(store_id, 'transaction.create');

  const db = await Database.getConnection();

  try {
    const angadiya = await db.queryOne(`SELECT * FROM angadiyas WHERE id = $1 AND sender_store_id = $2`, [id, store_id]);

    if (angadiya.status !== 'pending') throw new ServerError('INVALID_ACTION', 'Only pending angadiyas can be cancelled');

    await db.query(`UPDATE angadiyas SET status = 'cancelled', updated_by = $1, updated_at = NOW() WHERE id = $2`, [req.user.id, id]);

    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
