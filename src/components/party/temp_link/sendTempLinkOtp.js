const Joi = require('joi');
const bcrypt = require('bcryptjs');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const jwt = require('@/utils/jwtToken');
const { sendOTP } = require('@/script/sms');
const { resolveTempLink } = require('./tempLinkToken');

exports.validationSchema = {
  body: Joi.object({
    token: Joi.string().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { token } = req.body;
  const db = await Database.getConnection();

  try {
    const { tempLink } = await resolveTempLink(db, token);

    if (tempLink.is_consumed) {
      throw new ServerError('INVALID_DATA', 'Order already placed using this link');
    }

    const party = await db.queryOne(
      'SELECT phone_number, link_otp_number FROM parties WHERE id = $1 AND is_deleted = false',
      [tempLink.party_id],
    );

    const targetPhone = party?.link_otp_number || party?.phone_number;

    if (!targetPhone) {
      throw new ServerError('INVALID_DATA', 'Party phone number not available');
    }

    const expiryInMilliseconds = 1000 * 60 * 10;
    const expiresAt = new Date(Date.now() + expiryInMilliseconds);
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const encryptedCode = await bcrypt.hash(code, 10);

    const verificationToken = jwt.encode(
      {
        type: 'party_temp_link_otp',
        data: {
          temp_link_id: tempLink.id,
          party_id: tempLink.party_id,
        },
      },
      { expiresIn: expiryInMilliseconds },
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
        { retry_count: 0, purpose: 'party_temp_link' },
        targetPhone,
        req.ip,
        req.headers['user-agent'] || null,
      ],
    );

    try {
      await sendOTP(targetPhone, code);
    } catch (smsError) {
      console.error('Temp link OTP SMS send failed:', smsError?.message || smsError);
    }

    return res.status(200).json({
      token_type: 'verification',
      verification_token: verificationToken,
      expires_in: '10m',
    });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
