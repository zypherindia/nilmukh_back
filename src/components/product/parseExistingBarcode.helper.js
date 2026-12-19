const { isFilled } = require('./importProductLookup.helper');

/**
 * Parse existing_barcode cell: BARCODE^QTY or BARCODE^BOXES^QTY_PER_BOX
 * @returns {{ code: string, boxes: number, qty_per_box: number, quantity: number } | null}
 */
function parseExistingBarcode(raw, fail) {
  if (!isFilled(raw)) return null;

  const parts = String(raw).trim().split('^');
  if (parts.length !== 2 && parts.length !== 3) {
    fail('existing_barcode must be BARCODE^QUANTITY or BARCODE^BOXES^QTY_PER_BOX');
    return null;
  }

  const rawCode = String(parts[0]).trim().toUpperCase();
  if (!/^[A-Z0-9]{1,6}$/.test(rawCode)) {
    fail('Invalid barcode code in existing_barcode (use 1–6 alphanumeric characters)');
    return null;
  }

  let boxes = 0;
  let qtyPerBox = 0;
  let quantity = 0;

  if (parts.length === 3) {
    boxes = Number(parts[1]);
    qtyPerBox = Number(parts[2]);
    quantity = boxes * qtyPerBox;
    if (!Number.isFinite(boxes) || boxes <= 0) {
      fail('Invalid boxes in existing_barcode');
      return null;
    }
    if (!Number.isFinite(qtyPerBox) || qtyPerBox <= 0) {
      fail('Invalid qty per box in existing_barcode');
      return null;
    }
  } else {
    quantity = Number(parts[1]);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      fail('Invalid quantity in existing_barcode');
      return null;
    }
    boxes = 1;
    qtyPerBox = quantity;
  }

  return {
    code: rawCode,
    boxes,
    qty_per_box: qtyPerBox,
    quantity,
  };
}

module.exports = { parseExistingBarcode };
