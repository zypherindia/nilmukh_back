const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { getTransactionDetail } = require('./getTransaction');
const { listInventoryBoxStock } = require('@/components/barcode/inventoryBoxQty');

exports.validationSchema = {
  params: Joi.object({
    transaction_id: Schema.uuid().required(),
  }),
};

/** Unique purchase products + current store box inventory (for convert UI). */
exports.controller = async (req, res, next) => {
  const { transaction_id } = req.params;
  const db = await Database.getConnection();

  try {
    const transaction = await getTransactionDetail(db, transaction_id);
    if (!transaction) throw new ServerError('NOT_FOUND', 'Transaction not found');
    if (transaction.type !== 'purchase') {
      throw new ServerError('ERROR', 'Only purchase bills can be converted');
    }

    req.user.permissionCheck(transaction.store_id, 'transaction.update');

    const byId = new Map();
    for (const line of transaction.products || []) {
      const id = line.id || line.product_id;
      if (!id) continue;
      byId.set(id, {
        id,
        name: line.name || line.product_name || 'Product',
        purchase_price: Number(line.rate) || 0,
        wholes_saller_price: Number(line.wholes_saller_price) || 0,
        retailer_price: Number(line.retailer_price ?? line.price) || 0,
        resailer_price: Number(line.resailer_price) || 0,
      });
    }

    const products = [];
    for (const product of byId.values()) {
      const inventory = await listInventoryBoxStock(
        db,
        transaction.store_id,
        product.id,
      );
      const packs = inventory.map((row) => ({
        box: row.boxCount,
        box_quantity: row.qtyPerBox,
        total_quantity: row.boxCount * row.qtyPerBox,
      }));
      const total_quantity = packs.reduce((s, p) => s + p.total_quantity, 0);
      // Empty stock: still return product name with inventory [] and stock 0
      products.push({
        ...product,
        inventory: packs,
        total_quantity: total_quantity > 0 ? total_quantity : 0,
      });
    }

    res.status(200).json({
      id: transaction.id,
      store_id: transaction.store_id,
      type: transaction.type,
      serial_number: transaction.serial_number,
      transaction_number: transaction.transaction_number,
      party: transaction.party,
      products,
    });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
