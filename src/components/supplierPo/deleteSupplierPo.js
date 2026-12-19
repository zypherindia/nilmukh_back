const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { notifyActivity } = require('@/service/whatsappActivityNotify');

exports.validationSchema = {
  params: Joi.object({
    po_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { po_id } = req.params;
  const { store_id } = req.customQuery;
  const db = await Database.getConnection();

  try {
    const result = await db.query(
      'DELETE FROM supplier_po WHERE id = $1 AND store_id = $2',
      [po_id, store_id]
    );

    if (result?.rowCount) {
      notifyActivity({
        storeId: store_id,
        module: 'supplier_po',
        action: 'delete',
        actorUserId: req.user.id,
        entityId: po_id,
        summary: { label: 'Supplier PO deleted' },
      }).catch(() => {});
    }

    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
