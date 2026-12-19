const ServerError = require('@/utils/serverError');

async function listCustomerAddressesByPartyId(db, partyId) {
  return db.queryAll(
    `
      SELECT *
      FROM customer_addresses
      WHERE party_id = $1
      ORDER BY is_default DESC, created_at ASC
    `,
    [partyId],
  );
}

function mapCustomerAddress(row) {
  return {
    id: row.id,
    party_id: row.party_id,
    full_name: row.full_name,
    mobile: row.mobile,
    house_no: row.house_no,
    office_name: row.office_name,
    landmark: row.landmark,
    address_line_1: row.address_line_1,
    address_line_2: row.address_line_2,
    city: row.city,
    state: row.state,
    country: row.country,
    pincode: row.pincode,
    is_default: row.is_default,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function getCustomerAddressById(db, partyId, addressId, forUpdate = false) {
  const lock = forUpdate ? 'FOR UPDATE' : '';
  return db.queryOne(
    `
      SELECT *
      FROM customer_addresses
      WHERE id = $1 AND party_id = $2
      ${lock}
    `,
    [addressId, partyId],
  );
}

async function clearDefaultAddresses(db, partyId) {
  await db.query(
    `
      UPDATE customer_addresses
      SET is_default = false, updated_at = NOW()
      WHERE party_id = $1 AND is_default = true
    `,
    [partyId],
  );
}

function assertCustomerPartyAccess(req, partyId) {
  if (partyId !== req.customer.party_id) {
    throw new ServerError('FORBIDDEN', 'You can only access addresses for your account.');
  }
}

module.exports = {
  listCustomerAddressesByPartyId,
  mapCustomerAddress,
  getCustomerAddressById,
  clearDefaultAddresses,
  assertCustomerPartyAccess,
};
