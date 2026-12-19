const PDFDocument = require('pdfkit');
const {
  sumShippingCharges,
  otherCharges,
  pushInclusiveGstRows,
} = require('@/components/ecommerce/order/customerInvoicePdf');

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
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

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

/** Eyoliz brand — champagne / gold / charcoal (distinct from Celestia rose). */
const THEME = {
  gold: '#B8956E',
  goldLight: '#D4B08C',
  ivory: '#FAF8F5',
  beige: '#E8DFD2',
  charcoal: '#1A1A1A',
  black: '#111111',
  muted: '#8A8A8A',
  line: '#E8DFD2',
};

const CONTACT_INFO = {
  phone: '+91 00000 00000',
  email: 'hello@eyoliz.com',
  website: 'www.eyoliz.com',
};

const TERMS_AND_CONDITIONS = [
  'All sales are final once the order is confirmed or delivered, unless otherwise required by law.',
  'Please inspect items at delivery. Report damage or shortage immediately; later claims may not be accepted.',
  'This invoice is required for any after-sales support related to this order.',
];

/**
 * Eyoliz invoice PDF — modern charcoal/gold layout (different from Celestia).
 * WITHOUT BUNCHES + DISCOUNT columns.
 */
function buildEyolizInvoicePdfBuffer({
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
    const M = 22;
    const FOOTER_H = 32;
    const BORDER = 8;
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
      doc.save();
      doc.lineWidth(1.4).strokeColor(THEME.gold);
      doc.rect(BORDER, BORDER, doc.page.width - BORDER * 2, doc.page.height - BORDER * 2).stroke();
      doc.restore();
    };

    const drawPageFooter = () => {
      drawPageBorder();
      const fy = doc.page.height - M - FOOTER_H + 2;
      doc.moveTo(M, fy).lineTo(M + pageW, fy).lineWidth(0.6).strokeColor(THEME.goldLight).stroke();
      doc.font('Helvetica').fontSize(7.5).fillColor(THEME.muted)
        .text('Thank you for shopping with Eyoliz.', M, fy + 6, { width: pageW, align: 'center' });
      doc.fontSize(6.5)
        .text('Computer-generated invoice — no signature required.', M, fy + 17, {
          width: pageW,
          align: 'center',
        });
    };

    // Header — charcoal bar + gold accent (no diamond mark)
    let y = M;
    doc.save();
    doc.rect(M, y, pageW, 42).fill(THEME.charcoal);
    doc.rect(M, y + 42, pageW, 3).fill(THEME.gold);
    doc.restore();

    doc.font('Helvetica-Bold').fontSize(14).fillColor('#FFFFFF')
      .text(String(storeName || 'EYOLIZ').toUpperCase(), M + 12, y + 10, {
        width: pageW * 0.55,
        characterSpacing: 1.2,
      });
    doc.font('Helvetica').fontSize(7.5).fillColor(THEME.goldLight)
      .text('CONTEMPORARY JEWELLERY', M + 12, y + 28);

    doc.font('Helvetica-Bold').fontSize(11).fillColor('#FFFFFF')
      .text('INVOICE', M, y + 8, { width: pageW - 12, align: 'right' });
    doc.font('Helvetica').fontSize(7.5).fillColor(THEME.goldLight)
      .text(`No. ${invoiceNo || '—'}`, M, y + 22, { width: pageW - 12, align: 'right' });
    doc.fontSize(7).fillColor('#CCCCCC')
      .text(formatDateTime(date), M, y + 32, { width: pageW - 12, align: 'right' });

    y += 56;

    // Bill to — left gold rule, ivory panel
    const addr = addressLines(partyName, partyAddress);
    const billInnerW = pageW - 28;
    doc.font('Helvetica').fontSize(8);
    let addrH = 0;
    addr.forEach((line) => {
      addrH += doc.heightOfString(line, { width: billInnerW }) + 1;
    });
    const billH = 10 + 12 + 14 + (addrH ? 4 + addrH : 0) + 10;

    doc.save();
    doc.rect(M, y, pageW, billH).fill(THEME.ivory);
    doc.rect(M, y, 3, billH).fill(THEME.gold);
    doc.restore();

    let by = y + 10;
    doc.font('Helvetica-Bold').fontSize(7).fillColor(THEME.gold)
      .text('BILL TO', M + 12, by, { characterSpacing: 1.4 });
    by += 12;
    doc.font('Helvetica-Bold').fontSize(11).fillColor(THEME.black)
      .text(partyName || '—', M + 12, by, { width: billInnerW });
    by += 14;
    if (addr.length) {
      by += 2;
      doc.font('Helvetica').fontSize(8).fillColor(THEME.muted);
      addr.forEach((line) => {
        doc.text(line, M + 12, by, { width: billInnerW });
        by += doc.heightOfString(line, { width: billInnerW }) + 1;
      });
    }
    y += billH + 8;

    const cols = [
      { key: 'sr', label: '#', w: 24, align: 'left' },
      { key: 'name', label: 'Product', w: pageW - 24 - 44 - 60 - 44 - 70 },
      { key: 'qty', label: 'Qty', w: 44, align: 'right' },
      { key: 'rate', label: 'Rate', w: 60, align: 'right' },
      { key: 'disc', label: 'Disc%', w: 44, align: 'right' },
      { key: 'amt', label: 'Amount', w: 70, align: 'right' },
    ];

    const drawTableHeader = (yy) => {
      const thH = 18;
      doc.save();
      doc.rect(M, yy, pageW, thH).fill(THEME.charcoal);
      doc.restore();
      doc.font('Helvetica-Bold').fontSize(7).fillColor(THEME.goldLight);
      let x = M;
      cols.forEach((c) => {
        doc.text(c.label.toUpperCase(), x + 4, yy + 5, {
          width: c.w - 8,
          align: c.align,
          characterSpacing: 0.5,
        });
        x += c.w;
      });
      return yy + thH + 4;
    };

    const notesGap = 20;
    const notesLeftW = Math.round(pageW * 0.62) - notesGap / 2;
    const notesRightW = pageW - notesLeftW - notesGap;
    const notesRightX = M + notesLeftW + notesGap;

    const measureNotesHeight = () => {
      doc.font('Helvetica').fontSize(7);
      let leftH = 11;
      TERMS_AND_CONDITIONS.forEach((t) => {
        leftH += doc.heightOfString(t, { width: notesLeftW - 12 }) + 2;
      });
      return 10 + Math.max(leftH, 11 + 30);
    };

    const drawNotesSection = (yy) => {
      doc.moveTo(M, yy).lineTo(M + pageW, yy).lineWidth(0.6).strokeColor(THEME.goldLight).stroke();
      yy += 8;
      const startY = yy;
      doc.font('Helvetica-Bold').fontSize(7).fillColor(THEME.gold)
        .text('TERMS & CONDITIONS', M, yy, { characterSpacing: 0.8 });
      let ly = yy + 11;
      doc.font('Helvetica').fontSize(7).fillColor(THEME.muted);
      TERMS_AND_CONDITIONS.forEach((t, i) => {
        const w = notesLeftW - 12;
        doc.text(`${i + 1}.`, M, ly, { width: 10 });
        doc.text(t, M + 12, ly, { width: w });
        ly += doc.heightOfString(t, { width: w }) + 2;
      });
      doc.font('Helvetica-Bold').fontSize(7).fillColor(THEME.gold)
        .text('CONTACT', notesRightX, startY, { characterSpacing: 0.8 });
      let ry = startY + 11;
      doc.font('Helvetica').fontSize(7).fillColor(THEME.muted);
      doc.text(CONTACT_INFO.phone, notesRightX, ry, { width: notesRightW }); ry += 10;
      doc.text(CONTACT_INFO.email, notesRightX, ry, { width: notesRightW }); ry += 10;
      doc.text(CONTACT_INFO.website, notesRightX, ry, { width: notesRightW });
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

    y = drawTableHeader(y);
    const rowH = 15;

    lines.forEach((line, i) => {
      ensureSpace(rowH + 4, { tableHeader: true });
      if (i % 2 === 1) {
        doc.save();
        doc.rect(M, y - 2, pageW, rowH).fill(THEME.ivory);
        doc.restore();
      }
      const row = [
        String(i + 1),
        String(line.name || '—'),
        String(line.qty ?? 0),
        money(line.rate),
        money(line.discount),
        money(line.amount),
      ];
      let x = M;
      doc.font('Helvetica').fontSize(8);
      row.forEach((val, idx) => {
        const c = cols[idx];
        doc.fillColor(idx === 1 ? THEME.black : THEME.muted)
          .text(val, x + 2, y, { width: c.w - 6, align: c.align, ellipsis: true, lineBreak: false });
        x += c.w;
      });
      y += rowH;
    });

    y += 8;

    const extras = otherCharges(additionalCharges);
    const couponAmt = Number(couponDiscount) || 0;
    const cashAmt = Number(cashDiscount) || 0;
    const showCash = cashAmt > 0 && couponAmt <= 0;

    const summaryRows = [['Product Price', money(subtotal)]];
    if (Number(discountAmount) > 0) {
      summaryRows.push([`Discount (${money(discountPercent)}%)`, `-${money(discountAmount)}`]);
    }
    if (couponAmt > 0) {
      summaryRows.push([
        couponCode ? `Coupon (${couponCode})` : 'Coupon',
        `-${money(couponAmt)}`,
      ]);
    } else if (showCash) {
      summaryRows.push(['Cash discount', `-${money(cashAmt)}`]);
    }
    pushInclusiveGstRows(summaryRows, {
      subtotal,
      discountAmount,
      couponAmt: couponAmt > 0 ? couponAmt : (showCash ? cashAmt : 0),
      tax,
    });
    if (Number(shipping) > 0) summaryRows.push(['Shipping', money(shipping)]);
    else if (Number(subtotal) > 0) summaryRows.push(['Shipping', 'FREE']);
    extras.forEach((c) => summaryRows.push([c.name, money(c.amount)]));

    ensureSpace(summaryRows.length * 13 + 30);

    const summaryW = 210;
    const summaryX = M + pageW - summaryW;
    summaryRows.forEach(([label, value]) => {
      doc.font('Helvetica').fontSize(8).fillColor(THEME.muted)
        .text(label, summaryX, y, { width: summaryW - 85, align: 'left' });
      doc.fillColor(THEME.black)
        .text(value, summaryX + summaryW - 85, y, { width: 85, align: 'right' });
      y += 13;
    });

    y += 4;
    doc.save();
    doc.rect(summaryX, y, summaryW, 26).fill(THEME.charcoal);
    doc.restore();
    doc.font('Helvetica-Bold').fontSize(9).fillColor(THEME.goldLight)
      .text('GRAND TOTAL', summaryX + 10, y + 8);
    doc.fontSize(10).fillColor('#FFFFFF')
      .text(`Rs. ${money(total)}`, summaryX, y + 7, { width: summaryW - 10, align: 'right' });
    y += 34;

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

module.exports = {
  buildEyolizInvoicePdfBuffer,
  sumShippingCharges,
  otherCharges,
};
