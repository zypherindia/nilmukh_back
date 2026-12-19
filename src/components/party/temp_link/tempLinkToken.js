const ServerError = require('@/utils/serverError');
const jwt = require('@/utils/jwtToken');

function getTokenExpiry(payload) {
  if (payload?.e) return new Date(payload.e);
  if (payload?.data?.end_time) return new Date(payload.data.end_time);
  return null;
}

function decodeTempLinkPayload(token) {
  const payload = jwt.decode(token);
  const tokenType = payload?.t || payload?.type;
  if (!payload || (tokenType !== 'ptl' && tokenType !== 'party_temp_link')) {
    throw new ServerError('INVALID_DATA', 'Invalid token');
  }

  const endTime = getTokenExpiry(payload);
  if (!endTime || Number.isNaN(endTime.getTime()) || endTime.getTime() < Date.now()) {
    throw new ServerError('INVALID_DATA', 'Token expired');
  }

  return { payload, endTime };
}

async function resolveTempLink(db, token) {
  const { payload, endTime } = decodeTempLinkPayload(token);
  const linkId = payload?.l || payload?.data?.link_id;
  const partyId = payload?.p || payload?.data?.party_id;

  let tempLink;
  if (linkId) {
    tempLink = await db.queryOne(
      'SELECT * FROM party_temp_link WHERE id = $1 AND token = $2',
      [linkId, token],
    );
  } else {
    tempLink = await db.queryOne(
      'SELECT * FROM party_temp_link WHERE token = $1',
      [token],
    );
    if (tempLink && partyId && tempLink.party_id !== partyId) {
      throw new ServerError('INVALID_DATA', 'Token party mismatch');
    }
  }

  if (!tempLink) throw new ServerError('INVALID_DATA', 'Invalid token');

  const party = await db.queryOne(
    'SELECT id FROM parties WHERE id = $1 AND is_deleted = false',
    [tempLink.party_id],
  );
  if (!party) throw new ServerError('NOT_FOUND', 'Party not found');

  return { payload, endTime, tempLink };
}

module.exports = {
  decodeTempLinkPayload,
  resolveTempLink,
};
