const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { checkParty } = require('@/utils/partyPermission');
const { notifyActivity } = require('@/service/whatsappActivityNotify');

// Update Party

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    name: Joi.string().min(2).max(100).required(),
    type: Joi.string().valid('customer', 'supplier', 'store', 'lead').default('customer').required(),
    phone_number: Schema.phoneNumber().required(),
    address: Joi.string().max(1000).allow(''),
    link_otp_number: Joi.string().allow('', null).optional(),
    country: Joi.string().max(100).default('India'),
    state_id: Schema.uuid().allow(null).optional(),
    city_id: Schema.uuid().allow(null).optional(),
    opening_balance: Joi.number().optional(),
    priority_type: Joi.string().valid('a', 'b', 'c', 'none').default('a'),
    due_limit: Joi.number().min(0).default(0),
    due_days: Joi.number().min(0).default(0),
    password: Joi.string().allow('').optional(),
    numbers: Joi.array().items(Joi.object({
      number: Schema.phoneNumber().required(),
      name: Joi.string().allow('').optional(),
      password: Joi.string().allow('').optional()
    })).default([]),
    deal_type: Joi.when('type', {
      is: Joi.valid('supplier', 'store'),
      then: Joi.string().valid('supplier').default('supplier'),
      otherwise: Joi.string().valid('wholes_seller', 'retailer', 'reseller').default('wholes_seller'),
    }),
    code: Joi.string().trim().max(255).allow('', null).optional(),
    transport: Joi.string().max(255).allow('', null).optional(),
    is_commission_party: Joi.boolean().default(false).optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { party_id } = req.params;
  const {
    name, type, phone_number, address, country, state_id, city_id,
    opening_balance, priority_type, numbers, due_limit, due_days,
    password, deal_type, code, transport, link_otp_number,
    is_commission_party,
  } = req.body;
  const discount = 0;
  const hasOpeningBalance = Object.prototype.hasOwnProperty.call(req.body, 'opening_balance');
  const db = await Database.getConnection();

  try {
    const party = await db.queryOne(
      'SELECT id, type, store_id, phone_number, code, is_deleted FROM parties WHERE id = $1',
      [party_id],
    );

    if (!party) throw new ServerError('NOT_FOUND', 'Party not found.');
    if (party.is_deleted) throw new ServerError('FORBIDDEN', 'Deleted party cannot be updated.');

    checkParty(req, party.store_id, party.type, 'update');

    const finalCode = type === 'supplier'
      ? (String(code ?? '').trim() || party.code || null)
      : (code ?? null);
    if (type === 'supplier' && !finalCode) {
      throw new ServerError('INVALID_DATA', 'Supplier code is required');
    }

    if (type === 'supplier' && finalCode) {
      const duplicateCode = await db.queryOne(
        `
          SELECT name FROM parties
          WHERE store_id = $1 AND type = 'supplier' AND TRIM(code) = $2 AND id != $3 AND is_deleted = false
        `,
        [party.store_id, finalCode, party_id],
      );
      if (duplicateCode) {
        throw new ServerError(
          'ALREADY_EXISTS',
          `This supplier code is already used by ${duplicateCode.name} in this store.`,
        );
      }
    }

    const duplicatePrimary = await db.queryOne(
      'SELECT name FROM parties WHERE phone_number = $1 AND store_id = $2 AND id != $3 AND is_deleted = false',
      [phone_number, party.store_id, party_id],
    );

    if (duplicatePrimary) {
      throw new ServerError('ALREADY_EXISTS', `This phone number is already used by ${duplicatePrimary.name} in this store.`);
    }

    const duplicateSecondary = await db.queryOne(
      'SELECT number FROM party_numbers WHERE number = $1 AND store_id = $2',
      [phone_number, party.store_id],
    );

    if (duplicateSecondary) {
      throw new ServerError('ALREADY_EXISTS', 'This phone number is already used as a secondary number in this store.');
    }

    if (numbers && numbers.length > 0) {
      const secondaryNumbers = numbers.map((n) => n.number);

      if (secondaryNumbers.includes(phone_number)) {
        throw new ServerError('INVALID_INPUT', 'A secondary number cannot be the same as the primary phone number.');
      }

      // check all secondary numbers using party_numbers table and find store names
      const existingSecondaryConflicts = await db.queryAll(
        `
          SELECT pn.number
          FROM party_numbers pn
          WHERE pn.store_id = $1 AND pn.number = ANY($2) AND pn.party_id != $3
        `,
        [party.store_id, secondaryNumbers, party_id],
      );
      if (existingSecondaryConflicts.length > 0) {
        const nums = [...new Set(existingSecondaryConflicts.map((item) => item.number))].join(', ');
        throw new ServerError('ALREADY_EXISTS', `Phone number(s) already exist in this store: ${nums}.`);
      }
    }

    await db.query('BEGIN');

    if (party.type === 'store') {
      if (hasOpeningBalance) {
        await db.namedQueryOne(`
          UPDATE parties SET
            deal_type = $deal_type,
            balance = balance - opening_balance + $opening_balance,
            opening_balance = $opening_balance,
            updated_by = $updated_by,
            updated_at = NOW()
          WHERE id = $party_id
        `, {
          deal_type,
          opening_balance: Number(opening_balance),
          party_id,
          updated_by: req.user.id,
        });
      } else {
        await db.namedQueryOne(`
          UPDATE parties SET
            deal_type = $deal_type,
            updated_by = $updated_by,
            updated_at = NOW()
          WHERE id = $party_id
        `, { deal_type, party_id, updated_by: req.user.id });
      }
    } else {
      const updateFields = {
        name,
        type,
        phone_number,
        link_otp_number: link_otp_number || null,
        address,
        country: country || 'India',
        state_id: state_id || null,
        city_id: city_id || null,
        discount,
        party_id,
        updated_by: req.user.id,
        deal_type,
        priority_type,
        due_limit,
        due_days,
        code: finalCode,
        transport: transport || null,
        is_commission_party: type === 'supplier' ? Boolean(is_commission_party) : false,
      };

      if (hasOpeningBalance) {
        updateFields.opening_balance = Number(opening_balance);
      }

      let passwordSql = '';
      if (Object.prototype.hasOwnProperty.call(req.body, 'password')) {
        passwordSql = ', password = $password';
        updateFields.password = password?.trim() || null;
      }

      const openingBalanceSql = hasOpeningBalance
        ? `,
          balance = balance - opening_balance + $opening_balance,
          opening_balance = $opening_balance`
        : '';

      await db.namedQueryOne(`
        UPDATE parties SET
          name = $name,
          type = $type,
          phone_number = $phone_number,
          link_otp_number = $link_otp_number,
          address = $address,
          country = $country,
          state_id = $state_id,
          city_id = $city_id,
          discount = $discount,
          updated_by = $updated_by,
          deal_type = $deal_type,
          priority_type = $priority_type,
          due_limit = $due_limit,
          due_days = $due_days${passwordSql}${openingBalanceSql},
          code = $code,
          transport = $transport,
          is_commission_party = $is_commission_party,
          updated_at = NOW()
        WHERE id = $party_id
      `, updateFields);

      if (numbers) {
        await db.query(`DELETE FROM party_numbers WHERE party_id = $1`, [party_id]);

        if (numbers.length > 0) {
          const numbersValues = numbers.map((n) => `('${party_id}', '${party.store_id}', '${n.number}', '${n.name || ''}', '${n.password || ''}')`).join(',');
          await db.query(`
             INSERT INTO party_numbers (party_id, store_id, number, name, password)
             VALUES ${numbersValues}
           `);
        }
      }
    }

    await db.query('COMMIT');

    notifyActivity({
      storeId: party.store_id,
      module: 'party',
      action: 'update',
      actorUserId: req.user.id,
      entityId: party_id,
      summary: { label: `${type}: ${name}` },
    }).catch(() => {});

    res.status(204).end();
  } catch (error) {
    await db.query('ROLLBACK');
    next(error);
  } finally {
    db.release();
  }
};
