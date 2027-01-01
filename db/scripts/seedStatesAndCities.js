/**
 * Seed `countries`, `states`, and `cities` from a local JSON or CSV file.
 *
 * Safe by default (dry-run). Pass --apply to write to PostgreSQL.
 *
 * Usage (from nilmukh_back/):
 *   node db/scripts/seedStatesAndCities.js                         # dry-run using db/data/india_states_cities.json
 *   node db/scripts/seedStatesAndCities.js --apply                 # apply to PostgreSQL
 *   node db/scripts/seedStatesAndCities.js --file <path> --apply   # use a custom JSON or CSV file
 *
 * Supported input formats:
 *   1. CSV with columns like:
 *      - "State / Union Territory" & "City/Town" (Kaggle Cities_Towns_District_State_India.csv)
 *      - "state" / "state_name" & "city" / "city_name"
 *   2. JSON array of row objects:
 *      - [{ "State / Union Territory": "Gujarat", "City/Town": "Surat" }, ...]
 *      - [{ "state": "Gujarat", "city": "Surat" }, ...]
 *   3. JSON state->cities map:
 *      - { "Gujarat": ["Surat", "Ahmedabad"], "Maharashtra": ["Mumbai"] }
 *   4. JSON array of state objects:
 *      - [{ "state": "Gujarat", "cities": ["Surat", "Ahmedabad"] }]
 */
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

require('dotenv').config({
  path: path.join(__dirname, '../../.env'),
  override: true,
});

const DEFAULT_DATA_CANDIDATES = [
  path.join(__dirname, '../data/india_states_cities.json'),
  path.join(__dirname, '../data/Cities_Towns_District_State_India.csv'),
  path.join(__dirname, '../data/states_cities.json'),
  path.join(__dirname, '../data/states_cities.csv'),
];

function getArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefix = `${flag}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : null;
}

const APPLY = process.argv.includes('--apply');
const COUNTRY_NAME = (getArgValue('--country') || 'India').trim();
const FILE_ARG = getArgValue('--file');

function resolveSsl() {
  if (process.env.DB_SSL === 'true') return { rejectUnauthorized: false };
  if (process.env.DB_SSL === 'false') return false;
  const host = String(process.env.DB_HOST || '').toLowerCase();
  const env = String(process.env.NODE_ENV || 'local').toLowerCase();
  if (env === 'local' || env === 'dev' || host === 'localhost' || host === '127.0.0.1') {
    return false;
  }
  return { rejectUnauthorized: false };
}

function createPool() {
  return new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: resolveSsl(),
  });
}

function normalizeKey(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function cleanName(str) {
  return String(str || '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveInputFile() {
  if (FILE_ARG) {
    const resolved = path.isAbsolute(FILE_ARG)
      ? FILE_ARG
      : path.resolve(process.cwd(), FILE_ARG);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Input file not found: ${resolved}`);
    }
    return resolved;
  }

  for (const candidate of DEFAULT_DATA_CANDIDATES) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `No input file found. Pass --file <path> or place your file at:\n  - ${DEFAULT_DATA_CANDIDATES.join('\n  - ')}`,
  );
}

function parseCsvRows(text) {
  const cleanText = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i += 1) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => cleanName(h));
  const objects = [];
  for (let i = 1; i < rows.length; i += 1) {
    const values = rows[i];
    if (values.every((v) => !cleanName(v))) continue;
    const obj = {};
    for (let j = 0; j < headers.length; j += 1) {
      if (headers[j]) obj[headers[j]] = values[j] ?? '';
    }
    objects.push(obj);
  }
  return objects;
}

function pickField(obj, candidates) {
  const entries = Object.entries(obj || {});
  for (const candidate of candidates) {
    const target = normalizeKey(candidate);
    for (const [k, v] of entries) {
      if (normalizeKey(k) === target && cleanName(v)) {
        return cleanName(v);
      }
    }
  }
  return '';
}

const STATE_FIELD_CANDIDATES = [
  'State / Union Territory',
  'state / union territory',
  'state_name',
  'stateName',
  'state',
  'State',
];

const CITY_FIELD_CANDIDATES = [
  'City/Town',
  'city/town',
  'city_name',
  'cityName',
  'city',
  'City',
  'town',
  'Town',
];

/**
 * Normalizes any supported JSON/CSV payload into a Map:
 *   stateKey -> { name: string, cities: Map<cityKey, string> }
 */
function extractStatesAndCities(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  const stateMap = new Map();

  const addPair = (rawState, rawCity) => {
    const state = cleanName(rawState);
    const city = cleanName(rawCity);
    if (!state) return;

    const stateKey = normalizeKey(state);
    if (!stateMap.has(stateKey)) {
      stateMap.set(stateKey, { name: state, cities: new Map() });
    }
    if (city) {
      const cityKey = normalizeKey(city);
      const entry = stateMap.get(stateKey);
      if (!entry.cities.has(cityKey)) {
        entry.cities.set(cityKey, city);
      }
    }
  };

  if (ext === '.csv') {
    const rows = parseCsvRows(raw);
    for (const row of rows) {
      addPair(
        pickField(row, STATE_FIELD_CANDIDATES),
        pickField(row, CITY_FIELD_CANDIDATES),
      );
    }
    return { rowCount: rows.length, stateMap };
  }

  if (ext === '.json') {
    const parsed = JSON.parse(raw);

    if (
      parsed
      && !Array.isArray(parsed)
      && (parsed['@type'] === 'sc:Dataset' || parsed.recordSet)
    ) {
      throw new Error(
        `The file "${path.basename(filePath)}" is a Kaggle Croissant metadata JSON, not the actual dataset rows.\n`
        + `Download the CSV ("Cities_Towns_District_State_India.csv") from:\n  ${parsed.url || 'Kaggle'}\n`
        + 'and run this script with --file <path-to-csv>.',
      );
    }

    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const stateName = pickField(item, [...STATE_FIELD_CANDIDATES, 'name']);
        if (Array.isArray(item.cities)) {
          if (item.cities.length === 0) addPair(stateName, '');
          for (const c of item.cities) {
            const cityName = typeof c === 'string'
              ? c
              : pickField(c, [...CITY_FIELD_CANDIDATES, 'name']);
            addPair(stateName, cityName);
          }
        } else {
          addPair(stateName, pickField(item, CITY_FIELD_CANDIDATES));
        }
      }
      return { rowCount: parsed.length, stateMap };
    }

    if (parsed && typeof parsed === 'object') {
      const entries = Object.entries(parsed);
      for (const [stateName, cities] of entries) {
        if (Array.isArray(cities)) {
          if (cities.length === 0) addPair(stateName, '');
          for (const c of cities) {
            const cityName = typeof c === 'string'
              ? c
              : pickField(c, [...CITY_FIELD_CANDIDATES, 'name']);
            addPair(stateName, cityName);
          }
        }
      }
      return { rowCount: entries.length, stateMap };
    }

    throw new Error('Unsupported JSON structure.');
  }

  throw new Error(`Unsupported file extension "${ext}". Use .json or .csv.`);
}

async function ensureCountry(client, countryName) {
  const existing = await client.query(
    'SELECT id, name FROM countries WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) LIMIT 1',
    [countryName],
  );
  if (existing.rows.length > 0) {
    return { id: existing.rows[0].id, name: existing.rows[0].name, created: false };
  }

  if (!APPLY) {
    return { id: null, name: countryName, created: true };
  }

  const inserted = await client.query(
    'INSERT INTO countries (name) VALUES ($1) RETURNING id, name',
    [countryName],
  );
  return { id: inserted.rows[0].id, name: inserted.rows[0].name, created: true };
}

async function batchInsertCities(client, rowsToInsert, chunkSize = 500) {
  for (let i = 0; i < rowsToInsert.length; i += chunkSize) {
    const chunk = rowsToInsert.slice(i, i + chunkSize);
    const values = [];
    const placeholders = chunk.map((item, idx) => {
      const base = idx * 2;
      values.push(item.name, item.stateId);
      return `($${base + 1}, $${base + 2})`;
    });
    await client.query(
      `INSERT INTO cities (name, state_id) VALUES ${placeholders.join(', ')}`,
      values,
    );
  }
}

async function main() {
  const inputFile = resolveInputFile();
  const { rowCount, stateMap } = extractStatesAndCities(inputFile);

  let totalCitiesInInput = 0;
  for (const entry of stateMap.values()) {
    totalCitiesInInput += entry.cities.size;
  }

  console.log(`Mode: ${APPLY ? 'APPLY (writes to DB)' : 'DRY-RUN (no DB changes)'}`);
  console.log(`Input file: ${inputFile}`);
  console.log(`Records read: ${rowCount}`);
  console.log(`Unique states: ${stateMap.size}, Unique cities: ${totalCitiesInInput}`);

  if (stateMap.size === 0) {
    console.log('Nothing to import.');
    return;
  }

  const pool = createPool();
  const client = await pool.connect();

  try {
    if (APPLY) await client.query('BEGIN');

    const country = await ensureCountry(client, COUNTRY_NAME);
    console.log(
      `Country "${country.name}": ${country.created ? 'will insert / inserted' : `found (${country.id})`}`,
    );

    const existingStatesRes = country.id
      ? await client.query(
        'SELECT id, name, country_id FROM states WHERE country_id = $1 OR country_id IS NULL',
        [country.id],
      )
      : { rows: [] };

    const existingStatesByKey = new Map();
    for (const row of existingStatesRes.rows) {
      const key = normalizeKey(row.name);
      if (!existingStatesByKey.has(key)) {
        existingStatesByKey.set(key, row);
      }
    }

    let statesInserted = 0;
    let statesReused = 0;
    const stateIdsByKey = new Map();

    for (const [stateKey, stateEntry] of stateMap.entries()) {
      const existing = existingStatesByKey.get(stateKey);
      if (existing) {
        if (APPLY && !existing.country_id && country.id) {
          await client.query('UPDATE states SET country_id = $1 WHERE id = $2', [
            country.id,
            existing.id,
          ]);
        }
        stateIdsByKey.set(stateKey, existing.id);
        statesReused += 1;
      } else {
        statesInserted += 1;
        if (APPLY) {
          const inserted = await client.query(
            'INSERT INTO states (name, country_id) VALUES ($1, $2) RETURNING id',
            [stateEntry.name, country.id],
          );
          stateIdsByKey.set(stateKey, inserted.rows[0].id);
        }
      }
    }

    const existingStateIds = Array.from(stateIdsByKey.values()).filter(Boolean);
    const existingCitiesSet = new Set();

    if (existingStateIds.length > 0) {
      const existingCitiesRes = await client.query(
        'SELECT name, state_id FROM cities WHERE state_id = ANY($1::uuid[])',
        [existingStateIds],
      );
      for (const row of existingCitiesRes.rows) {
        existingCitiesSet.add(`${row.state_id}:${normalizeKey(row.name)}`);
      }
    }

    const citiesToInsert = [];
    let citiesSkipped = 0;

    for (const [stateKey, stateEntry] of stateMap.entries()) {
      const stateId = stateIdsByKey.get(stateKey) || `DRY_RUN_${stateKey}`;
      for (const [cityKey, cityName] of stateEntry.cities.entries()) {
        if (stateIdsByKey.has(stateKey) && existingCitiesSet.has(`${stateId}:${cityKey}`)) {
          citiesSkipped += 1;
        } else {
          citiesToInsert.push({ name: cityName, stateId });
        }
      }
    }

    if (APPLY && citiesToInsert.length > 0) {
      await batchInsertCities(client, citiesToInsert);
    }

    if (APPLY) await client.query('COMMIT');

    console.log('\nSummary:');
    console.log(`  States existing/reused : ${statesReused}`);
    console.log(`  States ${APPLY ? 'inserted' : 'to insert'}       : ${statesInserted}`);
    console.log(`  Cities existing/skipped: ${citiesSkipped}`);
    console.log(`  Cities ${APPLY ? 'inserted' : 'to insert'}       : ${citiesToInsert.length}`);

    if (!APPLY) {
      console.log('\nRe-run with --apply to commit these changes to PostgreSQL.');
    }
  } catch (err) {
    if (APPLY) await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
