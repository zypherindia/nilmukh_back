const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const whatsappProxy = require('@/service/whatsappProxy');
const { sendChainSettlementPhoto } = require('./chainSettlementWhatsapp');

exports.validationSchema = {
  params: Joi.object({
    chain_settlement_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { chain_settlement_id } = req.params;

  if (!whatsappProxy.isEnabled()) {
    throw new ServerError('NOT_FOUND', 'Whatsapp service is not enabled');
  }

  const db = await Database.getConnection();

  try {
    const settlement = await db.queryOne(`
      SELECT *
      FROM chain_settlements
      WHERE id = $1
    `, [chain_settlement_id]);

    if (!settlement) throw new ServerError('NOT_FOUND', 'Chain settlement not found');

    const hasAccess = req.user.hasPermission(settlement.payer_store_id, 'store.account')
      || (settlement.receiver_store_id && req.user.hasPermission(settlement.receiver_store_id, 'store.account'))
      || (settlement.payee_store_id && req.user.hasPermission(settlement.payee_store_id, 'store.account'));

    if (!hasAccess) {
      throw new ServerError('FORBIDDEN', 'You do not have permission to share this settlement photo');
    }

    await sendChainSettlementPhoto({ db, settlement, strict: true });

    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
