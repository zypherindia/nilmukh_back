const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { checkParty } = require('@/utils/partyPermission');
const { loadActiveParty } = require('@/utils/partyActive');

exports.validationSchema = {
  params: Joi.object({ party_id: Schema.uuid().required() }),
  query: Joi.object({
    store_id: Schema.uuid().optional(),
    limit: Schema.pagination.limit(),
    offset: Schema.pagination.offset(),
  }),
};

exports.controller = async (req, res, next) => {
  const { party_id } = req.params;
  const { store_id, limit, offset } = req.customQuery;
  const db = await Database.getConnection();

  try {
    const party = await loadActiveParty(db, party_id);
    checkParty(req, party.store_id, party.type, 'bunch.read');

    const pm = Database.parameter();
    const partyParam = pm.i(party_id);
    let where = `tb.party_id = ${partyParam}`;
    if (store_id) where += ` AND tb.store_id = ${pm.i(store_id)}`;

    const rows = await db.queryAll(`
      SELECT tb.*, u.name AS created_by_name
      FROM transaction_bunches tb
      LEFT JOIN users u ON u.id = tb.created_by
      WHERE ${where}
      ORDER BY tb.date_from DESC, tb.created_at DESC
      LIMIT ${pm.i(limit)} OFFSET ${pm.i(offset)}
    `, pm.values);

    res.status(200).json(rows);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
