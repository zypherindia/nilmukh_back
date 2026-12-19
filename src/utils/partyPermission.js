/** DB party type → permission key segment */
const TYPE_KEY = { customer: 'client', supplier: 'supplier', store: 'store', lead: 'lead' };

function partyKey(type) {
  return TYPE_KEY[type] || 'client';
}

function partyPerm(type, action) {
  return `party.${partyKey(type)}.${action}`;
}

const ALL_PARTY_READ = [
  'party.client.read',
  'party.supplier.read',
  'party.store.read',
  'party.lead.read',
];

const ALL_PARTY_SEARCH = [
  'party.client.search',
  'party.supplier.search',
  'party.store.search',
  'party.lead.search',
];

function checkParty(req, storeId, type, action) {
  req.user.permissionCheck(storeId, partyPerm(type, action));
}

function checkAny(req, storeId, perms) {
  if (req.user.is_root_user) return;
  if (perms.some((p) => req.user.hasPermission(storeId, p))) return;
  req.user.permissionCheck(storeId, perms[0]);
}

function checkPartyList(req, storeId, type) {
  if (type) checkParty(req, storeId, type, 'read');
  else checkAny(req, storeId, ALL_PARTY_READ);
}

function checkPartyAnyRead(req, storeId) {
  checkAny(req, storeId, ALL_PARTY_READ);
}

module.exports = {
  partyPerm,
  partyKey,
  checkParty,
  checkPartyList,
  checkPartyAnyRead,
  ALL_PARTY_READ,
  ALL_PARTY_SEARCH,
};
