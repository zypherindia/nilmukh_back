const bcrypt = require('bcryptjs');
const jwt = require('@/utils/jwtToken');
const ServerError = require('@/utils/serverError');
const { sendOTP } = require('@/script/sms');

const OTP_EXPIRY_MS = 1000 * 60 * 10;
const SESSION_EXPIRY_MS = 1000 * 60 * 60 * 24 * 30;

async function findStoreCustomerByPhone(db, storeId, phoneNumber) {
  return db.queryOne(
    `
      SELECT p.*
      FROM parties p
      WHERE p.store_id = $1
        AND p.type = 'customer'
        AND p.is_deleted = false
        AND (
          p.phone_number = $2
          OR EXISTS (
            SELECT 1
            FROM party_numbers pn
            WHERE pn.party_id = p.id
              AND pn.store_id = $1
              AND pn.number = $2
          )
        )
      LIMIT 1
    `,
    [storeId, phoneNumber],
  );
}

async function assertPhoneAvailableForRegistration(db, storeId, phoneNumber) {
  const existingParty = await db.queryOne(
    `
      SELECT p.name
      FROM parties p
      WHERE p.store_id = $1
        AND p.type = 'customer'
        AND p.is_deleted = false
        AND p.phone_number = $2
    `,
    [storeId, phoneNumber],
  );

  if (existingParty) {
    throw new ServerError(
      'ALREADY_EXISTS',
      'This mobile number is already registered. Please login.',
    );
  }
}

function mapCustomerResponse(party) {
  return {
    id: party.id,
    name: party.name,
    mobile: party.phone_number,
    address: party.address || '',
    store_id: party.store_id,
    created_at: party.created_at,
  };
}

async function createOtpVerification(db, req, payload) {
  const code = Math.floor(100000 + Math.random() * 900000).toString();
  const encryptedCode = await bcrypt.hash(code, 10);
  const expiresAt = new Date(Date.now() + OTP_EXPIRY_MS);

  const verificationToken = jwt.encode(
    {
      type: 'ecommerce_customer_otp',
      data: payload,
    },
    { expiresIn: OTP_EXPIRY_MS },
  );

  await db.query(
    `
      INSERT INTO tokens (token, code, expires_at, meta, phone, ip_address, user_agent)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `,
    [
      verificationToken,
      encryptedCode,
      expiresAt.toISOString(),
      { retry_count: 0, purpose: payload.purpose },
      payload.phone_number,
      req.ip,
      req.headers['user-agent'] || null,
    ],
  );

  try {
    await sendOTP(payload.phone_number, code);
  } catch (smsError) {
    console.error('Ecommerce OTP SMS send failed:', smsError?.message || smsError);
  }

  return {
    verification_token: verificationToken,
    expires_in: '10m',
  };
}

async function verifyOtpToken(db, verificationToken, code) {
  const payload = jwt.decode(verificationToken);
  if (!payload || payload.type !== 'ecommerce_customer_otp') {
    throw new ServerError('INVALID_DATA', 'Invalid verification token');
  }

  const tokenData = await db.queryOne(
    `
      SELECT token, code, meta, expires_at
      FROM tokens
      WHERE token = $1 AND expires_at > NOW()
    `,
    [verificationToken],
  );

  if (!tokenData) {
    throw new ServerError('INVALID_DATA', 'Verification token expired');
  }

  const retryCount = Number(tokenData.meta?.retry_count || 0);
  if (retryCount >= 3) {
    throw new ServerError('ERROR', 'You have exceeded the maximum number of attempts');
  }

  const isValidCode = await bcrypt.compare(code, tokenData.code || '');
  if (!isValidCode) {
    await db.query(
      'UPDATE tokens SET meta = $1 WHERE token = $2',
      [{ ...tokenData.meta, retry_count: retryCount + 1 }, verificationToken],
    );
    throw new ServerError(
      'INVALID_DATA',
      `Invalid code, now you have ${2 - retryCount} attempts left`,
    );
  }

  await db.query(
    `
      UPDATE tokens
      SET consumed_at = NOW(), status = 'VERIFIED'
      WHERE token = $1
    `,
    [verificationToken],
  );

  return payload.data;
}

async function createCustomerSession(db, req, partyId) {
  const expiresAt = new Date(Date.now() + SESSION_EXPIRY_MS);

  const session = await db.queryOne(
    `
      INSERT INTO sessions (party_id, ip_address, user_agent, expires_at, permissions)
      VALUES ($1, $2, $3, $4, '{}'::jsonb[])
      RETURNING *
    `,
    [partyId, req.ip, req.headers['user-agent'] || '', expiresAt.toISOString()],
  );

  const authToken = jwt.encode(
    {
      type: 'ecommerce_auth',
      data: {
        session_id: session.id,
        party_id: partyId,
      },
    },
    { expiresIn: SESSION_EXPIRY_MS },
  );

  return { session, authToken };
}

function createRegistrationToken(storeId, phoneNumber) {
  return jwt.encode(
    {
      type: 'ecommerce_customer_registration',
      data: {
        store_id: storeId,
        phone_number: phoneNumber,
      },
    },
    { expiresIn: OTP_EXPIRY_MS * 3 },
  );
}

function decodeRegistrationToken(registrationToken) {
  const payload = jwt.decode(registrationToken);
  if (!payload || payload.type !== 'ecommerce_customer_registration') {
    throw new ServerError('INVALID_DATA', 'Invalid registration token');
  }
  return payload.data;
}

function createPasswordResetToken(storeId, phoneNumber) {
  return jwt.encode(
    {
      type: 'ecommerce_customer_password_reset',
      data: {
        store_id: storeId,
        phone_number: phoneNumber,
      },
    },
    { expiresIn: OTP_EXPIRY_MS },
  );
}

function decodePasswordResetToken(resetToken) {
  const payload = jwt.decode(resetToken);
  if (!payload || payload.type !== 'ecommerce_customer_password_reset') {
    throw new ServerError('INVALID_DATA', 'Invalid or expired reset token');
  }
  return payload.data;
}

async function updateCustomerPassword(db, partyId, password) {
  const hashedPassword = await bcrypt.hash(String(password).trim(), 10);

  return db.queryOne(
    `
      UPDATE parties
      SET password = $1, updated_at = NOW()
      WHERE id = $2
      RETURNING *
    `,
    [hashedPassword, partyId],
  );
}

async function createEcommerceCustomer(db, storeId, phoneNumber, name, address, password) {
  await assertPhoneAvailableForRegistration(db, storeId, phoneNumber);

  const hashedPassword =
    password != null && String(password).trim()
      ? await bcrypt.hash(String(password).trim(), 10)
      : null;

  return db.namedQueryOne(
    `
      INSERT INTO parties (
        store_id, type, name, phone_number, address, country,
        discount, opening_balance, balance, priority_type,
        due_limit, due_days, password, app_allow, deal_type, party_source
      )
      VALUES (
        $store_id, 'customer', $name, $phone_number, $address, 'India',
        0, 0, 0, 'a',
        0, 0, $password, true, 'retailer', 'ecommarce'
      )
      RETURNING *
    `,
    {
      store_id: storeId,
      name,
      phone_number: phoneNumber,
      address,
      password: hashedPassword,
    },
  );
}

async function verifyCustomerPassword(customer, password) {
  const stored = customer?.password;
  if (!stored || !password) return false;

  // Prefer bcrypt hashes; fall back to plain compare for legacy rows
  if (typeof stored === 'string' && stored.startsWith('$2')) {
    return bcrypt.compare(String(password), stored);
  }

  return stored === String(password).trim();
}

module.exports = {
  OTP_EXPIRY_MS,
  findStoreCustomerByPhone,
  assertPhoneAvailableForRegistration,
  mapCustomerResponse,
  createOtpVerification,
  verifyOtpToken,
  createCustomerSession,
  createRegistrationToken,
  decodeRegistrationToken,
  createPasswordResetToken,
  decodePasswordResetToken,
  updateCustomerPassword,
  createEcommerceCustomer,
  verifyCustomerPassword,
};
