const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { notifyActivity } = require('@/service/whatsappActivityNotify');

// create inventory transaction

exports.validationSchema = {

  body: Joi.object({
    store_id: Schema.uuid().required(),
    product_id: Schema.uuid().required(),
    type: Joi.string().valid('in', 'out').required(),
    quantity: Joi.number().greater(0).required(),
    remark: Joi.string().max(500).allow('').optional(),
    qty_per_box: Joi.number().min(0).optional().default(0),
    boxes: Joi.number().min(0).optional().default(0),
  }),
};

exports.controller = async (req, res, next) => {

  const { product_id, type, quantity, remark, store_id, qty_per_box = 0, boxes = 0 } = req.body;

  const db = await Database.getConnection();

  try {
    req.user.permissionCheck(store_id, 'inventory.create');

    try {

      await db.query('BEGIN');

      const transaction = await db.queryOne(`
        INSERT INTO inventory_transactions (store_id, product_id, type, quantity, remark, qty_per_box, boxes, created_by)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING *
      `, [store_id, product_id, type, quantity, remark, qty_per_box, boxes, req.user.id]);

      const stockBoxesChange = boxes > 0 ? boxes : 0;
      const perBox = qty_per_box > 0 ? qty_per_box : 1;
      const stockQtyChange = boxes > 0 ? boxes * perBox : quantity;

      if (type === 'in') {
        await db.query(`
          INSERT INTO inventories (store_id, product_id, stock_boxes, stock)
          VALUES ($1, $2, $3, $4) ON CONFLICT (store_id, product_id) DO UPDATE
          SET
            stock_boxes = inventories.stock_boxes + $3,
            stock = inventories.stock + $4
        `, [store_id, product_id, stockBoxesChange, stockQtyChange]);
      } else {
        await db.query(`
          INSERT INTO inventories (store_id, product_id, stock_boxes, stock)
          VALUES ($1, $2, 0, 0) ON CONFLICT (store_id, product_id) DO NOTHING
        `, [store_id, product_id]);

        await db.query(`
          UPDATE inventories
          SET
            stock_boxes = stock_boxes - $1,
            stock = stock - $2
          WHERE store_id = $3 AND product_id = $4
        `, [stockBoxesChange, stockQtyChange, store_id, product_id]);
      }



      await db.query('COMMIT');

      notifyActivity({
        storeId: store_id,
        module: 'inventory',
        action: 'create',
        actorUserId: req.user.id,
        entityId: transaction.id,
        summary: {
          label: `Inventory ${type.toUpperCase()} · qty ${quantity}`,
          extra: remark || '',
          meta: {
            product_id,
            type,
            quantity,
            qty_per_box,
            boxes,
            stock_qty_change: stockQtyChange,
            stock_boxes_change: stockBoxesChange,
          },
        },
      }).catch(() => {});

      res.status(200).json(transaction);

    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }

  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
