const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');
const { otherCharges } = require('@/components/ecommerce/order/customerInvoicePdf');

const GST_PERCENT = 3;

function roundMoney(value) {
  return Number((Number(value) || 0).toFixed(2));
}

/** 100 - 3% GST = 97 (only when GST applies to the receipt). */
function rateLessGst(rate, hasGst, gstPercent = GST_PERCENT) {
  return Number(rate) || 0;


}

function amountLessGst(amount, hasGst, gstPercent = GST_PERCENT) {
  return rateLessGst(amount, hasGst, gstPercent);
}

/** Adds "Add: GST" + "Product Price (incl. GST)" rows after discount rows. */
function pushInclusiveGstRows(summaryRows, {
  exclSubtotal = 0,
  discountAmount = 0,
  couponAmt = 0,
  tax = 0,
  taxPercent = GST_PERCENT,
}) {
  const gst = roundMoney(tax);
  if (gst <= 0) return;
  const net = roundMoney(Math.max(
    0,
    roundMoney(exclSubtotal) - roundMoney(discountAmount) - roundMoney(couponAmt),
  ));
  summaryRows.push([`Add: GST (${taxPercent}%)`, `+${money(gst)}`]);
}

const CELESTIA_LOGO_PATH = path.join(
  __dirname,
  '../../../assets/Logo/Logo.png',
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

function addressLines(partyName, partyAddress) {
  const raw = String(partyAddress || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const nameKey = String(partyName || '').trim().toLowerCase();
  return raw.filter((line, idx) => {
    if (!nameKey) return true;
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

function buildPaymentReceiptPdfBuffer({
  storeName,
  partyName,
  partyAddress,
  partyPhone,
  receiptNo,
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
  currency = 'INR',
  paymentStatus = 'success',
  paymentMethod = 'Online',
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
        .text('Thank you for your payment.', M, fy + 6, { width: pageW, align: 'center' });
      doc.font('Helvetica').fontSize(6.5).fillColor(THEME.inkSoft)
        .text('Computer-generated payment receipt — no signature required.', M, fy + 18, {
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
          .text(String(storeName || 'Receipt').toUpperCase(), M + 24, y + 1, { characterSpacing: 0.8 });
        doc.font('Times-Italic').fontSize(8).fillColor(THEME.inkSoft)
          .text('Fine Jewellery', M + 24, y + 20);
      }
    } else {
      drawDiamondMark(doc, M + 9, y + 10, 9, THEME.roseGoldDark);
      doc.font('Times-Bold').fontSize(18).fillColor(THEME.roseGoldDark)
        .text(String(storeName || 'Receipt').toUpperCase(), M + 24, y + 1, { characterSpacing: 0.8 });
      doc.font('Times-Italic').fontSize(8).fillColor(THEME.inkSoft)
        .text('Fine Jewellery', M + 24, y + 20);
    }

    doc.font('Helvetica-Bold').fontSize(13).fillColor(THEME.ink)
      .text('PAYMENT RECEIPT', 0, y + 2, { width: pageW + M, align: 'right' });
    doc.font('Helvetica').fontSize(8).fillColor(THEME.inkSoft)
      .text(`No. ${receiptNo || '—'}`, 0, y + 18, { width: pageW + M, align: 'right' });
    doc.font('Helvetica').fontSize(7.5).fillColor(THEME.inkSoft)
      .text(formatDateTime(date), 0, y + 29, { width: pageW + M, align: 'right' });

    y += Math.max(44, logoH + 8);
    doc.moveTo(M, y).lineTo(M + pageW, y).lineWidth(1.2).strokeColor(THEME.roseGold).stroke();
    y += 10;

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

    const phoneH = partyPhone ? 12 : 0;
    const billH = billPadY + labelH + 3 + nameH + (addrH ? 3 + addrH : 0) + phoneH + billPadY;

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

    if (partyPhone) {
      by += 3;
      doc.font('Helvetica').fontSize(8.5).fillColor(THEME.inkSoft)
        .text(`Phone: ${partyPhone}`, M + billPadX, by, { width: billInnerW });
    }

    y += billH + 6;

    const statusLabel = String(paymentStatus || 'success').toUpperCase();
    const methodLabel = paymentMethod || 'Online';
    const amountLabel = `${currency} ${money(total)}`;
    const payH = 22;
    const payPadX = 10;
    const colW = (pageW - payPadX * 2) / 3;

    doc.save();
    doc.roundedRect(M, y, pageW, payH, 3).fill(THEME.blush);
    doc.rect(M, y, 3, payH).fill(THEME.roseGold);
    doc.restore();

    const payY = y + 6.5;
    const col1X = M + payPadX;
    const col2X = col1X + colW;
    const col3X = col2X + colW;

    doc.font('Helvetica').fontSize(6.5).fillColor(THEME.inkSoft)
      .text('STATUS', col1X, payY + 1.5, { width: 38, lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(6.5);
    const badgePadX = 5;
    const badgeW = Math.ceil(doc.widthOfString(statusLabel) + badgePadX * 2);
    const badgeH = 11;
    const badgeX = col1X + 40;
    const badgeY = y + 5.5;
    doc.save();
    doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 2).fill(THEME.roseGold);
    doc.restore();
    doc.font('Helvetica-Bold').fontSize(6.5).fillColor('#ffffff')
      .text(statusLabel, badgeX, badgeY + 2.4, { width: badgeW, align: 'center', lineBreak: false });

    doc.font('Helvetica').fontSize(6.5).fillColor(THEME.inkSoft)
      .text('METHOD', col2X, payY + 1.5, { width: 42, lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(8).fillColor(THEME.ink)
      .text(methodLabel, col2X + 44, payY, { width: colW - 48, ellipsis: true, lineBreak: false });

    doc.font('Helvetica').fontSize(6.5).fillColor(THEME.inkSoft)
      .text('AMOUNT', col3X, payY + 1.5, { width: 44, lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(8).fillColor(THEME.ink)
      .text(amountLabel, col3X + 46, payY, { width: colW - 50, ellipsis: true, lineBreak: false });

    y += payH + 8;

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

    const newPage = ({ tableHeader = false } = {}) => {
      drawPageFooter();
      doc.addPage();
      y = M;
      if (tableHeader) y = drawTableHeader(y);
    };

    const ensureSpace = (needed, opts = {}) => {
      if (y + needed <= contentBottom()) return;
      newPage(opts);
    };

    // Table shows prices WITHOUT GST (e.g. 100 - 3% = 97); summary adds GST back.
    const hasGst = Number(tax) > 0;
    const exclSubtotal = roundMoney(
      lines.reduce((sum, l) => sum + amountLessGst(l.amount, hasGst), 0),
    );

    y = drawTableHeader(y);
    const rowH = 16;

    lines.forEach((line, i) => {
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
    ensureSpace(summaryH + 60);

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
      .text('AMOUNT PAID', summaryX, y, { width: summaryW - 110, align: 'left' });
    doc.fontSize(12)
      .text(`${currency} ${money(total)}`, summaryX + summaryW - 110, y - 1, { width: 110, align: 'right' });
    y += 24;

    const notesGap = 24;
    const notesLeftW = Math.round(pageW * 0.62) - notesGap / 2;
    const notesRightW = pageW - notesLeftW - notesGap;
    const notesRightX = M + notesLeftW + notesGap;
    const notesH = 52;
    const footerTop = doc.page.height - M - FOOTER_H;
    let notesTop = footerTop - notesH - 8;

    if (y > notesTop) {
      drawPageFooter();
      doc.addPage();
      notesTop = doc.page.height - M - FOOTER_H - notesH - 8;
    }

    doc.moveTo(M, notesTop).lineTo(M + pageW, notesTop).lineWidth(0.5).strokeColor(THEME.hairline).stroke();
    notesTop += 10;

    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(THEME.roseGoldDark)
      .text('NOTE', M, notesTop, { characterSpacing: 0.6 });
    doc.font('Helvetica').fontSize(7.5).fillColor(THEME.inkSoft)
      .text(
        'This receipt confirms your online payment. Your order is being processed. A tax invoice will be available after delivery.',
        M,
        notesTop + 11,
        { width: notesLeftW - 12 },
      );

    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(THEME.roseGoldDark)
      .text('CONTACT / SUPPORT', notesRightX, notesTop, { characterSpacing: 0.6 });
    let ry = notesTop + 11;
    doc.font('Helvetica').fontSize(7.5).fillColor(THEME.inkSoft);
    doc.text(`Phone   ${CONTACT_INFO.phone}`, notesRightX, ry, { width: notesRightW }); ry += 10;
    doc.text(`Web      ${CONTACT_INFO.website}`, notesRightX, ry, { width: notesRightW });

    drawPageFooter();
    doc.end();
  });
}

module.exports = {
  buildPaymentReceiptPdfBuffer,
};