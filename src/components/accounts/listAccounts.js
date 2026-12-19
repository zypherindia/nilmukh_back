const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

// list store accounts

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const db = await Database.getConnection();

  try {
    const storeAccounts = await db.queryAll(`
      SELECT
        a.*,
        (a.id IS NOT DISTINCT FROM s.primary_account_id) AS is_primary
      FROM accounts a
      INNER JOIN stores s ON s.id = a.store_id
      WHERE a.store_id = $1
      ORDER BY is_primary DESC, a.created_at ASC
    `, [store_id]);
    res.status(200).json(storeAccounts);
  } finally {
    db.release();
  }

};
