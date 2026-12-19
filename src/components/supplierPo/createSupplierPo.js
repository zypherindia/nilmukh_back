const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { notifyActivity } = require('@/service/whatsappActivityNotify');

exports.validationSchema = {
  body: Joi.object({
    store_id: Schema.uuid().required(),
    supplier_id: Schema.uuid().required(),
    po_number: Joi.string().required(),
    date: Joi.date().iso().required(),
    total_amount: Joi.number().required(),
    items: Joi.array().items(
      Joi.object({
        product_id: Schema.uuid().required(),
        quantity: Joi.number().required(),
        boxes: Joi.number().min(0).optional(),
        qty_per_box: Joi.number().min(0).optional(),
        rate: Joi.number().required(),
        amount: Joi.number().required(),
      })
    ).min(1).required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id, supplier_id, po_number, date, total_amount, items } = req.body;
  const db = await Database.getConnection();

  try {
    await db.query('BEGIN');

    const po = await db.queryOne(`
      INSERT INTO supplier_po (store_id, supplier_id, po_number, date, total_amount)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
    `, [store_id, supplier_id, po_number, date, total_amount]);

    for (const item of items) {
      await db.query(`
        INSERT INTO supplier_po_items (po_id, product_id, quantity, boxes, qty_per_box, rate, amount)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
      `, [
        po.id,
        item.product_id,
        item.quantity,
        item.boxes ?? null,
        item.qty_per_box ?? null,
        item.rate,
        item.amount,
      ]);
    }

    await db.query('COMMIT');

    notifyActivity({
      storeId: store_id,
      module: 'supplier_po',
      action: 'create',
      actorUserId: req.user.id,
      entityId: po.id,
      summary: { label: `Supplier PO: ${po.po_number}` },
    }).catch(() => {});

    res.status(201).json(po);
  } catch (error) {
    await db.query('ROLLBACK');
    next(error);
  } finally {
    db.release();
  }
};
