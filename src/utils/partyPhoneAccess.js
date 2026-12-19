const { partyPerm } = require('./partyPermission');

function canReadPartyPhone(user, storeId, type) {
  if (user.is_root_user) return true;
  return user.hasPermission(storeId, partyPerm(type, 'phone_number.read'));
}

function maskPartyPhone(user, party, storeId) {
  if (!party) return party;
  if (canReadPartyPhone(user, storeId || party.store_id, party.type)) return party;
  return {
    ...party,
    phone_number: null,
    link_otp_number: null,
    numbers: [],
  };
}

function maskPartyPhones(user, parties, storeId) {
  if (!Array.isArray(parties)) return maskPartyPhone(user, parties, storeId);
  return parties.map((party) => maskPartyPhone(user, party, storeId));
}

module.exports = { canReadPartyPhone, maskPartyPhone, maskPartyPhones };
