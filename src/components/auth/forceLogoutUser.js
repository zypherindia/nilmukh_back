const Joi = require('joi');
const Database = require('@/service/database');
const Socket = require('@/service/socket');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { id: userId } = req.user;
  const { store_id: storeId } = req.customQuery || req.query || {};
  const db = await Database.getConnection();

  try {
    await db.query(
      'UPDATE sessions SET is_deleted = TRUE, deleted_at = NOW() WHERE user_id = $1',
      [userId],
    );

    if (storeId) {
      await db.query(`
        UPDATE parties
        SET is_deleted = true, updated_at = NOW(), updated_by = $2
        WHERE store_id = $1
          AND priority_type = 'none'
          AND is_deleted = false
          AND type != 'store'
      `, [storeId, userId]);
    }

    Socket.io.to(`user:${userId}`).emit('force-logout');
    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};