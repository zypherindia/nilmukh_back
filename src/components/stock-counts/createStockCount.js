const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { seedVariantsForItem } = require('@/components/stock-counts/stockCountVariant.service');

exports.validationSchema = {
  body: Joi.object({
    date: Joi.date().required(),
  }),
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { date } = req.body;
  const { store_id } = req.params;

  try {
    await db.query('BEGIN');

    const stockCount = await db.queryOne(`
      INSERT INTO stock_counts (store_id, date, created_by, updated_by)
      VALUES ($1, $2, $3, $4)
      RETURNING *
    `, [store_id, date, req.user.id, req.user.id]);

    const products = await db.queryAll(`
      SELECT p.id AS product_id, i.stock, i.stock_boxes
      FROM products p
      INNER JOIN product_store_details psd
        ON psd.product_id = p.id AND psd.store_id = $1 AND psd.is_active = true
      JOIN inventories i ON p.id = i.product_id AND i.store_id = $1
    `, [store_id]);

    for (const product of products) {
      const stock = product.stock ?? 0;
      const stockBoxes = product.stock_boxes ?? 0;
      const preCounted = Number(stock) === 0;

      const item = await db.queryOne(`
        INSERT INTO stock_count_items (
          stock_count_id, product_id, expected_quantity, expected_boxes,
          actual_quantity, actual_boxes
        )
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING *
      `, [
        stockCount.id,
        product.product_id,
        stock,
        stockBoxes,
        preCounted ? stock : null,
        preCounted ? stockBoxes : null,
      ]);

      await seedVariantsForItem(db, store_id, item);
    }

    await db.query('COMMIT');
    res.status(200).json(stockCount);
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
};
