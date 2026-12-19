/** Bill line Sr: same rate → same serial; each product on its own row. */

function rateKey(rate) {
  return (Number(rate) || 0).toFixed(2);
}

function lineTotalQty(line) {
  const stored = Number(line.total_quantity);
  if (stored > 0) return stored;
  return (Number(line.box) || 1) * (Number(line.box_quantity) || 1);
}

function assignLineSerials(items) {
  const rateOrder = new Map();
  let next = 0;
  return items.map((item) => {
    const key = rateKey(item.rate);
    if (!rateOrder.has(key)) rateOrder.set(key, ++next);
    return { ...item, line_serial: rateOrder.get(key) };
  });
}

function itemToDisplayGroup(item, index) {
  const totalQty = lineTotalQty(item);
  const box = Number(item.box) || 1;
  const boxQty = Number(item.box_quantity) || 1;
  const name = item.name || item.product_name || item.code || '';

  return {
    key: item.product_id || item.id ? `row-${index}-${item.product_id || item.id}` : `draft-${index}`,
    line_serial: item.line_serial,
    indices: [index],
    names: name ? [name] : [],
    namesLabel: name,
    box,
    box_quantity: boxQty,
    total_quantity: totalQty,
    rate: Number(item.rate) || 0,
    discount: Number(item.discount) || 0,
    amount: Number(item.total ?? item.amount ?? 0),
    items: [item],
  };
}

function buildBillDisplayGroups(items) {
  const withSerial = assignLineSerials(items);
  return decorateBillDisplayGroups(
    withSerial.map((item, index) => itemToDisplayGroup(item, index)),
  );
}

function decorateBillDisplayGroups(groups) {
  const countBySerial = {};
  groups.forEach((g) => {
    countBySerial[g.line_serial] = (countBySerial[g.line_serial] || 0) + 1;
  });
  let prevSerial = null;
  return groups.map((g) => {
    const showSerial = g.line_serial !== prevSerial;
    prevSerial = g.line_serial;
    return {
      ...g,
      showSerial,
      serialRowSpan: showSerial ? countBySerial[g.line_serial] : 0,
    };
  });
}

module.exports = {
  rateKey,
  lineTotalQty,
  assignLineSerials,
  buildBillDisplayGroups,
  decorateBillDisplayGroups,
};
