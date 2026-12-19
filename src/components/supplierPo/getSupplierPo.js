const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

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
    const po = await db.queryOne(`
      SELECT sp.*, p.name AS supplier_name
      FROM supplier_po sp
      JOIN parties p ON sp.supplier_id = p.id
      WHERE sp.id = $1 AND sp.store_id = $2
    `, [po_id, store_id]);

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found' });
    }

    const items = await db.queryAll(`
      SELECT spi.*, 
             pr.name AS product_name, 
             (
               SELECT pi.image
               FROM product_images pi
               WHERE pi.product_id = pr.id
               ORDER BY pi.is_primary DESC, pi.id ASC
               LIMIT 1
             ) AS image, 
             pc.name AS category_name
      FROM supplier_po_items spi
      JOIN products pr ON spi.product_id = pr.id
      LEFT JOIN product_categories pc ON pr.category_id = pc.id
      WHERE spi.po_id = $1
      ORDER BY spi.created_at ASC
    `, [po_id]);

    po.items = items;
    res.status(200).json(po);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
