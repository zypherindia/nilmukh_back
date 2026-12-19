const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

// list employees

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required()
  }),
  query: Joi.object({
    job_title: Schema.name().allow("", null).optional(),
  }),
};

/**
 *
 * @param {AppRequest} req
 * @param {DatabaseClient} db
 */

exports.controller = async (req, res, next, db) => {
  const { store_id } = req.params;
  const { job_title } = req.customQuery;

  req.user.permissionCheck(store_id, 'employee.read');

  const pm = Database.parameter();
  let sql = `
    SELECT *
    FROM employees
    WHERE store_id = ${pm.i(store_id)}
  `;

  if (job_title) {
    sql += ` AND job_title = ${pm.i(job_title)}`;
  }

  sql += ` ORDER BY name ASC`;

  const employees = await db.queryAll(sql, pm.values);

  res.status(200).json(employees);
};
