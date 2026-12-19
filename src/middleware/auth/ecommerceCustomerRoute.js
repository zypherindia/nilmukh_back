const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const Token = require('@/utils/jwtToken');

const ecommerceCustomerRoute = async (req, res, next) => {
  const db = await Database.getConnection();

  try {
    const token = req.headers.authorization || req.cookies.token;
    if (!token) throw new ServerError('UNAUTHORIZED', 'token is required');

    const payload = Token.decode(token);
    if (!payload || payload.type !== 'ecommerce_auth') {
      throw new ServerError('UNAUTHORIZED', 'invalid token');
    }

    const session = await db.queryOne(
      `
        SELECT s.*, p.store_id
        FROM sessions s
        INNER JOIN parties p ON p.id = s.party_id
        WHERE s.id = $1
          AND s.party_id = $2
          AND s.is_deleted = false
          AND s.expires_at > NOW()
          AND p.is_deleted = false
          AND p.type = 'customer'
      `,
      [payload.data.session_id, payload.data.party_id],
    );

    if (!session) {
      throw new ServerError('UNAUTHORIZED', 'session expired');
    }

    req.token = payload.data;
    req.customer = {
      session_id: session.id,
      party_id: session.party_id,
      store_id: session.store_id,
    };

    next();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};

module.exports = ecommerceCustomerRoute;
