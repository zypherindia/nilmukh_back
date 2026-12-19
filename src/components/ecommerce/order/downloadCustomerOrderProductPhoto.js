const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const {
  loadImage,
  buildFileName,
  getOrderProductImage,
} = require('./orderProductPhoto.helper');

exports.validationSchema = {
  params: Joi.object({
    order_id: Schema.uuid().required(),
    image_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  try {
    const { order_id, image_id } = req.params;
    const { party_id } = req.customer;

    const item = await getOrderProductImage(db, order_id, party_id, image_id);

    const image = await loadImage(item.image);
    if (!image?.buffer?.length) {
      throw new ServerError('NOT_FOUND', 'Image file not found in storage');
    }

    const fileName = buildFileName(
      item.product_name,
      item.sequence_no,
      item.image,
      image.contentType,
    );

    res.setHeader('Content-Type', image.contentType || 'image/jpeg');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${fileName}"`,
    );
    res.status(200).send(image.buffer);
  } catch (error) {
    next(error);
  }
};
