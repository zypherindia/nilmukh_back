/**
 * Create (or reset) the root admin user after wiping data.
 *
 * Default login:
 *   phone    : 1234567890
 *   password : admin@123
 *   OTP      : 123456  (fixed in login flow for this phone number)
 *
 * Usage (from sadhna-back):
 *   node db/scripts/seedAdminUser.js
 *   node db/scripts/seedAdminUser.js --apply
 *   node db/scripts/seedAdminUser.js --apply --reset-password
 *
 * Env overrides (optional):
 *   ADMIN_NAME, ADMIN_PHONE, ADMIN_PASSWORD, ADMIN_EMAIL
 *
 * Options:
 *   --apply            Insert admin user (default is dry-run)
 *   --reset-password   Update password if admin already exists
 *   --confirm-prod     Required when NODE_ENV=prod
 */
const path = require('path');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

require('dotenv').config({
  path: path.join(__dirname, '../../.env'),
  override: true,
});

const APPLY = process.argv.includes('--apply');
const RESET_PASSWORD = process.argv.includes('--reset-password');
const CONFIRM_PROD = process.argv.includes('--confirm-prod');

const ADMIN = {
  name: process.env.ADMIN_NAME || 'root',
  phone: process.env.ADMIN_PHONE || '1234567890',
  password: process.env.ADMIN_PASSWORD || 'admin@123',
  email: process.env.ADMIN_EMAIL || `${process.env.ADMIN_PHONE || '1234567890'}@gmail.com`,
};

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl: { rejectUnauthorized: false },
});

async function findExistingAdmin(client) {
  const { rows } = await client.query(`
    SELECT id, name, phone_number, email, is_root_user
    FROM users
    WHERE is_root_user = true OR phone_number = $1
    ORDER BY is_root_user DESC, created_at ASC
    LIMIT 1
  `, [ADMIN.phone]);

  return rows[0] || null;
}

async function main() {
  const nodeEnv = process.env.NODE_ENV || 'local';
  const dbName = process.env.DB_NAME;

  if (!dbName) {
    console.error('DB_NAME is missing from .env');
    process.exit(1);
  }

  if (nodeEnv === 'prod' && APPLY && !CONFIRM_PROD) {
    console.error('Refusing to seed production database without --confirm-prod');
    process.exit(1);
  }

  const client = await pool.connect();

  try {
    const existing = await findExistingAdmin(client);

    console.log('Seed root admin user');
    console.log(`  database : ${dbName}`);
    console.log(`  host     : ${process.env.DB_HOST}`);
    console.log(`  env      : ${nodeEnv}`);
    console.log(`  mode     : ${APPLY ? 'APPLY' : 'dry-run'}`);
    console.log('');
    console.log(`  name     : ${ADMIN.name}`);
    console.log(`  phone    : ${ADMIN.phone}`);
    console.log(`  email    : ${ADMIN.email}`);
    console.log(`  password : ${ADMIN.password}`);
    console.log(`  OTP      : 123456`);
    console.log('');

    if (existing) {
      console.log('Existing admin found:');
      console.log(`  id       : ${existing.id}`);
      console.log(`  name     : ${existing.name}`);
      console.log(`  phone    : ${existing.phone_number}`);
      console.log(`  email    : ${existing.email || '(null)'}`);
      console.log(`  root     : ${existing.is_root_user}`);

      if (!RESET_PASSWORD) {
        console.log('\nAdmin already exists. Re-run with --reset-password to update credentials.');
        if (!APPLY) {
          console.log('Dry-run only. Re-run with --apply to write changes.');
        }
        return;
      }

      if (!APPLY) {
        console.log('\nDry-run: would reset admin password and ensure is_root_user = true.');
        return;
      }

      const hashedPassword = await bcrypt.hash(ADMIN.password, 10);

      await client.query('BEGIN');
      await client.query(`
        UPDATE users
        SET
          name = $1,
          phone_number = $2,
          email = $3,
          password = $4,
          is_root_user = true,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = $5
      `, [ADMIN.name, ADMIN.phone, ADMIN.email, hashedPassword, existing.id]);
      await client.query('COMMIT');

      console.log('\nDone. Admin credentials updated.');
      return;
    }

    if (!APPLY) {
      console.log('Dry-run only. Re-run with --apply to create admin user.');
      return;
    }

    const hashedPassword = await bcrypt.hash(ADMIN.password, 10);

    await client.query('BEGIN');
    const { rows } = await client.query(`
      INSERT INTO users (name, phone_number, email, password, is_root_user, type)
      VALUES ($1, $2, $3, $4, true, 'manager')
      RETURNING id, name, phone_number, email, is_root_user
    `, [ADMIN.name, ADMIN.phone, ADMIN.email, hashedPassword]);
    await client.query('COMMIT');

    const user = rows[0];
    console.log('\nDone. Root admin created:');
    console.log(`  id       : ${user.id}`);
    console.log(`  name     : ${user.name}`);
    console.log(`  phone    : ${user.phone_number}`);
    console.log(`  email    : ${user.email}`);
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      /* ignore */
    }
    console.error(err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
