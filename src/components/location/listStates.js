const Joi = require('joi');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  query: Joi.object({
    country_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { country_id } = req.customQuery;
  const states = await db.queryAll(
    `
      SELECT id, name, country_id
      FROM states
      WHERE country_id = $1
      ORDER BY name
    `,
    [country_id],
  );
  res.status(200).json(states);
};
