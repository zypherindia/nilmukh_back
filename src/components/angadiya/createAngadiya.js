const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    title: Joi.string().allow('', null).optional(),
    amount: Joi.number().positive().required(),
    payer_party_id: Schema.uuid().required(),
    receiver_store_id: Schema.uuid().required(),
    receive_date: Joi.date().iso().allow(null).optional(),
    remark: Joi.string().allow('').optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const { title, amount, payer_party_id, receiver_store_id, receive_date, remark } = req.body;

  req.user.permissionCheck(store_id, 'transaction.create');

  const db = await Database.getConnection();
  try {
    const angadiya = await db.queryOne(`
      INSERT INTO angadiyas (title, amount, payer_party_id, sender_store_id, receiver_store_id, receive_date, remark, created_by, updated_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *
    `, [title, amount, payer_party_id, store_id, receiver_store_id, receive_date, remark, req.user.id, req.user.id]);
    
    res.status(201).json(angadiya);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
