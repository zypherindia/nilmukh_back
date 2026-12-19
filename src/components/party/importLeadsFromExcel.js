const Joi = require('joi');
const fs = require('fs');
const xlsx = require('xlsx');
const ServerError = require('@/utils/serverError');
const Schema = require('@/config/validationSchema');
const { emptyCourier } = require('@/components/party/partyCourier.helper');

function isFilled(v) {
  if (v === undefined || v === null) return false;
  const s = String(v).trim();
  return s !== '' && s.toLowerCase() !== 'undefined' && s.toLowerCase() !== 'null';
}

function norm(s) {
  if (s === undefined || s === null) return '';
  return String(s).trim().toLowerCase();
}

function normKey(k) {
  return String(k)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_');
}

function pick(row, keys) {
  for (const k of keys) {
    if (isFilled(row[k])) return row[k];
  }
  return undefined;
}

function readExcelRows(filePath) {
  const wb = xlsx.readFile(filePath, { cellDates: true });
  const sheetName = wb.SheetNames?.[0];
  if (!sheetName) return [];
  const ws = wb.Sheets[sheetName];
  const raw = xlsx.utils.sheet_to_json(ws, { defval: '' });
  if (!Array.isArray(raw)) return [];

  return raw.map((r) => {
    const out = {};
    for (const [k, v] of Object.entries(r)) out[normKey(k)] = v;
    return out;
  });
}

function isEmptyRow(row) {
  return Object.values(row).every((v) => !isFilled(v));
}

function toPhone10(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return null;
  if (!/^\d{10}$/.test(digits)) return null;
  return digits;
}

async function resolveStateId(db, state_id_raw, state_name_raw, rowNo) {
  if (isFilled(state_id_raw)) {
    const state_id = String(state_id_raw).trim();
    const exists = await db.queryOne('SELECT id FROM states WHERE id = $1', [state_id]);
    if (!exists) throw new ServerError('INVALID_DATA', `State id not found at row ${rowNo}`);
    return state_id;
  }

  if (isFilled(state_name_raw)) {
    const name = norm(state_name_raw);
    const row = await db.queryOne(
      'SELECT id FROM states WHERE LOWER(name) = $1 LIMIT 1',
      [name],
    );
    if (!row) throw new ServerError('INVALID_DATA', `State "${state_name_raw}" not found at row ${rowNo}`);
    return row.id;
  }

  return null;
}

async function resolveCityId(db, stateId, city_id_raw, city_name_raw, rowNo) {
  if (isFilled(city_id_raw)) {
    const city_id = String(city_id_raw).trim();
    const exists = stateId
      ? await db.queryOne('SELECT id FROM cities WHERE id = $1 AND state_id = $2', [city_id, stateId])
      : await db.queryOne('SELECT id FROM cities WHERE id = $1', [city_id]);
    if (!exists) throw new ServerError('INVALID_DATA', `City id not found at row ${rowNo}`);
    return city_id;
  }

  if (isFilled(city_name_raw)) {
    const name = norm(city_name_raw);
    const query = stateId
      ? 'SELECT id FROM cities WHERE state_id = $1 AND LOWER(name) = $2 LIMIT 1'
      : 'SELECT id FROM cities WHERE LOWER(name) = $1 LIMIT 2';
    const params = stateId ? [stateId, name] : [name];

    const rows = await (stateId
      ? db.queryAll(query, params)
      : db.queryAll(query, params));

    if (!rows.length) {
      throw new ServerError('INVALID_DATA', `City "${city_name_raw}" not found at row ${rowNo}`);
    }

    if (!stateId && rows.length > 1) {
      throw new ServerError(
        'INVALID_DATA',
        `City "${city_name_raw}" exists in multiple states. Please include State for row ${rowNo}`,
      );
    }

    return rows[0].id;
  }

  return null;
}

exports.validationSchema = {
  body: Joi.object({
    store_id: Schema.uuid().required(),
    mode: Joi.string().valid('create', 'upsert').default('upsert'),
  }),
};

exports.controller = async (req, res, next, db) => {
  if (!req.file?.path) throw new ServerError('INVALID_DATA', 'Excel file is required (field: file)');

  req.user.generalPermissionCheck('party.lead.create');
  const { store_id, mode = 'upsert' } = req.body;
  req.user.permissionCheck(store_id, 'party.lead.create');

  const filePath = req.file.path;

  try {
    const rawRows = readExcelRows(filePath);
    if (!rawRows.length) throw new ServerError('INVALID_DATA', 'Excel is empty');

    const dataRows = rawRows
      .map((row, idx) => ({ row, line: idx + 2 }))
      .filter(({ row }) => !isEmptyRow(row));

    if (!dataRows.length) throw new ServerError('INVALID_DATA', 'Excel has no lead rows');

    const results = [];
    const validationFailures = [];
    const preparedRows = [];

    for (const { row, line } of dataRows) {
      const errors = [];
      const fail = (message) => {
        if (message && !errors.includes(message)) errors.push(message);
      };

      const name = pick(row, ['name', 'lead_name', 'lead']);
      const phone_number_raw = pick(row, [
        'phone_number',
        'phone',
        'mobile',
        'mobile_number',
        'lead_phone',
      ]);
      const country = pick(row, ['country']) || 'India';
      const state_id_raw = pick(row, ['state_id', 'stateid']);
      const state_name_raw = pick(row, ['state', 'state_name']);
      const city_id_raw = pick(row, ['city_id', 'cityid']);
      const city_name_raw = pick(row, ['city', 'city_name']);

      if (!isFilled(name)) fail('Missing name');
      if (!isFilled(phone_number_raw)) fail('Missing mobile/phone_number');

      const phone_number = toPhone10(phone_number_raw);
      if (!phone_number) fail('Mobile must be 10 digits');

      let state_id = null;
      let city_id = null;

      try {
        state_id = await resolveStateId(db, state_id_raw, state_name_raw, line);
      } catch (err) {
        fail(err?.message || String(err));
      }

      try {
        city_id = await resolveCityId(db, state_id, city_id_raw, city_name_raw, line);
      } catch (err) {
        fail(err?.message || String(err));
      }

      if (!errors.length) {
        // Phone number is unique per store (across all party types).
        // Pre-check to show row-level errors instead of failing inside INSERT.
        const existingParty = await db.queryOne(
          'SELECT id, type FROM parties WHERE store_id = $1 AND phone_number = $2 AND is_deleted = false LIMIT 1',
          [store_id, phone_number],
        );

        if (existingParty) {
          if (existingParty.type !== 'lead') {
            fail(`Phone number already exists for ${existingParty.type} (row ${line})`);
          } else if (mode === 'create') {
            fail(`Phone number already exists for lead (row ${line})`);
          } else {
            preparedRows.push({
              line,
              action: 'update',
              party_id: existingParty.id,
              body: {
                name: String(name).trim(),
                country,
                state_id,
                city_id,
                phone_number,
              },
            });
          }
        } else {
          preparedRows.push({
            line,
            action: 'create',
            party_id: null,
            body: { name: String(name).trim(), country, state_id, city_id, phone_number },
          });
        }
      }

      if (errors.length) {
        validationFailures.push({
          row: line,
          status: 'failed',
          errors,
          error: errors.join(' | '),
        });
      }
    }

    if (validationFailures.length) {
      return res.status(400).json({
        message: `Import validation failed for ${validationFailures.length} of ${dataRows.length} row(s)`,
        created: 0,
        failed: validationFailures.length,
        total: dataRows.length,
        results: validationFailures,
      });
    }

    await db.query('BEGIN');

    let created = 0;
    let updated = 0;

    try {
      for (const item of preparedRows) {
        if (item.action === 'update') {
          await db.namedQueryOne(`
            UPDATE parties SET
              name = $name,
              country = $country,
              state_id = $state_id,
              city_id = $city_id,
              phone_number = $phone_number,
              deal_type = 'wholes_seller',
              priority_type = 'none',
              party_source = 'store',
              updated_by = $updated_by,
              updated_at = CURRENT_TIMESTAMP
            WHERE id = $party_id
          `, {
            name: item.body.name,
            country: item.body.country,
            state_id: item.body.state_id,
            city_id: item.body.city_id,
            phone_number: item.body.phone_number,
            updated_by: req.user.id,
            party_id: item.party_id,
          });
          updated += 1;
          results.push({ row: item.line, status: 'updated' });
          continue;
        }

        await db.namedQueryOne(`
          INSERT INTO parties (
            store_id, type, name, phone_number, link_otp_number, address,
            country, state_id, city_id,
            discount, opening_balance, balance,
            created_by, updated_by,
            priority_type, due_limit, due_days,
            password, app_allow,
            deal_type, code, transport,
            party_source, is_commission_party, courier
          )
          VALUES (
            $store_id, 'lead', $name, $phone_number, null, '',
            $country, $state_id, $city_id,
            0, 0, 0,
            $created_by, $updated_by,
            'none', 0, 0,
            null, true,
            'wholes_seller', null, null,
            'store', false, $courier::jsonb
          )
          RETURNING id
        `, {
          store_id,
          name: item.body.name,
          phone_number: item.body.phone_number,
          country: item.body.country,
          state_id: item.body.state_id,
          city_id: item.body.city_id,
          created_by: req.user.id,
          updated_by: req.user.id,
          courier: JSON.stringify(emptyCourier()),
        });

        created += 1;
        results.push({ row: item.line, status: 'created' });
      }

      await db.query('COMMIT');

      return res.status(200).json({
        created,
        updated,
        failed: 0,
        total: dataRows.length,
        results,
      });
    } catch (err) {
      await db.query('ROLLBACK');
      const message = err?.message || String(err);
      return res.status(400).json({
        message: `Import failed: ${message}`,
        created,
        updated,
        failed: 1,
        total: dataRows.length,
        results: [{ row: '—', status: 'failed', errors: [message], error: message }],
      });
    }
  } finally {
    try {
      fs.unlinkSync(filePath);
    } catch {
      // ignore
    }
  }
};

