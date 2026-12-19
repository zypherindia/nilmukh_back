/**
 * @returns {Promise<{ id: string, influencer_id: string, balance?: number } | null>}
 */
async function getInfluencedParty(db, partyId) {
  if (!partyId) return null;
  return db.queryOne(
    `
      SELECT id, influencer_id, balance
      FROM influenced_parties
      WHERE party_id = $1
      LIMIT 1
    `,
    [partyId],
  );
}

/**
 * Link a customer party to an influencer (first influencer wins).
 * If party is already connected, never switch to another influencer.
 *
 * @returns {Promise<{
 *   record: object | null,
 *   attached: boolean,
 *   already_linked: boolean,
 *   influencer_id: string | null,
 * }>}
 */
async function attachInfluencerByCode(db, partyId, influencerCode, platform = 'web') {
  const empty = {
    record: null,
    attached: false,
    already_linked: false,
    influencer_id: null,
  };

  if (!partyId) return empty;

  const existing = await getInfluencedParty(db, partyId);
  if (existing) {
    return {
      record: existing,
      attached: false,
      already_linked: true,
      influencer_id: existing.influencer_id,
    };
  }

  const code = String(influencerCode || '').trim();
  if (!code) return empty;

  const influencer = await db.queryOne(
    `
      SELECT id, code, commision
      FROM influencers
      WHERE LOWER(code) = LOWER($1)
      LIMIT 1
    `,
    [code],
  );
  if (!influencer) return empty;

  // Race-safe: unique(party_id) + ON CONFLICT keeps first link forever
  const linked = await db.queryOne(
    `
      INSERT INTO influenced_parties (
        party_id,
        influencer_id,
        platform,
        balance
      )
      VALUES ($1, $2, $3, 0)
      ON CONFLICT (party_id) DO NOTHING
      RETURNING *
    `,
    [partyId, influencer.id, platform || 'web'],
  );

  if (linked) {
    return {
      record: linked,
      attached: true,
      already_linked: false,
      influencer_id: linked.influencer_id,
    };
  }

  const afterConflict = await getInfluencedParty(db, partyId);
  return {
    record: afterConflict,
    attached: false,
    already_linked: Boolean(afterConflict),
    influencer_id: afterConflict?.influencer_id || null,
  };
}

/**
 * After a successful ecommerce order:
 * - insert influence_logs first (unique order_id → race-safe)
 * - credit influencers.balance
 * - credit influenced_parties.balance (party-wise total)
 * Always uses the party’s existing influencer link — never a new code.
 */
async function recordInfluenceForOrder(db, { partyId, orderId, orderAmount }) {
  if (!partyId || !orderId) return null;

  // Isolate from outer payment transaction so a commission failure cannot abort order create.
  await db.query('SAVEPOINT influence_order_credit');

  try {
    const existingLog = await db.queryOne(
      `
        SELECT id
        FROM influence_logs
        WHERE order_id = $1
        LIMIT 1
      `,
      [orderId],
    );
    if (existingLog) {
      await db.query('RELEASE SAVEPOINT influence_order_credit');
      return existingLog;
    }

    const link = await db.queryOne(
      `
        SELECT
          ip.id AS influenced_party_id,
          ip.influencer_id,
          i.commision
        FROM influenced_parties ip
        INNER JOIN influencers i ON i.id = ip.influencer_id
        WHERE ip.party_id = $1
        LIMIT 1
      `,
      [partyId],
    );
    if (!link) {
      await db.query('RELEASE SAVEPOINT influence_order_credit');
      return null;
    }

    const commissionPercent = Number(link.commision) || 0;
    const baseAmount = Number(orderAmount) || 0;
    const amount = Number(((baseAmount * commissionPercent) / 100).toFixed(2));

    // Insert log first; unique(order_id) prevents double-credit under concurrency.
    const log = await db.queryOne(
      `
        INSERT INTO influence_logs (
          party_id,
          order_id,
          influencer_id,
          status,
          commision,
          amount
        )
        VALUES ($1, $2, $3, 'paid', $4, $5)
        ON CONFLICT (order_id) DO NOTHING
        RETURNING *
      `,
      [partyId, orderId, link.influencer_id, commissionPercent, amount],
    );

    if (!log) {
      const raced = await db.queryOne(
        `
          SELECT id
          FROM influence_logs
          WHERE order_id = $1
          LIMIT 1
        `,
        [orderId],
      );
      await db.query('RELEASE SAVEPOINT influence_order_credit');
      return raced;
    }

    if (amount > 0) {
      await db.query(
        `
          UPDATE influencers
          SET
            balance = balance + $2,
            updated_at = NOW()
          WHERE id = $1
        `,
        [link.influencer_id, amount],
      );

      await db.query(
        `
          UPDATE influenced_parties
          SET
            balance = balance + $2,
            updated_at = NOW()
          WHERE id = $1
        `,
        [link.influenced_party_id, amount],
      );
    }

    await db.query('RELEASE SAVEPOINT influence_order_credit');
    return log;
  } catch (error) {
    try {
      await db.query('ROLLBACK TO SAVEPOINT influence_order_credit');
      await db.query('RELEASE SAVEPOINT influence_order_credit');
    } catch (rollbackError) {
      console.warn(
        'Could not rollback influence savepoint:',
        rollbackError?.message || rollbackError,
      );
    }
    throw error;
  }
}

module.exports = {
  getInfluencedParty,
  attachInfluencerByCode,
  recordInfluenceForOrder,
};
