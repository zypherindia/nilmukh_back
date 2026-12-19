const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

const crypto = require('crypto');

const SCOPES = ['general', 'product', 'category', 'category_type', 'party', 'influencer'];
const DISCOUNT_TYPES = ['percent', 'flat'];

/** Confusion-safe alphabet: no 0/O, 1/I (L kept to match product alphabet/examples). */
const COUPON_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const normalizeCode = (code) => String(code || '').trim().toUpperCase();

/** General + party + influencer coupons discount the full cart (not product-line scoped). */
function isWholeCartScope(scope) {
  return scope === 'general' || scope === 'party' || scope === 'influencer';
}

/**
 * Audience-restricted coupons:
 * - party → explicit party targets
 * - influencer / is_influencer → all customers linked in influenced_parties
 */
function isRestrictedAudienceScope(couponOrScope) {
  if (typeof couponOrScope === 'string') {
    return couponOrScope === 'party' || couponOrScope === 'influencer';
  }
  const scope = couponOrScope?.scope;
  return (
    scope === 'party'
    || scope === 'influencer'
    || couponOrScope?.is_influencer === true
  );
}

function isInfluencerAudience(coupon) {
  return coupon?.scope === 'influencer' || coupon?.is_influencer === true;
}

/**
 * Secure random coupon code: XXXX-XXXX-XXXX
 * @param {{ groups?: number, groupLength?: number }} [options]
 * @returns {string}
 */
function generateCouponCode({ groups = 3, groupLength = 4 } = {}) {
  const alphabet = COUPON_CODE_ALPHABET;
  const total = groups * groupLength;
  if (total < 1) throw new ServerError('INVALID_DATA', 'Invalid coupon code length');

  const chars = [];
  const maxUnbiased = 256 - (256 % alphabet.length);

  while (chars.length < total) {
    const buf = crypto.randomBytes(Math.max(total - chars.length, 16));
    for (let i = 0; i < buf.length && chars.length < total; i += 1) {
      const byte = buf[i];
      if (byte >= maxUnbiased) continue;
      chars.push(alphabet[byte % alphabet.length]);
    }
  }

  const raw = chars.join('');
  const parts = [];
  for (let g = 0; g < groups; g += 1) {
    const start = g * groupLength;
    parts.push(raw.slice(start, start + groupLength));
  }
  return parts.join('-');
}

const discountRangeSchema = Joi.object({
  min_amount: Joi.number().min(0).required(),
  max_amount: Joi.number().min(0).allow(null).optional(),
  discount: Joi.number().positive().required(),
}).custom((value, helpers) => {
  if (
    value.max_amount != null
    && Number(value.max_amount) < Number(value.min_amount)
  ) {
    return helpers.error('any.invalid');
  }
  return value;
}, 'range bounds');

const discountJsonSchema = Joi.object({
  type: Joi.string().valid(...DISCOUNT_TYPES).required(),
  ranges: Joi.array().items(discountRangeSchema).min(1).required(),
}).required();

const couponFieldsSchema = {
  code: Joi.string().trim().min(2).max(50).required(),
  title: Joi.string().trim().min(1).max(255).required(),
  description: Joi.string().allow('', null).max(2000).optional(),
  scope: Joi.string().valid(...SCOPES).required(),
  priority: Joi.number().integer().min(0).max(999999).default(0),
  // Preferred: discount jsonb ranges (migration 20261116132956)
  discount: discountJsonSchema.optional(),
  // Legacy flat fields — still accepted and converted into discount jsonb
  discount_type: Joi.string().valid(...DISCOUNT_TYPES).optional(),
  discount_value: Joi.number().positive().optional(),
  max_discount_amount: Joi.number().min(0).allow(null).optional(),
  min_order_amount: Joi.number().min(0).default(0),
  min_eligible_amount: Joi.number().min(0).default(0),
  starts_at: Joi.date().iso().allow(null).optional(),
  ends_at: Joi.date().iso().allow(null).optional(),
  usage_limit_total: Joi.number().integer().min(1).allow(null).optional(),
  usage_limit_per_party: Joi.number().integer().min(1).allow(null).optional(),
  is_auto_apply: Joi.boolean().default(false),
  is_stackable: Joi.boolean().default(false),
  is_active: Joi.boolean().default(true),
  target_ids: Joi.array().items(Schema.uuid()).default([]),
};

/**
 * Normalize API body → discount jsonb + legacy columns for dual-write.
 */
function buildDiscountPayload(body = {}) {
  if (body.discount && typeof body.discount === 'object') {
    const type = body.discount.type;
    const ranges = (body.discount.ranges || []).map((r) => ({
      min_amount: Number(r.min_amount) || 0,
      max_amount: r.max_amount == null ? null : Number(r.max_amount),
      discount: Number(r.discount),
    }));
    if (!type || !ranges.length) {
      throw new ServerError('INVALID_DATA', 'discount.type and discount.ranges are required');
    }
    const first = ranges[0];
    return {
      discount: { type, ranges },
      discount_type: type,
      discount_value: first.discount,
      min_order_amount: Number(body.min_order_amount ?? first.min_amount) || 0,
    };
  }

  const type = body.discount_type;
  const value = body.discount_value;
  if (!type || value == null) {
    throw new ServerError(
      'INVALID_DATA',
      'Provide discount ({ type, ranges }) or discount_type + discount_value',
    );
  }

  const minOrder = Number(body.min_order_amount) || 0;
  return {
    discount: {
      type,
      ranges: [
        {
          min_amount: minOrder,
          max_amount: null,
          discount: Number(value),
        },
      ],
    },
    discount_type: type,
    discount_value: Number(value),
    min_order_amount: minOrder,
  };
}

function parseDiscountConfig(coupon) {
  const raw = coupon?.discount;
  if (raw && typeof raw === 'object') {
    const type = raw.type || coupon.discount_type || 'percent';
    const ranges = Array.isArray(raw.ranges) ? raw.ranges : [];
    if (ranges.length) {
      return {
        type,
        ranges: ranges.map((r) => ({
          min_amount: Number(r.min_amount) || 0,
          max_amount: r.max_amount == null || r.max_amount === '' ? null : Number(r.max_amount),
          discount: Number(r.discount) || 0,
        })),
      };
    }
  }

  // Legacy fallback: single open-ended range from flat columns
  if (coupon?.discount_type && coupon?.discount_value != null) {
    return {
      type: coupon.discount_type,
      ranges: [
        {
          min_amount: Number(coupon.min_order_amount) || 0,
          max_amount: null,
          discount: Number(coupon.discount_value) || 0,
        },
      ],
    };
  }

  return null;
}

/**
 * Pick the matching discount range for cart base amount.
 * Range matches when: base >= min_amount AND (max_amount is null OR base <= max_amount)
 * Prefer the highest min_amount among matches.
 */
function resolveDiscountRange(coupon, baseAmount) {
  const config = parseDiscountConfig(coupon);
  if (!config) return null;

  const base = Number(baseAmount) || 0;
  const matches = config.ranges
    .filter((r) => {
      if (base < Number(r.min_amount) || 0) return false;
      if (r.max_amount != null && base > Number(r.max_amount)) return false;
      return Number(r.discount) > 0;
    })
    .sort((a, b) => Number(b.min_amount) - Number(a.min_amount));

  if (!matches.length) return null;
  return { type: config.type, range: matches[0] };
}

function computeDiscountAmount(type, discountValue, base, maxDiscountAmount = null) {
  let discount = 0;
  if (type === 'percent') {
    discount = (base * Number(discountValue)) / 100;
    if (maxDiscountAmount != null) {
      discount = Math.min(discount, Number(maxDiscountAmount));
    }
  } else {
    discount = Math.min(Number(discountValue), base);
  }
  return Number(Math.max(0, discount).toFixed(2));
}

function targetTypeForScope(scope) {
  if (scope === 'product') return 'product';
  if (scope === 'category') return 'category';
  if (scope === 'category_type') return 'category_type';
  if (scope === 'party') return 'party';
  if (scope === 'influencer') return 'influencer';
  return null;
}

async function assertTargetsExist(db, storeId, scope, targetIds) {
  const ids = [...new Set((targetIds || []).filter(Boolean))];
  const targetType = targetTypeForScope(scope);

  if (scope === 'general') {
    if (ids.length) {
      throw new ServerError('INVALID_DATA', 'General coupons cannot have targets');
    }
    return [];
  }

  if (!ids.length) {
    throw new ServerError('INVALID_DATA', `Select at least one ${scope.replace('_', ' ')} target`);
  }

  let rows = [];
  if (scope === 'product') {
    rows = await db.queryAll(
      `
        SELECT p.id
        FROM products p
        INNER JOIN product_store_details psd
          ON psd.product_id = p.id AND psd.store_id = $1 AND psd.is_active = true
        WHERE p.id = ANY($2::uuid[])
      `,
      [storeId, ids],
    );
  } else if (scope === 'category') {
    rows = await db.queryAll(
      `
        SELECT id
        FROM product_categories
        WHERE store_id = $1 AND id = ANY($2::uuid[])
      `,
      [storeId, ids],
    );
  } else if (scope === 'category_type') {
    rows = await db.queryAll(
      `
        SELECT id
        FROM category_types
        WHERE store_id = $1 AND id = ANY($2::uuid[])
      `,
      [storeId, ids],
    );
  } else if (scope === 'party') {
    rows = await db.queryAll(
      `
        SELECT id
        FROM parties
        WHERE store_id = $1
          AND is_deleted = false
          AND id = ANY($2::uuid[])
      `,
      [storeId, ids],
    );
  } else if (scope === 'influencer') {
    // Influencer IDs stored in coupon_targets.target_id with target_type='influencer'
    rows = await db.queryAll(
      `
        SELECT id
        FROM influencers
        WHERE id = ANY($1::uuid[])
      `,
      [ids],
    );
  }

  if (rows.length !== ids.length) {
    throw new ServerError('INVALID_DATA', 'One or more targets are invalid for this store');
  }

  return ids.map((target_id) => ({ target_type: targetType, target_id }));
}

/**
 * Party / influencer coupons:
 * - scope=party → party must be in coupon_targets (target_type=party)
 * - scope=influencer / is_influencer → any party linked in influenced_parties
 *   for the targeted influencer id(s)
 */
async function partyCanUseCoupon(db, coupon, partyId, targets) {
  if (!isRestrictedAudienceScope(coupon)) return true;
  if (!partyId) return false;

  const list = targets || coupon.targets || [];
  if (!list.length) return false;

  if (coupon.scope === 'party' && !isInfluencerAudience(coupon)) {
    return list.some(
      (t) => t.target_type === 'party' && String(t.target_id) === String(partyId),
    );
  }

  // Influencer coupon: every customer mapped to this influencer can see/use it
  const influencerIds = [
    ...new Set(
      list
        .filter((t) => t.target_type === 'influencer' && t.target_id)
        .map((t) => String(t.target_id)),
    ),
  ];
  if (!influencerIds.length) return false;

  const linked = await db.queryOne(
    `
      SELECT id
      FROM influenced_parties
      WHERE party_id = $1
        AND influencer_id = ANY($2::uuid[])
      LIMIT 1
    `,
    [partyId, influencerIds],
  );

  return Boolean(linked);
}

async function replaceCouponTargets(db, couponId, targets) {
  await db.query('DELETE FROM coupon_targets WHERE coupon_id = $1', [couponId]);
  for (const t of targets) {
    await db.query(
      `
        INSERT INTO coupon_targets (coupon_id, target_type, target_id)
        VALUES ($1, $2, $3)
      `,
      [couponId, t.target_type, t.target_id],
    );
  }
}

async function loadCouponTargets(db, couponId) {
  return db.queryAll(
    `
      SELECT id, coupon_id, target_type, target_id, created_at
      FROM coupon_targets
      WHERE coupon_id = $1
      ORDER BY created_at ASC
    `,
    [couponId],
  );
}

async function getStoreCoupon(db, storeId, couponId, { includeDeleted = false } = {}) {
  const coupon = await db.queryOne(
    `
      SELECT *
      FROM coupons
      WHERE id = $1
        AND store_id = $2
        ${includeDeleted ? '' : 'AND is_deleted = false'}
    `,
    [couponId, storeId],
  );
  if (!coupon) throw new ServerError('NOT_FOUND', 'Coupon not found');
  coupon.targets = await loadCouponTargets(db, coupon.id);
  coupon.target_ids = coupon.targets.map((t) => t.target_id);
  return coupon;
}

function isCouponWithinDate(coupon, now = new Date()) {
  if (coupon.starts_at && new Date(coupon.starts_at) > now) return false;
  if (coupon.ends_at && new Date(coupon.ends_at) < now) return false;
  return true;
}

async function loadProductEligibilityMeta(db, storeId, productIds) {
  if (!productIds.length) return new Map();
  const rows = await db.queryAll(
    `
      SELECT
        p.id,
        psd.category_id,
        p.sub_category_id,
        pc.category_type_id AS category_type_id,
        spc.category_type_id AS sub_category_type_id
      FROM products p
      INNER JOIN product_store_details psd
        ON psd.product_id = p.id AND psd.store_id = $1 AND psd.is_active = true
      LEFT JOIN product_categories pc ON pc.id = psd.category_id
      LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
      WHERE p.id = ANY($2::uuid[])
    `,
    [storeId, productIds],
  );
  return new Map(rows.map((r) => [String(r.id), r]));
}

function itemIsEligible(item, coupon, targets, productMeta) {
  // Party/general/influencer apply to whole cart; audience checked separately.
  if (isWholeCartScope(coupon.scope)) return true;
  const meta = productMeta.get(item.product_id) || productMeta.get(String(item.product_id));
  if (!meta) return false;
  const targetIds = new Set(targets.map((t) => String(t.target_id)));

  if (coupon.scope === 'product') {
    return targetIds.has(String(item.product_id));
  }
  if (coupon.scope === 'category') {
    return (
      (meta.category_id && targetIds.has(String(meta.category_id)))
      || (meta.sub_category_id && targetIds.has(String(meta.sub_category_id)))
    );
  }
  if (coupon.scope === 'category_type') {
    return (
      (meta.category_type_id && targetIds.has(String(meta.category_type_id)))
      || (meta.sub_category_type_id && targetIds.has(String(meta.sub_category_type_id)))
    );
  }
  return false;
}

/**
 * @param {{ partyId?: string|null }} [options]
 * @returns {{ ok: boolean, reason?: string, discount_amount?: number, eligible_subtotal?: number, base_amount?: number, eligible_product_ids?: string[], discount_type?: string, discount_value?: number }}
 */
async function evaluateCouponAgainstCart(
  db,
  coupon,
  cartItems,
  cartSubtotal,
  { partyId = null } = {},
) {
  if (!coupon || coupon.is_deleted || !coupon.is_active) {
    return { ok: false, reason: 'Coupon is not active' };
  }
  if (!isCouponWithinDate(coupon)) {
    return { ok: false, reason: 'Coupon is not valid at this time' };
  }
  if (
    coupon.usage_limit_total != null
    && Number(coupon.used_count) >= Number(coupon.usage_limit_total)
  ) {
    return { ok: false, reason: 'Coupon usage limit reached' };
  }

  const targets = coupon.targets || (await loadCouponTargets(db, coupon.id));

  if (isRestrictedAudienceScope(coupon)) {
    const allowed = await partyCanUseCoupon(db, coupon, partyId, targets);
    if (!allowed) {
      return { ok: false, reason: 'This coupon is not available for your account' };
    }
  }

  const subtotal = Number(cartSubtotal) || 0;
  if (subtotal < Number(coupon.min_order_amount || 0)) {
    return { ok: false, reason: `Minimum order amount is ${coupon.min_order_amount}` };
  }

  const productIds = cartItems.map((i) => i.product_id).filter(Boolean);
  const productMeta = await loadProductEligibilityMeta(db, coupon.store_id, productIds);

  const eligibleItems = cartItems.filter((item) =>
    itemIsEligible(item, coupon, targets, productMeta),
  );
  const eligibleSubtotal = eligibleItems.reduce(
    (sum, item) => sum + (Number(item.line_total) || 0),
    0,
  );

  if (!isWholeCartScope(coupon.scope) && eligibleItems.length === 0) {
    return { ok: false, reason: 'No eligible items in cart for this coupon' };
  }
  if (eligibleSubtotal < Number(coupon.min_eligible_amount || 0)) {
    return {
      ok: false,
      reason: `Minimum eligible amount is ${coupon.min_eligible_amount}`,
    };
  }

  // Discount base: full cart for general/party/influencer; eligible lines for product scopes.
  const base = isWholeCartScope(coupon.scope) ? subtotal : eligibleSubtotal;

  const resolved = resolveDiscountRange(coupon, base);
  if (!resolved) {
    return { ok: false, reason: 'Cart amount does not match any discount range' };
  }

  const discount = computeDiscountAmount(
    resolved.type,
    resolved.range.discount,
    base,
    coupon.max_discount_amount,
  );

  return {
    ok: true,
    discount_amount: discount,
    eligible_subtotal: Number(eligibleSubtotal.toFixed(2)),
    base_amount: Number(base.toFixed(2)),
    eligible_product_ids: eligibleItems.map((i) => i.product_id),
    discount_type: resolved.type,
    discount_value: Number(resolved.range.discount),
  };
}

async function assertPartyUsageAllowed(db, coupon, partyId) {
  if (isRestrictedAudienceScope(coupon)) {
    const targets = coupon.targets || (await loadCouponTargets(db, coupon.id));
    const allowed = await partyCanUseCoupon(db, coupon, partyId, targets);
    if (!allowed) {
      throw new ServerError('INVALID_DATA', 'This coupon is not available for your account');
    }
  }

  if (!coupon.usage_limit_per_party || !partyId) return;
  const row = await db.queryOne(
    `
      SELECT COUNT(*)::int AS cnt
      FROM coupon_redemptions
      WHERE coupon_id = $1 AND party_id = $2
    `,
    [coupon.id, partyId],
  );
  if ((row?.cnt || 0) >= Number(coupon.usage_limit_per_party)) {
    throw new ServerError('INVALID_DATA', 'You have already used this coupon the maximum times');
  }
}

async function findCouponByCode(db, storeId, code) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new ServerError('INVALID_DATA', 'Coupon code is required');

  const coupon = await db.queryOne(
    `
      SELECT *
      FROM coupons
      WHERE store_id = $1
        AND is_deleted = false
        AND lower(trim(code)) = lower($2)
      LIMIT 1
    `,
    [storeId, normalized],
  );
  if (!coupon) throw new ServerError('NOT_FOUND', 'Invalid coupon code');
  coupon.targets = await loadCouponTargets(db, coupon.id);
  coupon.target_ids = coupon.targets.map((t) => t.target_id);
  return coupon;
}

module.exports = {
  SCOPES,
  DISCOUNT_TYPES,
  COUPON_CODE_ALPHABET,
  couponFieldsSchema,
  normalizeCode,
  generateCouponCode,
  buildDiscountPayload,
  parseDiscountConfig,
  resolveDiscountRange,
  targetTypeForScope,
  assertTargetsExist,
  replaceCouponTargets,
  loadCouponTargets,
  getStoreCoupon,
  isCouponWithinDate,
  isWholeCartScope,
  isRestrictedAudienceScope,
  isInfluencerAudience,
  partyCanUseCoupon,
  evaluateCouponAgainstCart,
  assertPartyUsageAllowed,
  findCouponByCode,
};
