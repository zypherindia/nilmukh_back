const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { checkParty } = require('@/utils/partyPermission');
const { notifyActivity } = require('@/service/whatsappActivityNotify');
const { buildCourierOnCreate, emptyCourier } = require('./partyCourier.helper');
// Create Customer

exports.validationSchema = {
  params: Joi.object({
    store_id: Joi.string().uuid().required(),
  }),
  body: Joi.object({
    type: Joi.string().valid('customer', 'supplier', 'lead').default('customer').required(),
    name: Joi.string().min(2).max(100).required(),
    phone_number: Schema.phoneNumber().required(),
    address: Joi.string().max(1000).allow(''),
    link_otp_number: Joi.string().allow('', null).optional(),
    country: Joi.string().max(100).default('India'),
    state_id: Schema.uuid().allow(null).optional(),
    city_id: Schema.uuid().allow(null).optional(),
    opening_balance: Joi.number().default(0),
    priority_type: Joi.string().valid('a', 'b', 'c', 'none').default('a'),
    due_limit: Joi.number().min(0).default(0),
    due_days: Joi.number().min(0).default(0),
    password: Joi.string().allow('', null).optional(),
    numbers: Joi.array().items(Joi.object({
      number: Schema.phoneNumber().required(),
      name: Joi.string().allow('').optional(),
      password: Joi.string().allow('', null).optional()
    })).default([]),
    deal_type: Joi.when('type', {
      is: 'supplier',
      then: Joi.string().valid('supplier').default('supplier'),
      otherwise: Joi.string().valid('wholes_seller', 'retailer', 'reseller').default('wholes_seller'),
    }),
    code: Joi.when('type', {
      is: 'supplier',
      then: Joi.string().trim().min(1).max(255).required(),
      otherwise: Joi.string().trim().max(255).allow('', null).optional(),
    }),
    transport: Joi.when('type', {
      is: 'customer',
      then: Joi.string().max(255).allow('', null).optional(),
      otherwise: Joi.string().max(255).allow('', null).optional(),
    }),
    party_source: Joi.string().valid('ecommarce', 'store').default('store'),
    is_commission_party: Joi.boolean().default(false).optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const data = req.body;
  const { store_id } = req.params;

  checkParty(req, store_id, data.type, 'create');

  const db = await Database.getConnection();

  try {
    // 1. Primary phone unique within this store only
    const existingParty = await db.queryOne(
      `
        SELECT p.name
        FROM parties p
        WHERE p.phone_number = $1 AND p.store_id = $2 AND p.is_deleted = false
      `,
      [data.phone_number, store_id],
    );

    if (existingParty) {
      throw new ServerError('ALREADY_EXISTS', `This phone number is already used by ${existingParty.name} in this store.`);
    }

    // 2. Primary phone not used as secondary in this store
    const existingAsSecondary = await db.queryOne(
      `
        SELECT pn.name
        FROM party_numbers pn
        WHERE pn.number = $1 AND pn.store_id = $2
      `,
      [data.phone_number, store_id],
    );

    if (existingAsSecondary) {
      throw new ServerError('ALREADY_EXISTS', 'This phone number is already used as a secondary number in this store.');
    }

    if (data.numbers && data.numbers.length > 0) {
      const secondaryNumbers = data.numbers.map((n) => n.number);

      // 3. Check if any secondary number is the same as the primary number
      if (secondaryNumbers.includes(data.phone_number)) {
        throw new ServerError('INVALID_INPUT', 'A secondary number cannot be the same as the primary phone number.');
      }

      // 4. Secondary numbers not already primary in this store
      const existingPrimary = await db.queryAll(
        `
          SELECT p.phone_number
          FROM parties p
          WHERE p.store_id = $1 AND p.phone_number = ANY($2) AND p.is_deleted = false
        `,
        [store_id, secondaryNumbers],
      );

      if (existingPrimary.length > 0) {
        const phones = [...new Set(existingPrimary.map((r) => r.phone_number))].join(', ');
        throw new ServerError('ALREADY_EXISTS', `Phone number(s) already exist as primary in this store: ${phones}.`);
      }

      // 5. Secondary numbers not already secondary in this store
      const existingSecondary = await db.queryAll(
        `
          SELECT pn.number
          FROM party_numbers pn
          WHERE pn.store_id = $1 AND pn.number = ANY($2)
        `,
        [store_id, secondaryNumbers],
      );

      if (existingSecondary.length > 0) {
        const nums = [...new Set(existingSecondary.map((r) => r.number))].join(', ');
        throw new ServerError('ALREADY_EXISTS', `Phone number(s) already exist as secondary in this store: ${nums}.`);
      }
    }

    if (data.type === 'supplier') {
      const codeTrimmed = String(data.code).trim();
      const existingCode = await db.queryOne(
        `
          SELECT name FROM parties
          WHERE store_id = $1 AND type = 'supplier' AND TRIM(code) = $2 AND is_deleted = false
        `,
        [store_id, codeTrimmed],
      );
      if (existingCode) {
        throw new ServerError(
          'ALREADY_EXISTS',
          `This supplier code is already used by ${existingCode.name} in this store.`,
        );
      }
    }

    const courier =
      data.type === 'customer'
        ? await buildCourierOnCreate(db, {
            storeId: store_id,
            name: data.name,
            phone_number: data.phone_number,
            address: data.address,
            transport: data.transport,
          })
        : emptyCourier();

    const leadDefaults = data.type === 'lead'
      ? {
          address: data.address || '',
          opening_balance: 0,
          due_limit: 0,
          due_days: 0,
          priority_type: 'none',
          deal_type: 'wholes_seller',
          party_source: 'store',
        }
      : {};

    await db.query('BEGIN');

    const supplierCode = data.type === 'supplier' ? String(data.code).trim() : null;

    const newParty = await db.namedQueryOne(`
          INSERT INTO parties
            (
              store_id, type, name, phone_number, link_otp_number, address, country, state_id, city_id,
              discount, opening_balance, balance, created_by, updated_by, priority_type,
              due_limit, due_days, password, app_allow, deal_type, code,
              transport, party_source, is_commission_party, courier
            )
          VALUES (
            $store_id, $type, $name, $phone_number, $link_otp_number, $address, $country, $state_id, $city_id,
            0, $opening_balance, $balance, $created_by, $updated_by, $priority_type,
            $due_limit, $due_days, $password, $app_allow, $deal_type, $code,
            $transport, $party_source, $is_commission_party, $courier::jsonb)
          RETURNING *
        `, {
      ...data,
      ...leadDefaults,
      store_id,
      code: supplierCode,
      transport: data.transport || null,
      party_source: data.party_source || 'store',
      link_otp_number: data.link_otp_number || null,
      balance: data.opening_balance,
      created_by: req.user.id,
      updated_by: req.user.id,
      due_limit: data.due_limit || 0,
      due_days: data.due_days || 0,
      password: data.password?.trim() || null,
      app_allow: data.app_allow ?? true,
      country: data.country || 'India',
      state_id: data.state_id || null,
      city_id: data.city_id || null,
      is_commission_party: data.type === 'supplier' ? Boolean(data.is_commission_party) : false,
      courier: JSON.stringify(courier),
    });

    if (data.numbers && data.numbers.length > 0) {
      const numbersValues = data.numbers.map((n) => `('${newParty.id}', '${store_id}', '${n.number}', '${n.name || ''}', '${n.password || ''}')`).join(',');
      await db.query(`
        INSERT INTO party_numbers (party_id, store_id, number, name, password)
        VALUES ${numbersValues}
      `);
    }

    await db.query('COMMIT');

    notifyActivity({
      storeId: store_id,
      module: 'party',
      action: 'create',
      actorUserId: req.user.id,
      entityId: newParty.id,
      summary: { label: `${newParty.type}: ${newParty.name}` },
    }).catch(() => {});

    res.status(200).json(newParty);

  } catch (error) {
    await db.query('ROLLBACK');
    next(error);
  } finally {
    db.release();
  }
};
