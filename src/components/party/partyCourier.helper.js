/** Default courier slip JSON for parties.courier */
function emptyCourier() {
  return {
    party: {
      name: '',
      address: '',
      phone_number: '',
      remarks: '',
    },
    from: {
      name: '',
      phone_number: '',
      city: '',
    },
    transport_name: '',
    pickup_person: '',
  };
}

/**
 * Build courier payload on customer create.
 * party + from filled; transport from party.transport; pickup_person empty.
 */
async function buildCourierOnCreate(db, { storeId, name, phone_number, address, transport }) {
  const store = await db.queryOne(
    'SELECT name, phone_number FROM stores WHERE id = $1',
    [storeId],
  );

  return {
    party: {
      name: name || '',
      address: address || '',
      phone_number: phone_number || '',
      remarks: '',
    },
    from: {
      name: store?.name || '',
      phone_number: store?.phone_number || '',
      city: '',
    },
    transport_name: transport || '',
    pickup_person: '',
  };
}

module.exports = {
  emptyCourier,
  buildCourierOnCreate,
};
