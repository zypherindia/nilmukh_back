const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');

/** Set to 1 for production. Use 6 to demo multipage product spread. */
const DEMO_LINE_REPEAT = 1;

const CELESTIA_LOGO_PATH = path.join(
  __dirname,
  '../../../assets/brand/Celestia_Logo.png',
);

function loadCelestiaLogo() {
  try {
    if (fs.existsSync(CELESTIA_LOGO_PATH)) {
      return fs.readFileSync(CELESTIA_LOGO_PATH);
    }
  } catch {
    /* fall through */
  }
  return null;
}

function money(n) {
  return Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function sumShippingCharges(charges) {
  if (!Array.isArray(charges)) return 0;
  return charges.reduce((sum, charge) => {
    const name = String(charge?.name || '').toLowerCase();
    if (!name.includes('ship')) return sum;
    return sum + (Number(charge?.amount) || 0);
  }, 0);
}

function isGstCharge(charge) {
  const name = String(charge?.name || '').toLowerCase();
  const type = String(charge?.type || '').toLowerCase();
  return type === 'gst' || name === 'gst' || name === 'tax' || name.includes('gst');
}

function otherCharges(charges = []) {
  if (!Array.isArray(charges)) return [];
  return charges
    .filter((c) => {
      const name = String(c?.name || '').toLowerCase();
      return !name.includes('ship') && !isGstCharge(c) && Number(c?.amount) !== 0;
    })
    .map((c) => ({
      name: c.name || 'Charge',
      amount: Number(c.amount) || 0,
    }));
}

function roundMoney(value) {
  return Number((Number(value) || 0).toFixed(2));
}

const GST_PERCENT = 3;

function rateLessGst(rate, hasGst, gstPercent = GST_PERCENT) {
  return Number(rate) || 0;


}

/** Amount column: line amount less GST, so Rate x Qty matches Amount. */
function amountLessGst(amount, hasGst, gstPercent = GST_PERCENT) {
  return rateLessGst(amount, hasGst, gstPercent);
}

function pushInclusiveGstRows(summaryRows, {
  exclSubtotal = 0,
  discountAmount = 0,
  couponAmt = 0,
  tax = 0,
  taxPercent = 3,
}) {
  const gst = roundMoney(tax);
  if (gst <= 0) return;
  const net = roundMoney(Math.max(
    0,
    roundMoney(exclSubtotal) - roundMoney(discountAmount) - roundMoney(couponAmt),
  ));
  summaryRows.push([`Add: GST (${taxPercent}%)`, `+${money(gst)}`]);
}

const THEME = {
  roseGold: '#B76E79',
  roseGoldDark: '#8C4F58',
  hairline: '#E3C4CC',
  blush: '#ffffff',
  ink: '#2B2226',
  inkSoft: '#7A6A6E',
};

const CONTACT_INFO = {
  phone: '+91 63564 96735',
  website: 'www.celestiajewels.com',
};

const TERMS_AND_CONDITIONS = [
  'All sales are final. No refunds or returns will be accepted once the order has been confirmed or delivered.',
  'Please inspect all items carefully at the time of delivery. Any issue must be reported immediately; claims made after acceptance will not be entertained.',
  'Refunds or exchanges are not applicable for change of mind, incorrect selection, or any other personal preference.',
];
/** Clean shipping text: drop blank / duplicate-name lines. */
function addressLines(partyName, partyAddress) {
  const raw = String(partyAddress || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const nameKey = String(partyName || '').trim().toLowerCase();
  return raw.filter((line, idx) => {
    if (!nameKey) return true;
    // skip first line if it only repeats the customer name
    if (idx === 0 && line.toLowerCase() === nameKey) return false;
    return true;
  });
}

function drawDiamondMark(doc, cx, cy, r, color) {
  const top = { x: cx, y: cy - r };
  const bottom = { x: cx, y: cy + r * 0.65 };
  const left = { x: cx - r, y: cy - r * 0.15 };
  const right = { x: cx + r, y: cy - r * 0.15 };
  const innerL = { x: cx - r * 0.42, y: cy - r * 0.15 };
  const innerR = { x: cx + r * 0.42, y: cy - r * 0.15 };

  doc.save();
  doc.lineWidth(0.9);
  doc.strokeColor(color);
  doc.polygon([left.x, left.y], [right.x, right.y], [bottom.x, bottom.y]).stroke();
  doc.moveTo(left.x, left.y).lineTo(top.x, top.y).lineTo(right.x, right.y).stroke();
  doc.moveTo(top.x, top.y).lineTo(bottom.x, bottom.y).stroke();
  doc.moveTo(innerL.x, innerL.y).lineTo(bottom.x, bottom.y).stroke();
  doc.moveTo(innerR.x, innerR.y).lineTo(bottom.x, bottom.y).stroke();
  doc.restore();
}

/**
 * WITHOUT BUNCHES + DISCOUNT invoice PDF (one row per line item).
 * Footer is always pinned to the bottom of every page.
 */
function buildCustomerInvoicePdfBuffer({
  storeName,
  partyName,
  partyAddress,
  invoiceNo,
  date,
  lines = [],
  subtotal = 0,
  discountPercent = 0,
  discountAmount = 0,
  couponCode = null,
  couponDiscount = 0,
  cashDiscount = 0,
  shipping = 0,
  additionalCharges = [],
  tax = 0,
  total = 0,
}) {
  return new Promise((resolve, reject) => {
    const M = 20;
    const FOOTER_H = 34;
    const BORDER_INSET = 10;
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: M, bottom: M, left: M, right: M },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageW = doc.page.width - M * 2;
    const contentBottom = () => doc.page.height - M - FOOTER_H;

    // Multipage demo: paste product list 6× (set DEMO_LINE_REPEAT = 1 for live)
    const renderLines = DEMO_LINE_REPEAT > 1
      ? Array.from({ length: DEMO_LINE_REPEAT }, () => lines).flat()
      : lines;

    const drawPageBorder = () => {
      const x = BORDER_INSET;
      const y0 = BORDER_INSET;
      const w = doc.page.width - BORDER_INSET * 2;
      const h = doc.page.height - BORDER_INSET * 2;
      doc.save();
      doc.lineWidth(1.2).strokeColor(THEME.roseGold);
      doc.rect(x, y0, w, h).stroke();
      doc.lineWidth(0.5).strokeColor(THEME.hairline);
      doc.rect(x + 2.5, y0 + 2.5, w - 5, h - 5).stroke();
      doc.restore();
    };

    const drawPageFooter = () => {
      drawPageBorder();
      const fy = doc.page.height - M - FOOTER_H + 4;
      doc.moveTo(M, fy).lineTo(M + pageW, fy).lineWidth(0.5).strokeColor(THEME.hairline).stroke();
      doc.font('Times-Italic').fontSize(8).fillColor(THEME.roseGoldDark)
        .text('Thank you for shopping with us.', M, fy + 6, { width: pageW, align: 'center' });
      doc.font('Helvetica').fontSize(6.5).fillColor(THEME.inkSoft)
        .text('Computer-generated invoice — no signature required.', M, fy + 18, {
          width: pageW,
          align: 'center',
        });
    };

    let y = M;
    const logoBuf = loadCelestiaLogo();
    const logoH = 36;
    const logoW = 120;

    if (logoBuf) {
      try {
        doc.image(logoBuf, M, y, {
          fit: [logoW, logoH],
          align: 'left',
          valign: 'center',
        });
      } catch {
        drawDiamondMark(doc, M + 9, y + 10, 9, THEME.roseGoldDark);
        doc.font('Times-Bold').fontSize(18).fillColor(THEME.roseGoldDark)
          .text(String(storeName || 'Invoice').toUpperCase(), M + 24, y + 1, { characterSpacing: 0.8 });
        doc.font('Times-Italic').fontSize(8).fillColor(THEME.inkSoft)
          .text('Fine Jewellery', M + 24, y + 20);
      }
    } else {
      drawDiamondMark(doc, M + 9, y + 10, 9, THEME.roseGoldDark);
      doc.font('Times-Bold').fontSize(18).fillColor(THEME.roseGoldDark)
        .text(String(storeName || 'Invoice').toUpperCase(), M + 24, y + 1, { characterSpacing: 0.8 });
      doc.font('Times-Italic').fontSize(8).fillColor(THEME.inkSoft)
        .text('Fine Jewellery', M + 24, y + 20);
    }

    doc.font('Helvetica-Bold').fontSize(13).fillColor(THEME.ink)
      .text('INVOICE', 0, y + 2, { width: pageW + M, align: 'right' });
    doc.font('Helvetica').fontSize(8).fillColor(THEME.inkSoft)
      .text(`No. ${invoiceNo || '—'}`, 0, y + 18, { width: pageW + M, align: 'right' });
    doc.font('Helvetica').fontSize(7.5).fillColor(THEME.inkSoft)
      .text(formatDateTime(date), 0, y + 29, { width: pageW + M, align: 'right' });

    y += Math.max(44, logoH + 8);
    doc.moveTo(M, y).lineTo(M + pageW, y).lineWidth(1.2).strokeColor(THEME.roseGold).stroke();
    y += 10;

    // -----------------------------------------------------------------
    // BILL TO — soft card, left accent, clean address (no duplicate name)
    // -----------------------------------------------------------------
    const addrLines = addressLines(partyName, partyAddress);
    const billPadX = 10;
    const billPadY = 8;
    const billInnerW = pageW - billPadX * 2 - 4;

    doc.font('Helvetica-Bold').fontSize(7).fillColor(THEME.roseGoldDark);
    const labelH = 9;
    doc.font('Helvetica-Bold').fontSize(11).fillColor(THEME.ink);
    const nameH = 13;
    doc.font('Helvetica').fontSize(8.5);
    let addrH = 0;
    addrLines.forEach((line) => {
      addrH += doc.heightOfString(line, { width: billInnerW }) + 1;
    });
    if (addrH > 0) addrH -= 1;

    const billH = billPadY + labelH + 3 + nameH + (addrH ? 3 + addrH : 0) + billPadY;

    doc.save();
    doc.roundedRect(M, y, pageW, billH, 3).fill(THEME.blush);
    doc.rect(M, y, 3, billH).fill(THEME.roseGold);
    doc.restore();

    let by = y + billPadY;
    doc.font('Helvetica-Bold').fontSize(7).fillColor(THEME.roseGoldDark)
      .text('BILL TO', M + billPadX, by, { characterSpacing: 1.2 });
    by += labelH + 3;

    doc.font('Helvetica-Bold').fontSize(11).fillColor(THEME.ink)
      .text(partyName || '—', M + billPadX, by, { width: billInnerW });
    by += nameH;

    if (addrLines.length) {
      by += 3;
      doc.font('Helvetica').fontSize(8.5).fillColor(THEME.inkSoft);
      addrLines.forEach((line) => {
        doc.text(line, M + billPadX, by, { width: billInnerW });
        by += doc.heightOfString(line, { width: billInnerW }) + 1;
      });
    }

    y += billH + 6;

    const cols = [
      { key: 'sr', label: 'SR.', w: 22, align: 'left' },
      { key: 'name', label: 'Product', w: pageW - 22 - 46 - 62 - 46 - 72 },
      { key: 'qty', label: 'Qty', w: 46, align: 'right' },
      { key: 'rate', label: 'Rate', w: 62, align: 'right' },
      { key: 'disc', label: 'Disc%', w: 46, align: 'right' },
      { key: 'amt', label: 'Amount', w: 72, align: 'right' },
    ];

    const drawTableHeader = (yy) => {
      const thH = 20;
      doc.save();
      doc.roundedRect(M, yy, pageW, thH, 2).fill(THEME.blush);
      doc.restore();

      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(THEME.roseGoldDark);
      let x = M;
      cols.forEach((c) => {
        doc.text(c.label.toUpperCase(), x + 4, yy + 6, {
          width: c.w - 8,
          align: c.align,
          characterSpacing: 0.4,
        });
        x += c.w;
      });
      doc.moveTo(M, yy + thH).lineTo(M + pageW, yy + thH)
        .lineWidth(1).strokeColor(THEME.roseGold).stroke();
      return yy + thH + 4;
    };

    const notesGap = 24;
    const notesLeftW = Math.round(pageW * 0.62) - notesGap / 2;
    const notesRightW = pageW - notesLeftW - notesGap;
    const notesRightX = M + notesLeftW + notesGap;

    const measureNotesHeight = () => {
      doc.font('Helvetica').fontSize(7.5);
      let leftH = 11;
      TERMS_AND_CONDITIONS.forEach((t) => {
        leftH += doc.heightOfString(t, { width: notesLeftW - 12 }) + 2;
      });
      return 10 + Math.max(leftH, 11 + 30);
    };

    /** Terms + contact pinned exactly above the page footer. */
    const drawNotesSection = (yy) => {
      doc.moveTo(M, yy).lineTo(M + pageW, yy).lineWidth(0.5).strokeColor(THEME.hairline).stroke();
      yy += 10;
      const startY = yy;

      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(THEME.roseGoldDark)
        .text('TERMS & CONDITIONS', M, yy, { characterSpacing: 0.6 });
      let ly = yy + 11;
      doc.font('Helvetica').fontSize(7.5).fillColor(THEME.inkSoft);
      TERMS_AND_CONDITIONS.forEach((t, i) => {
        const w = notesLeftW - 12;
        doc.text(`${i + 1}.`, M, ly, { width: 10 });
        doc.text(t, M + 12, ly, { width: w });
        ly += doc.heightOfString(t, { width: w }) + 2;
      });

      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(THEME.roseGoldDark)
        .text('CONTACT / SUPPORT', notesRightX, startY, { characterSpacing: 0.6 });
      let ry = startY + 11;
      doc.font('Helvetica').fontSize(7.5).fillColor(THEME.inkSoft);
      doc.text(`Phone   ${CONTACT_INFO.phone}`, notesRightX, ry, { width: notesRightW }); ry += 10;
      doc.text(`Web      ${CONTACT_INFO.website}`, notesRightX, ry, { width: notesRightW });

      return Math.max(ly, ry);
    };

    const newPage = ({ tableHeader = false } = {}) => {
      drawPageFooter();
      doc.addPage();
      y = M;
      if (tableHeader) y = drawTableHeader(y);
    };

    const ensureSpace = (needed, { tableHeader = false } = {}) => {
      if (y + needed <= contentBottom()) return;
      newPage({ tableHeader });
    };

    const hasGst = Number(tax) > 0;
    const exclSubtotal = roundMoney(
      renderLines.reduce((sum, l) => sum + amountLessGst(l.amount, hasGst), 0),
    );

    y = drawTableHeader(y);
    const rowH = 16;

    renderLines.forEach((line, i) => {
      ensureSpace(rowH + 4, { tableHeader: true });

      const row = [
        String(i + 1),
        String(line.name || '—'),
        String(line.qty ?? 0),
        money(rateLessGst(line.rate, hasGst)),
        money(line.discount),
        money(amountLessGst(line.amount, hasGst)),
      ];
      let x = M;
      doc.font('Helvetica').fontSize(8.5);
      row.forEach((val, idx) => {
        const c = cols[idx];
        doc.fillColor(idx === 1 ? THEME.ink : THEME.inkSoft)
          .text(val, x, y, { width: c.w - 4, align: c.align, ellipsis: true, lineBreak: false });
        x += c.w;
      });
      doc.moveTo(M, y + rowH - 4).lineTo(M + pageW, y + rowH - 4)
        .lineWidth(0.4).strokeColor(THEME.hairline).stroke();

      y += rowH;
    });

    y += 10;

    const extras = otherCharges(additionalCharges);
    const couponAmt = Number(couponDiscount) || 0;
    const cashAmt = Number(cashDiscount) || 0;
    const showCash = cashAmt > 0 && couponAmt <= 0;

    const summaryRows = hasGst
      ? [['Product Price (excl. GST)', money(exclSubtotal)]]
      : [['Product Price', money(subtotal)]];
    if (Number(discountAmount) > 0) {
      summaryRows.push([`Discount (${money(discountPercent)}%)`, `-${money(discountAmount)}`]);
    }
    if (couponAmt > 0) {
      summaryRows.push([
        couponCode ? `Coupon (${couponCode})` : 'Coupon discount',
        `-${money(couponAmt)}`,
      ]);
    } else if (showCash) {
      summaryRows.push(['Cash discount', `-${money(cashAmt)}`]);
    }
    pushInclusiveGstRows(summaryRows, {
      exclSubtotal,
      discountAmount,
      couponAmt: couponAmt > 0 ? couponAmt : (showCash ? cashAmt : 0),
      tax,
    });
    if (Number(shipping) > 0) {
      summaryRows.push(['Shipping', money(shipping)]);
    } else if (Number(shipping) === 0 && (couponAmt > 0 || Number(subtotal) > 0)) {
      summaryRows.push(['Shipping', 'FREE']);
    }
    extras.forEach((c) => summaryRows.push([c.name, money(c.amount)]));

    const summaryH = summaryRows.length * 14 + 28;
    ensureSpace(summaryH + 12);

    const summaryW = 220;
    const summaryX = M + pageW - summaryW;

    summaryRows.forEach(([label, value]) => {
      doc.font('Helvetica').fontSize(8.5).fillColor(THEME.inkSoft)
        .text(label, summaryX, y, { width: summaryW - 90, align: 'left' });
      doc.fillColor(THEME.ink)
        .text(value, summaryX + summaryW - 90, y, { width: 90, align: 'right' });
      y += 14;
    });

    y += 4;
    doc.moveTo(summaryX, y).lineTo(summaryX + summaryW, y)
      .lineWidth(1.2).strokeColor(THEME.roseGold).stroke();
    y += 8;

    doc.font('Times-Bold').fontSize(11).fillColor(THEME.roseGoldDark)
      .text('GRAND TOTAL', summaryX, y, { width: summaryW - 110, align: 'left' });
    doc.fontSize(12)
      .text(`Rs. ${money(total)}`, summaryX + summaryW - 110, y - 1, { width: 110, align: 'right' });
    y += 20;

    // Terms + contact sit exactly above footer on the last page
    const notesH = measureNotesHeight();
    const notesGapAboveFooter = 8;
    const footerTop = doc.page.height - M - FOOTER_H;
    let notesTop = footerTop - notesH - notesGapAboveFooter;

    if (y > notesTop) {
      drawPageFooter();
      doc.addPage();
      notesTop = doc.page.height - M - FOOTER_H - notesH - notesGapAboveFooter;
    }

    drawNotesSection(notesTop);
    drawPageFooter();
    doc.end();
  });
}

function mapTxnLines(products = []) {
  return products.map((p) => {
    const qty = Number(p.total_quantity ?? p.quantity ?? 0) || 0;
    const rate = Number(p.rate ?? 0) || 0;
    const discount = Number(p.discount ?? 0) || 0;
    const amount = p.total != null
      ? Number(p.total) || 0
      : Number((rate - (rate * discount) / 100) * qty) || 0;
    return {
      name: p.name || p.product_name || '—',
      qty,
      rate,
      discount,
      amount,
    };
  });
}

function mapOrderLines(items = []) {
  return items.map((item) => {
    const qty = Number(item.total_quantity ?? item.quantity ?? 0) || 0;
    const rate = Number(item.rate ?? 0) || 0;
    const discount = Number(item.discount ?? 0) || 0;
    const amount = item.total != null
      ? Number(item.total) || 0
      : Number((rate - (rate * discount) / 100) * qty) || 0;
    return {
      name: item.product_name || item.name || '—',
      qty,
      rate,
      discount,
      amount,
    };
  });
}

module.exports = {
  buildCustomerInvoicePdfBuffer,
  mapTxnLines,
  mapOrderLines,
  sumShippingCharges,
  otherCharges,
  pushInclusiveGstRows,
};