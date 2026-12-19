const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { auditNotify } = require('@/service/auditNotify');

exports.validationSchema = {
  params: Joi.object({
    employee_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    date: Joi.date().iso().required(),
    day_count: Joi.number().min(0).max(1).required(),
    day_salary: Joi.number().min(0).required(),
    remark: Joi.string().max(1000).allow('', null).optional(),
  }),
};

/**
 *
 * @param {AppRequest} req
 * @param {DatabaseClient} db
 */

exports.controller = async (req, res, next, db) => {
  const { employee_id } = req.params;
  const { date, day_count, day_salary, remark } = req.body;

  const employee = await db.queryOne('SELECT * FROM employees WHERE id = $1', [employee_id]);
  if (!employee) throw new ServerError('NOT_FOUND', 'Employee not found');
  req.user.permissionCheck(employee.store_id, 'employee.update');

  try {
    await db.query('BEGIN');

    const attendance = await db.queryOne(`
      WITH existing AS (
        SELECT day_salary
        FROM employee_attendance
        WHERE employee_id = $1 AND date = $2
      ),
      upserted AS (
        INSERT INTO employee_attendance (employee_id, date, day_count, day_salary, remark, created_by)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (employee_id, date)
        DO UPDATE SET
          day_count = EXCLUDED.day_count,
          day_salary = EXCLUDED.day_salary,
          remark = EXCLUDED.remark,
          created_by = EXCLUDED.created_by
        RETURNING *
      ),
      updated_employee AS (
        UPDATE employees
        SET balance = balance + (
          COALESCE((SELECT day_salary FROM upserted), 0) - COALESCE((SELECT day_salary FROM existing), 0)
        )
        WHERE id = $1
        RETURNING id
      )
      SELECT * FROM upserted
    `, [employee_id, date, day_count, day_salary, remark, req.user.id]);

    await db.query('COMMIT');

    auditNotify({
      storeId: employee.store_id,
      module: 'attendance',
      action: 'update',
      actorUserId: req.user.id,
      entityId: attendance.id,
      summary: {
        label: `Attendance · ${employee.name}`,
        meta: {
          employee_id,
          employee_name: employee.name,
          date,
          day_count,
          day_salary,
          remark: remark || '',
        },
      },
    });

    res.status(200).json(attendance);
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }

};
