const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    status: Joi.string().valid('pending', 'completed', 'cancelled', 'all').default('all'),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const { status } = req.customQuery;
  req.user.permissionCheck(store_id, 'transaction.read');
  const db = await Database.getConnection();
  
  try {
    const angadiyas = await db.queryAll(`
      SELECT 
        a.*,
        json_build_object('id', p.id, 'name', p.name, 'phone_number', p.phone_number) as payer,
        json_build_object('id', ss.id, 'name', ss.name) as sender_store,
        json_build_object('id', rs.id, 'name', rs.name) as receiver_store
      FROM angadiyas a
      LEFT JOIN parties p ON p.id = a.payer_party_id
      LEFT JOIN stores ss ON ss.id = a.sender_store_id
      LEFT JOIN stores rs ON rs.id = a.receiver_store_id
      WHERE a.sender_store_id = $1
        ${status !== 'all' ? 'AND a.status = $2' : ''}
      ORDER BY a.created_at DESC
    `, status !== 'all' ? [store_id, status] : [store_id]);

    res.status(200).json(angadiyas);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
