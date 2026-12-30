const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

const NAVY = '#172a54';
const PINK = '#ec2088';
const CYAN = '#29c5e0';
const SLATE = '#475569';
const DARK = '#0f172a';
const BORDER = '#e2e8f0';
const GREEN = '#15803d';
const LOGO_PATH = path.resolve(__dirname, '..', 'assets', 'images', 'resources', 'bovic-logo-2.png');

function money(cents) {
  return '$' + (Number(cents || 0) / 100).toFixed(2);
}

function generateInvoicePdf(b, opts = {}) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'LETTER', margin: 0, autoFirstPage: true });
      const chunks = [];
      doc.on('data', c => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const W = 612;
      const H = 792;
      const M = 42;

      const issueDate = new Date().toLocaleDateString('en-US', {
        year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York',
      });
      const shortCode = String(b.booking_code || '000000').replace(/^BOV-/i, '');
      const invNum = `INV-${shortCode}`;
      const isPaid = b.payment_status === 'paid' || opts.paid === true;
      const total = Number(b.price_cents || 0);
      const discount = Number(b.discount_cents || 0);
      const subtotal = total + discount;
      const isQuote = !total;

      const statusText = opts.statusPill || (isPaid ? 'PAID IN FULL' : isQuote ? 'QUOTE REQUESTED' : 'CONFIRMED');
      const stampText = opts.stampTop || (isPaid ? 'PAID IN FULL' : isQuote ? 'QUOTE REQUESTED' : 'BOOKING CONFIRMED');
      const stampColor = opts.stampColor || (isPaid ? GREEN : isQuote ? '#0e7490' : PINK);
      const stampFill = opts.stampBg || (isPaid ? '#f0fdf4' : isQuote ? '#ecfeff' : '#fdf2f8');
      const payDate = isPaid ? issueDate : (isQuote ? 'Upon Approval' : 'Due Upon Completion');
      const txnRef = b.payment_reference || b.stripe_session_id || (isPaid ? `TXN-${shortCode}` : `REF-${shortCode}`);
      const methodLabel = opts.methodLabel || (b.payment_method ? String(b.payment_method).toUpperCase() : 'Pay Upon Completion');

      // 1. Corporate Letterhead (Navy + Split Pink/Cyan Accent Bar)
      doc.rect(0, 0, W, 114).fill(NAVY);
      doc.rect(0, 114, W * 0.58, 5).fill(PINK);
      doc.rect(W * 0.58, 114, W * 0.42, 5).fill(CYAN);

      if (fs.existsSync(LOGO_PATH)) {
        doc.save();
        doc.circle(M + 34, 57, 35).lineWidth(2).strokeColor('#ffffff').stroke();
        doc.image(LOGO_PATH, M, 23, { width: 68, height: 68 });
        doc.restore();
      }

      const coX = M + 80;
      doc.font('Helvetica-Bold').fontSize(15).fillColor('#ffffff')
        .text('Bovic Premier Cleaning &', coX, 24, { width: 290 });
      doc.font('Helvetica-Bold').fontSize(15).fillColor('#ffffff')
        .text('Property Solutions LLC', coX, 42, { width: 290 });
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#38d2ed')
        .text('Licensed · Bonded · Insured · A Cleaner Home. A Brighter Life.', coX, 64, { width: 310 });
      doc.font('Helvetica').fontSize(9.5).fillColor('#cbd5e1')
        .text('Peachtree City · Sharpsburg · Newnan · Fayetteville, GA', coX, 80, { width: 310 });

      doc.font('Helvetica-Bold').fontSize(24).fillColor('#ffffff')
        .text('INVOICE', W - M - 175, 22, { width: 175, align: 'right' });
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#38d2ed')
        .text(`#${invNum}`, W - M - 175, 51, { width: 175, align: 'right' });
      doc.font('Helvetica').fontSize(9.5).fillColor('#cbd5e1')
        .text('boviccleaning.com', W - M - 175, 68, { width: 175, align: 'right' })
        .text('(678) 799-4634 · booking@boviccleaning.com', W - M - 210, 82, { width: 210, align: 'right' });

      // 2. Two-Column Billing & Invoice Details
      let y = 142;
      const colGap = 28;
      const leftW = 248;
      const rightX = M + leftW + colGap;
      const rightW = W - M - rightX;

      doc.font('Helvetica-Bold').fontSize(9).fillColor('#64748b').text('BILLED TO', M, y);
      doc.font('Helvetica-Bold').fontSize(13).fillColor(DARK).text(String(b.customer_name || 'Valued Client'), M, y + 14, { width: leftW });
      doc.font('Helvetica').fontSize(10.5).fillColor('#334155')
        .text(String(b.customer_email || ''), M, y + 32, { width: leftW })
        .text(String(b.customer_phone || ''), M, y + 47, { width: leftW });

      doc.moveTo(M, y + 68).lineTo(M + leftW, y + 68).lineWidth(0.75).strokeColor('#e2e8f0').stroke();
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#64748b').text('SERVICE ADDRESS & APPOINTMENT', M, y + 78);
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(DARK)
        .text(`${b.cleaning_date || ''} · ${b.time_slot || ''} (Eastern Time)`, M, y + 93, { width: leftW });
      doc.font('Helvetica').fontSize(10.5).fillColor('#334155')
        .text(String(b.address || ''), M, y + 109, { width: leftW })
        .text(`Service Area: ${b.service_area || 'Atlanta'}, GA`, M, y + 125, { width: leftW });

      // Right column metadata table
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#64748b').text('INVOICE & PAYMENT DETAILS', rightX, y);
      const rows = [
        ['Status', statusText, true],
        ['Invoice Number', invNum],
        ['Booking Code', String(b.booking_code || '')],
        ['Issue Date', issueDate],
        ['Payment Date', payDate],
        ['Transaction Ref', String(txnRef).slice(0, 26)],
        ['Payment Method', String(methodLabel).slice(0, 28)],
      ];
      let ry = y + 16;
      for (const [k, v, isBadge] of rows) {
        doc.font('Helvetica').fontSize(10).fillColor(SLATE).text(k, rightX, ry, { width: 112 });
        if (isBadge) {
          doc.roundedRect(rightX + rightW - 104, ry - 2, 104, 16, 8).fill(stampFill);
          doc.font('Helvetica-Bold').fontSize(8.5).fillColor(stampColor)
            .text(v, rightX + rightW - 104, ry + 2, { width: 104, align: 'center' });
        } else {
          doc.font('Helvetica-Bold').fontSize(10).fillColor(DARK)
            .text(v, rightX + 108, ry, { width: rightW - 108, align: 'right' });
        }
        ry += 20;
        doc.moveTo(rightX, ry - 4).lineTo(rightX + rightW, ry - 4).lineWidth(0.5).strokeColor('#f1f5f9').stroke();
      }

      // Divider
      y = 304;
      doc.moveTo(M, y).lineTo(W - M, y).lineWidth(1).strokeColor(BORDER).stroke();

      // 3. Accounting Line-Item Table
      y += 18;
      doc.rect(M, y, W - 2 * M, 28).fill(NAVY);
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#ffffff')
        .text('DESCRIPTION', M + 12, y + 9, { width: 280 })
        .text('QTY', M + 310, y + 9, { width: 40, align: 'right' })
        .text('UNIT PRICE', M + 360, y + 9, { width: 75, align: 'right' })
        .text('AMOUNT', M + 440, y + 9, { width: 76, align: 'right' });

      y += 38;
      doc.font('Helvetica-Bold').fontSize(11.5).fillColor(DARK)
        .text(String(b.service_type || 'Professional Cleaning Service'), M + 12, y, { width: 295 });
      doc.font('Helvetica').fontSize(10).fillColor(SLATE)
        .text(`Property Size: ${b.home_size || 'Standard'} · Frequency: ${b.frequency || 'One-Time'}`, M + 12, y + 17, { width: 295 })
        .text('Includes eco-friendly products, supplies, equipment & checklist.', M + 12, y + 32, { width: 295 });

      doc.font('Helvetica').fontSize(11).fillColor(DARK)
        .text('1', M + 310, y + 2, { width: 40, align: 'right' })
        .text(isQuote ? 'Quote' : money(subtotal), M + 360, y + 2, { width: 75, align: 'right' });
      doc.font('Helvetica-Bold').fontSize(11).fillColor(DARK)
        .text(isQuote ? 'TBD' : money(subtotal), M + 440, y + 2, { width: 76, align: 'right' });

      y += 58;
      doc.moveTo(M, y).lineTo(W - M, y).lineWidth(1).strokeColor(BORDER).stroke();

      // 4. Corporate Circular Seal Stamp (Left) + Accounting Totals (Right)
      y += 22;
      const sealCx = M + 66;
      const sealCy = y + 58;
      doc.save();
      doc.translate(sealCx, sealCy).rotate(-11);
      doc.circle(0, 0, 56).fillAndStroke(stampFill, stampColor);
      doc.lineWidth(2.6).circle(0, 0, 56).stroke(stampColor);
      doc.lineWidth(1).dash(3, { space: 2 }).circle(0, 0, 50).stroke(stampColor);
      doc.undash();
      doc.lineWidth(1.2).circle(0, 0, 35).stroke(stampColor);
      doc.font('Helvetica-Bold').fontSize(7.2).fillColor(stampColor)
        .text('BOVIC PREMIER', -40, -42, { width: 80, align: 'center' })
        .text('ATLANTA, GA', -40, 35, { width: 80, align: 'center' });
      doc.roundedRect(-54, -14, 108, 28, 4).fill(stampColor);
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#ffffff')
        .text(stampText, -52, -9, { width: 104, align: 'center' });
      doc.font('Helvetica-Bold').fontSize(6.5).fillColor('#ffffff')
        .text(`${issueDate.toUpperCase()} · VERIFIED`, -52, 4, { width: 104, align: 'center' });
      doc.restore();

      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(NAVY)
        .text(isPaid ? 'Official Payment Receipt' : 'Official Electronic Invoice', M + 138, y + 26, { width: 145 });
      doc.font('Helvetica').fontSize(9.5).fillColor(SLATE)
        .text('Issued electronically by Bovic Premier Cleaning & Property Solutions LLC. No signature required.', M + 138, y + 42, { width: 145, lineGap: 2 });

      // Right Totals
      const totX = W - M - 220;
      const totW = 220;
      let ty = y + 4;
      const totRow = (label, val, color = DARK) => {
        doc.font('Helvetica').fontSize(10.5).fillColor(color === GREEN ? GREEN : SLATE).text(label, totX, ty, { width: 130 });
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor(color).text(val, totX + 130, ty, { width: 90, align: 'right' });
        ty += 22;
        doc.moveTo(totX, ty - 5).lineTo(totX + totW, ty - 5).lineWidth(0.6).strokeColor(BORDER).stroke();
      };
      totRow('Subtotal', isQuote ? 'Custom Quote' : money(subtotal));
      if (discount > 0) totRow(`Promo${b.promo_code ? ' (' + b.promo_code + ')' : ''}`, '-' + money(discount), GREEN);
      totRow('Sales Tax', '$0.00');

      doc.rect(totX, ty, totW, 30).fill(NAVY);
      doc.font('Helvetica-Bold').fontSize(12).fillColor('#ffffff')
        .text(isPaid ? 'Total Paid' : isQuote ? 'Estimated Total' : 'Total Due', totX + 10, ty + 8, { width: 120 });
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#38d2ed')
        .text(isQuote ? 'TBD' : money(total), totX + 125, ty + 7, { width: 85, align: 'right' });
      ty += 38;
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(isPaid ? GREEN : NAVY)
        .text('Balance Due', totX + 2, ty, { width: 120 })
        .text(isPaid ? '$0.00' : isQuote ? 'TBD' : money(total), totX + 125, ty, { width: 95, align: 'right' });

      // 5. Terms & Guarantee Box
      const termsY = 616;
      doc.rect(M, termsY, W - 2 * M, 76).fillAndStroke('#f8fafc', BORDER);
      doc.rect(M, termsY, 4, 76).fill(NAVY);
      doc.font('Helvetica-Bold').fontSize(9.8).fillColor(NAVY)
        .text('Service Guarantee & Notes:', M + 16, termsY + 12, { width: W - 2 * M - 32, continued: true, lineGap: 3 })
        .font('Helvetica').fillColor('#334155')
        .text(' Thank you for choosing Bovic Premier Cleaning & Property Solutions LLC. Automated appointment reminders are sent 24 hours and 2 hours prior to arrival. Free rescheduling or cancellation is available up to 24 hours before your scheduled window. Every clean is backed by our 100% Satisfaction Guarantee.');

      // 6. Corporate Footer
      const ftrY = H - 48;
      doc.rect(0, ftrY, W, 48).fill('#f8fafc');
      doc.moveTo(0, ftrY).lineTo(W, ftrY).lineWidth(2).strokeColor(NAVY).stroke();
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(NAVY)
        .text('Bovic Premier Cleaning & Property Solutions LLC', M, ftrY + 17, { width: 350, continued: true })
        .font('Helvetica').fillColor(SLATE)
        .text(' · Atlanta, GA');
      doc.font('Helvetica').fontSize(9.5).fillColor(SLATE)
        .text('(678) 799-4634 · boviccleaning.com', W - M - 185, ftrY + 17, { width: 185, align: 'right' });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = { generateInvoicePdf };
