const ServerError = require('@/utils/serverError');
const Database = require('@/service/database');
const OrderService = require('@/components/order/order.service');

const LINK_ORDER_REMARK = 'Order from temp link';

function calculateLinkOrderItems(rows) {
  return rows.map((row) => {
    const box = Number(row.requirement) || 0;
    const rate = Number(row.rate) || 0;

    return {
      product_id: row.product_id,
      barcode_id: null,
      box,
      box_quantity: 0,
      total_quantity: box,
      rate,
      discount: 0,
      total: 0,
      remark: '',
    };
  });
}

async function insertOrderItems(db, orderId, items) {
  const pm = Database.parameter();
  const values = items.map((item) => `(
    ${pm.i(orderId)},
    ${pm.i(item.product_id)},
    ${pm.i(item.barcode_id)},
    ${pm.i(item.box)}::numeric,
    ${pm.i(item.box_quantity)}::numeric,
    ${pm.i(item.total_quantity)}::numeric,
    ${pm.i(item.rate)}::numeric,
    ${pm.i(item.discount)}::numeric,
    ${pm.i(item.total)}::numeric,
    ${pm.i(item.remark)}
  )`);

  await db.queryAll(`
    INSERT INTO order_items (
      order_id, product_id, barcode_id, box, box_quantity,
      total_quantity, rate, discount, total, remark
    ) VALUES ${values.join(',')}
  `, pm.values);
}

async function createOrderFromTempLink(db, tempLink) {
  const existing = await db.queryOne(
    'SELECT id, order_number FROM orders WHERE party_temp_link_id = $1',
    [tempLink.id],
  );
  if (existing) return existing;

  const rows = await db.queryAll(
    `
      SELECT
        ptli.product_id,
        ptli.rate,
        ptli.requirement
      FROM party_temp_link_items ptli
      WHERE ptli.party_temp_link_id = $1
        AND COALESCE(NULLIF(TRIM(ptli.requirement), '')::numeric, 0) > 0
    `,
    [tempLink.id],
  );

  if (!rows.length) {
    throw new ServerError('INVALID_DATA', 'Add at least one product with boxes');
  }

  const orderItems = calculateLinkOrderItems(rows);
  const subtotal = orderItems.reduce((sum, item) => sum + item.total, 0);

  const order_number = await OrderService.getNextRootOrderNumber(db, tempLink.store_id);

  const order = await db.namedQueryOne(`
    INSERT INTO orders (
      order_number, store_id, party_id, party_temp_link_id,
      payment_method, date, subtotal, discount, total_amount,
      remark, status, type, "from", sale_bill
    ) VALUES (
      $order_number, $store_id, $party_id, $party_temp_link_id,
      'cash', NOW(), $subtotal, 0, $total_amount,
      $remark, 'processing', 'sale', 'link', false
    )
    RETURNING *
  `, {
    order_number,
    store_id: tempLink.store_id,
    party_id: tempLink.party_id,
    party_temp_link_id: tempLink.id,
    subtotal,
    total_amount: subtotal,
    remark: LINK_ORDER_REMARK,
  });

  await insertOrderItems(db, order.id, orderItems);

  // Convert lead → customer only when order is created from temp link
  await db.query(`
    UPDATE parties
    SET type = 'customer', updated_at = NOW()
    WHERE id = $1 AND type = 'lead' AND is_deleted = false
  `, [tempLink.party_id]);

  await db.query(`
    UPDATE party_temp_link
    SET is_consumed = true, consumed_at = NOW(), status = 'completed'
    WHERE id = $1
  `, [tempLink.id]);

  return order;
}

module.exports = { createOrderFromTempLink };
