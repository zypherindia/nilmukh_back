const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const AWS = require('@/service/aws');

exports.validationSchema = {
  params: Joi.object({
    transaction_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    img_url: Joi.string().max(2000).allow('', null).required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { transaction_id } = req.params;
  const { img_url } = req.body;
  const db = await Database.getConnection();

  try {
    const tx = await db.queryOne(
      'SELECT id, store_id, type, img_url FROM transactions WHERE id = $1 AND is_deleted = FALSE',
      [transaction_id],
    );
    if (!tx) throw new ServerError('NOT_FOUND', 'Transaction not found');
    if (!['sale', 'purchase_return'].includes(tx.type)) {
      throw new ServerError('ERROR', 'Bilty image is only allowed for sale and purchase return bills');
    }

    const isDelete = !img_url;
    req.user.permissionCheck(
      tx.store_id,
      isDelete ? 'bill.bilty_image.delete' : 'bill.bilty_image.update',
    );

    await db.query(
      'UPDATE transactions SET img_url = $1, updated_at = CURRENT_TIMESTAMP, updated_by = $2 WHERE id = $3',
      [img_url || null, req.user.id, transaction_id],
    );

    if (isDelete && tx.img_url) {
      const oldKey = AWS.resolveS3Key(tx.img_url);
      if (oldKey?.startsWith('uploads/')) {
        await AWS.deleteFromS3(oldKey);
      }
    }

    res.status(200).json({ id: transaction_id, img_url: img_url || null });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
