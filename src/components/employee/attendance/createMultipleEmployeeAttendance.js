const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { auditNotify } = require('@/service/auditNotify');

exports.validationSchema = {
  body: Joi.object({
    employee_ids: Joi.array().items(Schema.uuid()).unique().min(1)
      .max(100)
      .required(),
    date: Joi.date().iso().required(),
    day_count: Joi.number().min(0).max(1).required(),
    remark: Joi.string().max(1000).allow('', null).optional(),
  }),
};

/**
 *
 * @param {AppRequest} req
 * @param {DatabaseClient} db
 */

exports.controller = async (req, res, next, db) => {
  const { employee_ids, date, day_count, remark } = req.body;

  try {
    await db.query('BEGIN');

    const attendance = await db.queryAll(`
      WITH target_employees AS (
        SELECT id, daily_salary
        FROM employees
        WHERE id = ANY($1::uuid[])
      ),
      existing AS (
        SELECT employee_id, day_salary
        FROM employee_attendance
        WHERE employee_id = ANY($1::uuid[]) AND date = $2
      ),
      upserted AS (
        INSERT INTO employee_attendance (employee_id, date, day_count, day_salary, remark, created_by)
        SELECT
          te.id,
          $2 as date,
          $3 as day_count,
          ($3 * te.daily_salary) as day_salary,
          $4 as remark,
          $5 as created_by
        FROM target_employees te
        ON CONFLICT (employee_id, date)
        DO UPDATE SET
          day_count = EXCLUDED.day_count,
          day_salary = EXCLUDED.day_salary,
          remark = EXCLUDED.remark,
          created_by = EXCLUDED.created_by
        RETURNING *
      ),
      deltas AS (
        SELECT
          u.employee_id,
          u.day_salary - COALESCE(e.day_salary, 0) AS salary_delta
        FROM upserted u
        LEFT JOIN existing e ON e.employee_id = u.employee_id
      ),
      updated_employees AS (
        UPDATE employees emp
        SET balance = emp.balance + d.salary_delta
        FROM deltas d
        WHERE emp.id = d.employee_id
        RETURNING emp.id
      )
      SELECT * FROM upserted
    `, [employee_ids, date, day_count, remark, req.user.id]);

    await db.query('COMMIT');

    const storeRow = await db.queryOne(
      'SELECT store_id FROM employees WHERE id = $1',
      [employee_ids[0]],
    );

    if (storeRow?.store_id) {
      auditNotify({
        storeId: storeRow.store_id,
        module: 'attendance',
        action: 'update',
        actorUserId: req.user.id,
        entityId: attendance[0]?.id || null,
        summary: {
          label: `Bulk attendance · ${attendance.length} employees`,
          meta: { date, day_count, employee_count: attendance.length },
        },
      });
    }

    res.status(200).json(attendance);
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }

};
