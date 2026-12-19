const { getCartSummary } = require('@/components/ecommerce/cart/cart.helper');
const {
  loadCouponTargets,
  evaluateCouponAgainstCart,
  isCouponWithinDate,
  assertPartyUsageAllowed,
} = require('@/components/coupon/coupon.helper');

exports.controller = async (req, res, next, db) => {
  const { party_id, store_id } = req.customer;

  // Sync clears expired / inactive applied coupons so UI does not keep showing them.
  const summary = await getCartSummary(db, party_id, store_id);
  const items = summary.items || [];

  const coupons = await db.queryAll(
    `
      SELECT *
      FROM coupons
      WHERE store_id = $1
        AND is_deleted = false
        AND is_active = true
        AND (starts_at IS NULL OR starts_at <= NOW())
        AND (ends_at IS NULL OR ends_at >= NOW())
      ORDER BY priority DESC, created_at DESC
    `,
    [store_id],
  );

  const available = [];
  for (const coupon of coupons) {
    if (!isCouponWithinDate(coupon)) continue;
    coupon.targets = await loadCouponTargets(db, coupon.id);
    coupon.target_ids = coupon.targets.map((t) => t.target_id);

    try {
      await assertPartyUsageAllowed(db, coupon, party_id);
    } catch {
      continue;
    }

    const result = await evaluateCouponAgainstCart(
      db,
      coupon,
      items,
      summary.subtotal,
      { partyId: party_id },
    );
    if (!result.ok) continue;

    available.push({
      id: coupon.id,
      code: coupon.code,
      title: coupon.title,
      description: coupon.description,
      scope: coupon.scope,
      priority: coupon.priority,
      discount_type: result.discount_type || coupon.discount_type,
      discount_value: result.discount_value ?? coupon.discount_value,
      discount: coupon.discount || null,
      max_discount_amount: coupon.max_discount_amount,
      min_order_amount: coupon.min_order_amount,
      starts_at: coupon.starts_at || null,
      ends_at: coupon.ends_at || null,
      is_auto_apply: coupon.is_auto_apply,
      is_influencer: Boolean(coupon.is_influencer) || coupon.scope === 'influencer',
      discount_amount: result.discount_amount,
      eligible_subtotal: result.eligible_subtotal,
    });
  }

  available.sort(
    (a, b) =>
      (b.priority || 0) - (a.priority || 0)
      || (b.discount_amount || 0) - (a.discount_amount || 0),
  );

  const bestAuto = available.find((c) => c.is_auto_apply) || null;
  const appliedStillValid = summary.coupon_id
    ? available.some((c) => c.id === summary.coupon_id)
    : false;

  res.status(200).json({
    cart_subtotal: summary.subtotal,
    applied_coupon_id: appliedStillValid ? summary.coupon_id : null,
    available,
    best_auto: bestAuto,
  });
};
