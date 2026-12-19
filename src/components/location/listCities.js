const Joi = require('joi');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  query: Joi.object({
    state_id: Schema.uuid().optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { state_id } = req.customQuery;
  const cities = state_id
    ? await db.queryAll(
      `
      SELECT c.id, c.name, c.state_id, s.name AS state_name
      FROM cities c
      LEFT JOIN states s ON s.id = c.state_id
      WHERE c.state_id = $1
      ORDER BY c.name
      `,
      [state_id],
    )
    : await db.queryAll(
      `
      SELECT c.id, c.name, c.state_id, s.name AS state_name
      FROM cities c
      LEFT JOIN states s ON s.id = c.state_id
      ORDER BY s.name, c.name
      `,
    );
  res.status(200).json(cities);
};
