#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Backfill transaction_items.old_price cleared by the bill-verify bug
 * (verifyBillItem used missing previous_rate and wrote NULL).
 *
 * For each verified line with NULL old_price:
 *   1) Restore from transaction_history when a matching line had old_price
 *   2) Else recompute from party / catalog reference (same as bill create)
 *
 * Run (dry-run, default):
 *   node db/scripts/fixTransactionItemsOldPrice.js
 *
 * Apply updates:
 *   node db/scripts/fixTransactionItemsOldPrice.js --apply
 *
 * Uses sadhna-back/.env: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
 */
const path = require('path');
const { Pool } = require('pg');

require('dotenv').config({
  path: path.join(__dirname, '../../.env'),
  override: true,
});

const {
  fetchPartyProductPrices,
  catalogRateForType,
  oldPriceIfChanged,
  resolveStoredOldPrice,
} = require('../../src/components/transaction/transactionLinePrice');

const APPLY = process.argv.includes('--apply');
const BILL_TYPES = ['sale', 'purchase', 'sale_return', 'purchase_return'];

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

function historyOldPriceForItem(historyRows, item) {
  const productId = item.product_id;
  const itemRate = Number(item.rate) || 0;
  let found = null;

  const scanItems = (items) => {
    if (!Array.isArray(items)) return;
    for (const hi of items) {
      if (hi.product_id !== productId) continue;
      const op = hi.old_price != null ? Number(hi.old_price) : null;
      if (!(op > 0)) continue;
      const hiRate = Number(hi.rate) || 0;
      const sameLine =
        Math.abs(hiRate - itemRate) < 0.005
        || (Number(hi.box) === Number(item.box)
          && Number(hi.box_quantity) === Number(item.box_quantity));
      if (!sameLine) continue;
      const resolved = oldPriceIfChanged(itemRate, op);
      if (resolved != null) found = resolved;
    }
  };

  for (const h of historyRows) {
    scanItems(h.old_data?.items);
    scanItems(h.new_data?.items);
  }
  return found;
}

async function loadCatalogMap(client, storeId, productIds) {
  if (!productIds.length) return new Map();
  const { rows } = await client.query(
    `
    SELECT p.id AS product_id, psd.purchase_price, psd.price, psd.wholes_saller_price
    FROM products p
    INNER JOIN product_store_details psd
      ON psd.product_id = p.id AND psd.store_id = $1
    WHERE p.id = ANY($2::uuid[])
    `,
    [storeId, productIds],
  );
  return new Map(rows.map((r) => [r.product_id, r]));
}

async function recomputeOldPrice(client, tx, item, partyPriceMap, catalogMap) {
  const productId = item.product_id;
  const dbp = catalogMap.get(productId);
  const partyPrice = partyPriceMap.get(productId);
  const referencePrice = partyPrice != null ? partyPrice : catalogRateForType(dbp, tx.type);
  return resolveStoredOldPrice(item.rate, null, referencePrice);
}

async function main() {
  const client = await pool.connect();
  const stats = {
    candidates: 0,
    fromHistory: 0,
    fromReference: 0,
    skipped: 0,
    updated: 0,
  };

  try {
    const { rows: candidates } = await client.query(
      `
      SELECT
        ti.id,
        ti.transaction_id,
        ti.product_id,
        ti.rate,
        ti.box,
        ti.box_quantity,
        t.type,
        t.store_id,
        t.party_id,
        t.transaction_number,
        t.bill_verified_at
      FROM transaction_items ti
      INNER JOIN transactions t ON t.id = ti.transaction_id
      WHERE t.is_deleted = FALSE
        AND t.type = ANY($1::text[])
        AND ti.is_verified = TRUE
        AND (ti.old_price IS NULL OR ti.old_price <= 0)
      ORDER BY t.bill_verified_at NULLS FIRST, ti.transaction_id, ti.id
      `,
      [BILL_TYPES],
    );

    stats.candidates = candidates.length;
    console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY-RUN'}`);
    console.log(`Candidate lines (verified, missing old_price): ${stats.candidates}`);

    if (!candidates.length) {
      console.log('Nothing to fix.');
      return;
    }

    const byTx = new Map();
    for (const row of candidates) {
      if (!byTx.has(row.transaction_id)) byTx.set(row.transaction_id, []);
      byTx.get(row.transaction_id).push(row);
    }

    if (APPLY) await client.query('BEGIN');

    for (const [transactionId, items] of byTx) {
      const tx = items[0];
      const { rows: historyRows } = await client.query(
        `
        SELECT old_data, new_data, created_at
        FROM transaction_history
        WHERE bill_id = $1
        ORDER BY created_at ASC
        `,
        [transactionId],
      );

      const productIds = [...new Set(items.map((i) => i.product_id).filter(Boolean))];
      const partyPriceMap = tx.party_id
        ? await fetchPartyProductPrices(
          { queryAll: (sql, params) => client.query(sql, params).then((r) => r.rows) },
          tx.party_id,
          productIds,
        )
        : new Map();
      const catalogMap = await loadCatalogMap(client, tx.store_id, productIds);

      for (const item of items) {
        let old_price = historyOldPriceForItem(historyRows, item);
        let source = 'history';

        if (old_price == null) {
          old_price = await recomputeOldPrice(
            client,
            tx,
            item,
            partyPriceMap,
            catalogMap,
          );
          source = 'reference';
        }

        if (old_price == null) {
          stats.skipped += 1;
          continue;
        }

        if (source === 'history') stats.fromHistory += 1;
        else stats.fromReference += 1;

        if (APPLY) {
          await client.query(
            'UPDATE transaction_items SET old_price = $1 WHERE id = $2',
            [old_price, item.id],
          );
        }

        stats.updated += 1;
        console.log(
          `  ${APPLY ? 'updated' : 'would update'} item ${item.id}`
          + ` bill #${tx.transaction_number} product ${item.product_id}`
          + ` rate=${item.rate} old_price=${old_price} (${source})`,
        );
      }
    }

    if (APPLY) await client.query('COMMIT');

    console.log('\nSummary:');
    console.log(`  Candidates:     ${stats.candidates}`);
    console.log(`  ${APPLY ? 'Updated' : 'Would update'}:  ${stats.updated}`);
    console.log(`    from history:   ${stats.fromHistory}`);
    console.log(`    from reference: ${stats.fromReference}`);
    console.log(`  Skipped (no diff): ${stats.skipped}`);
    if (!APPLY && stats.updated > 0) {
      console.log('\nRe-run with --apply to write changes.');
    }
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      /* ignore */
    }
    console.error(err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
