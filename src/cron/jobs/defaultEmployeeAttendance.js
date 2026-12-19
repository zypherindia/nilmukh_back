const Database = require('../../service/database');
const Logger = require('../../service/logger');

async function markAllEmployeesPresent() {
  const db = await Database.getConnection();

  try {
    await db.query('BEGIN');

    const result = await db.queryOne(`
      WITH inserted AS (
        INSERT INTO employee_attendance (employee_id, date, day_count, day_salary, remark, created_by)
        SELECT
          e.id,
          CURRENT_DATE,
          1,
          e.daily_salary,
          'Marked present by daily cron',
          e.updated_by
        FROM employees e
        ON CONFLICT (employee_id, date) DO NOTHING
        RETURNING employee_id, day_salary
      ),
      updated AS (
        UPDATE employees e
        SET balance = e.balance + i.day_salary
        FROM inserted i
        WHERE e.id = i.employee_id
        RETURNING e.id
      )
      SELECT COUNT(*)::int AS inserted_count
      FROM inserted
    `);

    await db.query('COMMIT');

    Logger.info(`Daily attendance cron completed. Marked ${result.inserted_count} employees present for today.`);
    return result.inserted_count;
  } catch (error) {
    await db.query('ROLLBACK');
    Logger.error(`Daily attendance cron failed: ${error.message}`);
    Logger.error(error.stack);
    throw error;
  } finally {
    db.release();
  }
}

module.exports = markAllEmployeesPresent;
