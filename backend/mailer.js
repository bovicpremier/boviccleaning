const nodemailer = require('nodemailer');
const db = require('./db');
const { generateInvoicePdf } = require('./invoice-pdf');

const BRAND_DARK = '#172a54';
const BRAND_PINK = '#ec2088';
const BRAND_CYAN = '#29c5e0';
const BRAND_GOLD = '#f5c84c';
const BRAND_CREAM = '#fbf4ec';
const LOGO_URL = `${(process.env.BASE_URL || 'https://boviccleaning.com').replace(/\/+$/, '')}/assets/images/resources/bovic-logo-2.png?v=5`;

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function nl2br(text) {
  return esc(text).replace(/\n/g, '<br>');
}

function formatMoney(cents) {
  return '$' + (Number(cents || 0) / 100).toFixed(2);
}

// Email provider, chosen with EMAIL_PROVIDER in backend/.env:
//   resend → Resend HTTP API (RESEND_API_KEY). Works even where the host blocks SMTP ports.
//   zoho   → Zoho Mail SMTP (SMTP_USER + SMTP_PASS = a Zoho app password). Host defaults to
//            smtppro.zoho.com (custom-domain mailboxes); set SMTP_HOST to override, e.g. smtp.zoho.eu.
//   smtp   → any SMTP server from SMTP_HOST/PORT/SECURE/USER/PASS (Gmail, cPanel...).
// Left empty, it's "smtp" when SMTP_HOST is set, otherwise emails are only logged (demo mode).
function emailProvider() {
  const p = String(process.env.EMAIL_PROVIDER || '').trim().toLowerCase();
  if (p === 'resend') return process.env.RESEND_API_KEY ? 'resend' : null;
  if (p === 'zoho') return process.env.SMTP_USER && process.env.SMTP_PASS ? 'zoho' : null;
  return process.env.SMTP_HOST && process.env.SMTP_PASS ? 'smtp' : null;
}

let cachedTransport = null;
let cachedTransportKey = '';
function getTransporter(provider) {
  const opts = provider === 'zoho'
    ? {
        host: process.env.SMTP_HOST || 'smtppro.zoho.com',
        port: Number(process.env.SMTP_PORT || 465),
        secure: String(process.env.SMTP_SECURE || 'true') === 'true',
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      }
    : {
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 465),
        secure: String(process.env.SMTP_SECURE || 'true') === 'true',
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      };
  const key = JSON.stringify([opts.host, opts.port, opts.secure, opts.auth.user]);
  if (!cachedTransport || cachedTransportKey !== key) {
    cachedTransport = nodemailer.createTransport(opts);
    cachedTransportKey = key;
  }
  return cachedTransport;
}

async function sendViaResend({ from, to, subject, html, headers, replyTo, attachments }) {
  const payload = { from, to: [to], subject, html, headers, ...(replyTo ? { reply_to: replyTo } : {}) };
  if (Array.isArray(attachments) && attachments.length) {
    payload.attachments = attachments.map(a => ({
      filename: a.filename,
      content: Buffer.isBuffer(a.content) ? a.content.toString('base64') : String(a.content),
    }));
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); if (j && j.message) msg += ' ' + j.message; } catch { /* non-JSON error */ }
    throw new Error('Resend: ' + msg);
  }
}

function wrapHtml(title, bodyHtml) {
  return `
  <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:650px;margin:0 auto;border:1px solid #e5dce4;border-radius:16px;overflow:hidden;color:${BRAND_DARK};background:#ffffff;">
    <div style="background:${BRAND_DARK};padding:24px 28px;border-bottom:4px solid ${BRAND_PINK};">
      <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;">
        <tr>
          <td style="width:78px;vertical-align:middle;">
            <img src="${LOGO_URL}" alt="Bovic Premier Cleaning &amp; Property Solutions LLC" width="68" height="68" style="display:block;width:68px;height:68px;border-radius:50%;border:2px solid rgba(255,255,255,0.45);" />
          </td>
          <td style="vertical-align:middle;padding-left:12px;">
            <div style="font-size:21px;font-weight:800;letter-spacing:0.3px;line-height:1.2;">
              <span style="color:#ffffff;">Bovic</span> <span style="color:${BRAND_PINK};">Premier</span> <span style="color:#38d2ed;">Cleaning &amp; Property Solutions LLC</span>
            </div>
            <div style="font-size:13.5px;color:#dce7f8;margin-top:5px;">Peachtree City · Sharpsburg · Newnan · Fayetteville, GA · (678) 799-4634</div>
          </td>
        </tr>
      </table>
    </div>
    <div style="padding:28px;background:#ffffff;font-size:15px;line-height:1.6;">
      <h3 style="margin-top:0;font-size:21px;color:${BRAND_DARK};">${esc(title)}</h3>
      ${bodyHtml}
    </div>
    <div style="background:${BRAND_CREAM};padding:18px 28px;font-size:13.5px;color:#475569;border-top:1px solid #e5dce4;line-height:1.55;">
      <strong style="color:${BRAND_DARK};">Bovic Premier Cleaning &amp; Property Solutions LLC</strong> · Licensed · Bonded · Insured · 100% Satisfaction Guarantee<br/>
      Questions or need to reschedule? Call/text <strong>(678) 799-4634</strong> or reply to <strong>booking@boviccleaning.com</strong>.
    </div>
  </div>`;
}

function invoiceStamp(topText, subText, borderColor, bgColor, textColor) {
  return `
    <div style="display:inline-block;border:3.5px double ${borderColor};background:${bgColor};color:${textColor};padding:9px 18px;border-radius:8px;text-align:center;transform:rotate(-5deg);font-family:'Segoe UI',Arial,sans-serif;">
      <div style="font-size:15px;font-weight:800;letter-spacing:1.4px;text-transform:uppercase;line-height:1.2;">${esc(topText)}</div>
      <div style="font-size:11.5px;font-weight:700;letter-spacing:0.9px;text-transform:uppercase;margin-top:3px;opacity:0.92;">${esc(subText)}</div>
    </div>`;
}

function invoiceBlock(b, { statusLabel, stampTop, stampSub, stampColor = '#15803d', stampBg = '#f0fdf4', methodLabel = '' } = {}) {
  const issueDate = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York' });
  const invNum = 'INV-' + String(b.booking_code || '').replace(/^BOV-/, '');
  const txnRef = b.payment_reference || b.stripe_session_id || (b.payment_status === 'paid' ? `TXN-${String(b.booking_code || '').replace(/^BOV-/, '')}` : 'Pending Payment');
  const payDate = b.payment_status === 'paid' ? issueDate : 'Due Upon Completion';
  const discount = Number(b.discount_cents || 0);
  const total = Number(b.price_cents || 0);
  const subtotal = total + discount;
  const isQuote = !total;

  return `
  <div style="border:1.5px solid #e5dce4;border-radius:12px;overflow:hidden;margin:18px 0;">
    <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;background:#f8fafc;border-bottom:1px solid #e5dce4;">
      <tr>
        <td style="padding:16px 18px;vertical-align:middle;font-size:14px;line-height:1.6;">
          <div style="font-size:12.5px;font-weight:700;letter-spacing:0.8px;color:#475569;text-transform:uppercase;">Official Invoice</div>
          <div style="font-size:18px;font-weight:800;color:${BRAND_DARK};margin-top:2px;">${esc(invNum)}</div>
          <div style="color:#334155;"><strong>Booking Code:</strong> ${esc(b.booking_code)}</div>
          <div style="color:#334155;"><strong>Issue Date:</strong> ${esc(issueDate)}</div>
          <div style="color:#334155;"><strong>Payment Date:</strong> ${esc(payDate)}</div>
          <div style="color:#334155;"><strong>Transaction Reference:</strong> ${esc(txnRef)}</div>
        </td>
        <td style="padding:16px 18px;text-align:right;vertical-align:middle;">
          ${invoiceStamp(stampTop || 'CONFIRMED', stampSub || 'BOVIC PREMIER · ATLANTA', stampColor, stampBg, stampColor)}
        </td>
      </tr>
    </table>

    <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:14.5px;line-height:1.6;">
      <tr>
        <td style="padding:14px 18px;vertical-align:top;width:50%;border-bottom:1px solid #eee6da;">
          <div style="font-size:12.5px;font-weight:700;color:#475569;text-transform:uppercase;margin-bottom:5px;">Billed To</div>
          <strong>${esc(b.customer_name)}</strong><br/>
          ${esc(b.customer_email)}<br/>
          ${esc(b.customer_phone)}
        </td>
        <td style="padding:14px 18px;vertical-align:top;width:50%;border-bottom:1px solid #eee6da;">
          <div style="font-size:12.5px;font-weight:700;color:#475569;text-transform:uppercase;margin-bottom:5px;">Service Location &amp; Schedule</div>
          <strong>${esc(b.cleaning_date)} at ${esc(b.time_slot)} (ET)</strong><br/>
          ${esc(b.address)}<br/>
          ${esc(b.service_area)}, GA
        </td>
      </tr>
    </table>

    <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:14.5px;">
      <tr style="background:#fbf4ec;color:${BRAND_DARK};font-size:13px;text-transform:uppercase;letter-spacing:0.5px;">
        <th style="padding:11px 18px;text-align:left;border-bottom:1.5px solid #e5dce4;">Service Description</th>
        <th style="padding:11px 18px;text-align:right;border-bottom:1.5px solid #e5dce4;">Amount</th>
      </tr>
      <tr>
        <td style="padding:14px 18px;border-bottom:1px solid #eee6da;">
          <strong style="font-size:15px;">${esc(b.service_type)}</strong><br/>
          <span style="color:#475569;font-size:13.5px;">${esc(b.home_size)} · ${esc(b.frequency)}</span>
          ${methodLabel ? `<br/><span style="color:#475569;font-size:13.5px;">Payment Method: ${esc(methodLabel)}</span>` : ''}
        </td>
        <td style="padding:14px 18px;text-align:right;border-bottom:1px solid #eee6da;font-weight:700;font-size:15px;white-space:nowrap;">
          ${isQuote ? 'Custom Quote' : formatMoney(subtotal)}
        </td>
      </tr>
      ${discount > 0 ? `
      <tr>
        <td style="padding:10px 18px;border-bottom:1px solid #eee6da;color:#15803d;font-size:14px;font-weight:600;">Promo Discount${b.promo_code ? ` (${esc(b.promo_code)})` : ''}</td>
        <td style="padding:10px 18px;text-align:right;border-bottom:1px solid #eee6da;color:#15803d;font-weight:700;">-${formatMoney(discount)}</td>
      </tr>` : ''}
      <tr style="background:#172a54;color:#ffffff;">
        <td style="padding:14px 18px;font-weight:700;font-size:16px;">
          ${esc(statusLabel || (isQuote ? 'Estimated Total' : 'Total'))}
        </td>
        <td style="padding:14px 18px;text-align:right;font-size:18px;font-weight:800;color:#38d2ed;white-space:nowrap;">
          ${isQuote ? 'To Be Confirmed' : formatMoney(total)}
        </td>
      </tr>
    </table>
  </div>`;
}

function detailsTable(b) {
  const row = (k, v) =>
    `<tr><td style="padding:8px;border-bottom:1px solid #eee6da;color:#595752;width:38%;">${k}</td><td style="padding:8px;border-bottom:1px solid #eee6da;">${v}</td></tr>`;
  return `<table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">
    ${row('Booking code', `<strong>${esc(b.booking_code)}</strong>`)}
    ${row('Service', `${esc(b.service_type)} (${esc(b.home_size)} · ${esc(b.frequency)})`)}
    ${row('Date &amp; time', `<strong>${esc(b.cleaning_date)} at ${esc(b.time_slot)}</strong>`)}
    ${row('Location', `${esc(b.address)} (${esc(b.service_area)})`)}
    ${b.price_cents ? row('Amount', `<strong>${formatMoney(b.price_cents)}</strong>`) : row('Amount', 'Custom quote — we will confirm your price')}
  </table>`;
}

function button(url, label) {
  return `<p style="margin:22px 0;"><a href="${esc(url)}" style="background:${BRAND_GOLD};color:${BRAND_DARK};padding:13px 26px;border-radius:999px;text-decoration:none;font-weight:700;display:inline-block;">${esc(label)}</a></p>`;
}

async function sendEmail({ bookingId = null, to, emailType, subject, html, textPreview, headers, attachments }) {
  const provider = emailProvider();
  const fromName = process.env.FROM_NAME || 'Bovic Premier Cleaning & Property Solutions LLC';
  const fromEmail = process.env.FROM_EMAIL || 'booking@boviccleaning.com';
  const from = `"${fromName.replace(/"/g, '')}" <${fromEmail}>`;
  const replyTo = process.env.REPLY_TO_EMAIL || '';
  let status = 'logged_demo';

  if (provider) {
    try {
      if (provider === 'resend') await sendViaResend({ from, to, subject, html, headers, replyTo, attachments });
      else await getTransporter(provider).sendMail({ from, to, subject, html, headers, ...(replyTo ? { replyTo } : {}), ...(attachments ? { attachments } : {}) });
      status = 'sent';
    } catch (err) {
      console.error(`[Mailer Error] (${provider})`, err.message);
      status = 'failed: ' + err.message.slice(0, 120);
    }
  } else {
    console.log(`[Email Demo Log] To: ${to} | Subject: ${subject}`);
  }

  await db.run(`
    INSERT INTO email_logs (booking_id, recipient, email_type, subject, body_preview, status)
    VALUES (?, ?, ?, ?, ?, ?)
  `, bookingId, to, emailType, subject, String(textPreview || subject).slice(0, 300), status);

  return status;
}

const adminEmail = () => process.env.ADMIN_ALERT_EMAIL || 'booking@boviccleaning.com';

async function buildInvoiceAttachment(b, opts) {
  try {
    const buf = await generateInvoicePdf(b, opts);
    const shortCode = String(b.booking_code || '000000').replace(/^BOV-/i, '');
    return [{ filename: `BOVIC-Invoice-INV-${shortCode}.pdf`, content: buf, contentType: 'application/pdf' }];
  } catch (err) {
    console.error('[Invoice PDF Error]', err.message);
    return [];
  }
}

async function sendBookingConfirmation(b) {
  const methodLabel = b.payment_method ? String(b.payment_method).toUpperCase() : 'Card / Online';
  const attachments = await buildInvoiceAttachment(b, { paid: true, statusPill: 'PAID IN FULL', stampTop: 'PAID IN FULL', methodLabel });
  await sendEmail({
    bookingId: b.id,
    to: b.customer_email,
    emailType: 'confirmation',
    subject: `Official Invoice & Booking Confirmed (${b.booking_code}) — ${b.cleaning_date} at ${b.time_slot}`,
    attachments,
    html: wrapHtml('Your Cleaning Is Confirmed — Official Paid Invoice', `
      <p>Hi <strong>${esc(b.customer_name)}</strong>,</p>
      <p>Thank you for booking with <strong>Bovic Premier Cleaning &amp; Property Solutions LLC</strong>! Your payment has been received, your appointment is on our calendar, and your official PDF invoice is attached.</p>
      ${invoiceBlock(b, {
        statusLabel: 'Total Paid',
        stampTop: '✓ PAID IN FULL',
        stampSub: 'BOVIC PREMIER · VERIFIED',
        stampColor: '#15803d',
        stampBg: '#f0fdf4',
        methodLabel,
      })}
      <p>We'll email you friendly reminders <strong>24 hours</strong> and <strong>2 hours</strong> before your cleaning team arrives.</p>`),
    textPreview: `Paid invoice & confirmation ${b.booking_code} for ${b.cleaning_date} ${b.time_slot}.`,
  });

  await sendEmail({
    bookingId: b.id,
    to: adminEmail(),
    emailType: 'admin_alert',
    subject: `New paid booking ${b.booking_code} — ${b.service_area} (${b.cleaning_date})`,
    html: wrapHtml('New paid booking — ready to assign', `
      <p><strong>${esc(b.customer_name)}</strong> · ${esc(b.customer_phone)} · ${esc(b.customer_email)}</p>
      ${detailsTable(b)}
      <p>Open the Admin Portal to assign a cleaner.</p>`),
    textPreview: `New paid booking ${b.booking_code} from ${b.customer_name}.`,
  });
}

async function sendQuoteReceived(b) {
  const attachments = await buildInvoiceAttachment(b, { paid: false, statusPill: 'QUOTE REQUESTED', stampTop: 'QUOTE REQUESTED', methodLabel: 'Free Custom Quote' });
  await sendEmail({
    bookingId: b.id,
    to: b.customer_email,
    emailType: 'quote_received',
    subject: `Estimate Request Confirmed (${b.booking_code}) — Bovic Premier`,
    attachments,
    html: wrapHtml('Your Free Estimate Request Is Confirmed', `
      <p>Hi <strong>${esc(b.customer_name)}</strong>,</p>
      <p>Thanks for reaching out to <strong>Bovic Premier Cleaning &amp; Property Solutions LLC</strong>! We've reserved your preferred time, attached your booking summary PDF, and will reply with your exact written quote shortly.</p>
      ${invoiceBlock(b, {
        statusLabel: 'Estimated Total',
        stampTop: '★ QUOTE REQUESTED',
        stampSub: 'BOVIC PREMIER · ATLANTA',
        stampColor: '#0e7490',
        stampBg: '#ecfeff',
        methodLabel: 'Free Custom Quote',
      })}`),
    textPreview: `Estimate request ${b.booking_code} received.`,
  });
  await sendEmail({
    bookingId: b.id,
    to: adminEmail(),
    emailType: 'admin_alert',
    subject: `New estimate request ${b.booking_code} — ${b.service_type}`,
    html: wrapHtml('New estimate request', `
      <p><strong>${esc(b.customer_name)}</strong> · ${esc(b.customer_phone)} · ${esc(b.customer_email)}</p>
      ${detailsTable(b)}
      <p><strong>Notes:</strong> ${nl2br(b.notes || 'None')}</p>
      <p>Set a price in the Admin Portal, then send the customer a payment request.</p>`),
    textPreview: `Estimate request ${b.booking_code} from ${b.customer_name}.`,
  });
}

async function sendReminder(b, hoursLabel, workerName) {
  return sendEmail({
    bookingId: b.id,
    to: b.customer_email,
    emailType: hoursLabel.includes('24') ? 'reminder_24h' : hoursLabel.includes('2 hours') ? 'reminder_2h' : 'reminder_manual',
    subject: `Reminder: your cleaning on ${b.cleaning_date} at ${b.time_slot}`,
    html: wrapHtml(`Upcoming cleaning reminder (${hoursLabel})`, `
      <p>Hi <strong>${esc(b.customer_name)}</strong>,</p>
      <p>A friendly reminder that your Bovic Premier cleaning is coming up.</p>
      ${detailsTable(b)}
      ${workerName ? `<p><strong>Your cleaning pro:</strong> ${esc(workerName)}</p>` : ''}
      <p>Please have entry instructions or gate codes ready. Call/text 678-799-4634 if anything changes.</p>`),
    textPreview: `${hoursLabel} reminder for ${b.cleaning_date} ${b.time_slot}.`,
  });
}

async function sendWorkerAssignment(b, worker) {
  await sendEmail({
    bookingId: b.id,
    to: worker.email,
    emailType: 'worker_assigned',
    subject: `New job assigned (${b.booking_code}) — ${b.cleaning_date} at ${b.time_slot}`,
    html: wrapHtml('New cleaning job assigned to you', `
      <p>Hi <strong>${esc(worker.name)}</strong>, you've been assigned a new job:</p>
      ${detailsTable(b)}
      <p><strong>Customer:</strong> ${esc(b.customer_name)} (${esc(b.customer_phone)})<br>
         <strong>Notes:</strong> ${nl2br(b.notes || 'None')}</p>
      <p>Log in to the Admin Portal to message the office or update job status.</p>`),
    textPreview: `Assigned ${b.booking_code} to ${worker.name}.`,
  });
  await sendEmail({
    bookingId: b.id,
    to: b.customer_email,
    emailType: 'worker_assigned_customer',
    subject: `Your cleaning pro has been assigned (${b.booking_code})`,
    html: wrapHtml('Meet your cleaning pro', `
      <p>Hi <strong>${esc(b.customer_name)}</strong>,</p>
      <p><strong>${esc(worker.name)}</strong> will be taking care of your cleaning on <strong>${esc(b.cleaning_date)} at ${esc(b.time_slot)}</strong>.</p>`),
    textPreview: `Told customer ${worker.name} is assigned.`,
  });
}

async function sendCustomerMessage(b, body, senderName) {
  return sendEmail({
    bookingId: b.id,
    to: b.customer_email,
    emailType: 'customer_message',
    subject: `Message about your cleaning (${b.booking_code})`,
    html: wrapHtml('A message from your Bovic Premier team', `
      <p>Hi <strong>${esc(b.customer_name)}</strong>,</p>
      <div style="background:${BRAND_CREAM};border-left:4px solid ${BRAND_GOLD};padding:14px 16px;border-radius:6px;margin:14px 0;">${nl2br(body)}</div>
      <p style="color:#595752;font-size:13px;">— ${esc(senderName)}, BOVIC Premier Cleaning &amp; Property Solutions</p>
      <p style="font-size:13px;">Booking ${esc(b.booking_code)} · ${esc(b.cleaning_date)} at ${esc(b.time_slot)}</p>`),
    textPreview: body,
  });
}

async function sendPaymentRequest(b, payUrl, note) {
  return sendEmail({
    bookingId: b.id,
    to: b.customer_email,
    emailType: 'payment_request',
    subject: `Complete your payment (${b.booking_code}) — ${formatMoney(b.price_cents)}`,
    html: wrapHtml('Your booking is ready for payment', `
      <p>Hi <strong>${esc(b.customer_name)}</strong>,</p>
      ${note ? `<p>${nl2br(note)}</p>` : '<p>Your price is confirmed. Use the secure link below to pay and lock in your cleaning.</p>'}
      ${detailsTable(b)}
      ${button(payUrl, `Pay ${formatMoney(b.price_cents)} securely`)}
      <p style="font-size:12px;color:#595752;">Or copy this link: ${esc(payUrl)}</p>`),
    textPreview: `Payment request ${formatMoney(b.price_cents)} for ${b.booking_code}.`,
  });
}

async function sendStaffNotification({ to, subject, title, text, bookingId = null }) {
  return sendEmail({
    bookingId,
    to,
    emailType: 'staff_message',
    subject,
    html: wrapHtml(title, `<div style="background:${BRAND_CREAM};padding:14px 16px;border-radius:6px;">${nl2br(text)}</div>
      <p style="font-size:13px;color:#595752;">Reply in the Admin Portal → Messages.</p>`),
    textPreview: text,
  });
}

async function sendBookingReceived(b, payUrl, methodLabel) {
  const attachments = await buildInvoiceAttachment(b, {
    paid: false,
    statusPill: payUrl ? 'INVOICE ISSUED' : 'CONFIRMED',
    stampTop: payUrl ? 'INVOICE ISSUED' : 'BOOKING CONFIRMED',
    methodLabel,
  });
  await sendEmail({
    bookingId: b.id,
    to: b.customer_email,
    emailType: 'booking_received',
    subject: `Official Invoice & Booking Confirmation (${b.booking_code}) — ${b.cleaning_date} at ${b.time_slot}`,
    attachments,
    html: wrapHtml('Booking Confirmed — Official Invoice Attached', `
      <p>Hi <strong>${esc(b.customer_name)}</strong>,</p>
      <p>Thank you for booking with <strong>Bovic Premier Cleaning &amp; Property Solutions LLC</strong>! Your appointment slot is reserved and your official PDF invoice is attached to this email. ${payUrl
        ? `Please complete your payment via <strong>${esc(methodLabel)}</strong> using the button below.`
        : `Payment method: <strong>${esc(methodLabel)}</strong>.`}</p>
      ${invoiceBlock(b, {
        statusLabel: payUrl ? 'Balance Due' : 'Total Due Upon Completion',
        stampTop: payUrl ? '★ INVOICE ISSUED' : '★ BOOKING CONFIRMED',
        stampSub: 'BOVIC PREMIER · ATLANTA',
        stampColor: '#ec2088',
        stampBg: '#fdf2f8',
        methodLabel,
      })}
      ${payUrl ? button(payUrl, `Pay ${formatMoney(b.price_cents)} with ${methodLabel}`) : ''}
      <p>We'll send friendly reminders <strong>24 hours</strong> and <strong>2 hours</strong> before your appointment.</p>`),
    textPreview: `Official invoice & booking ${b.booking_code} (${methodLabel}).`,
  });
  await sendEmail({
    bookingId: b.id,
    to: adminEmail(),
    emailType: 'admin_alert',
    subject: `New booking ${b.booking_code} (${methodLabel}) — ${b.service_area} ${b.cleaning_date}`,
    html: wrapHtml('New booking — payment to verify', `
      <p><strong>${esc(b.customer_name)}</strong> · ${esc(b.customer_phone)} · ${esc(b.customer_email)}</p>
      ${detailsTable(b)}
      <p>Payment method: <strong>${esc(methodLabel)}</strong>. Mark it paid in the Admin Portal once received.</p>`),
    textPreview: `New booking ${b.booking_code} via ${methodLabel}.`,
  });
}

// --- Automatic follow-ups after a completed job (sent by the cron in server.js) ---
function friendlyDate(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return String(ymd || '');
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
}
function unsubscribeNote(url) {
  return `<p style="margin-top:26px;font-size:12px;color:#8a857d;">Don't want follow-up emails?
    <a href="${esc(url)}" style="color:#8a857d;">Unsubscribe</a>. You'll still get booking confirmations and reminders.</p>`;
}
function listUnsubHeaders(url) {
  return { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
}

async function sendFollowupThanks(b, { reviewUrl, bookUrl, unsubscribeUrl }) {
  const first = String(b.customer_name || '').trim().split(/\s+/)[0] || 'there';
  return sendEmail({
    bookingId: b.id,
    to: b.customer_email,
    emailType: 'followup_thanks',
    subject: `Thanks for choosing Bovic Premier, ${first}!`,
    headers: listUnsubHeaders(unsubscribeUrl),
    html: wrapHtml('How did we do?', `
      <p>Hi <strong>${esc(first)}</strong>,</p>
      <p>Thank you for choosing us for your <strong>${esc(b.service_type || 'cleaning')}</strong> on ${esc(friendlyDate(b.cleaning_date))}.
         We hope everything feels fresh and spotless.</p>
      ${reviewUrl
        ? `<p>If you were happy with the service, a quick Google review helps our small local team more than anything:</p>
           ${button(reviewUrl, '⭐ Leave a Google review')}
           <p>If anything wasn't perfect, just reply to this email and we'll make it right.</p>`
        : `<p>If anything wasn't perfect, just reply to this email and we'll make it right.</p>`}
      <p>Ready for the next one?</p>
      ${button(bookUrl, 'Book your next cleaning')}
      ${unsubscribeNote(unsubscribeUrl)}`),
    textPreview: `Thank-you / review request for ${b.booking_code}.`,
  });
}

async function sendFollowupRebook(b, { days, bookUrl, unsubscribeUrl, offerText }) {
  const first = String(b.customer_name || '').trim().split(/\s+/)[0] || 'there';
  return sendEmail({
    bookingId: b.id,
    to: b.customer_email,
    emailType: 'followup_rebook',
    subject: `Time for a fresh clean, ${first}?`,
    headers: listUnsubHeaders(unsubscribeUrl),
    html: wrapHtml('Your home is due for a refresh', `
      <p>Hi <strong>${esc(first)}</strong>,</p>
      <p>It's been about ${esc(days)} days since we cleaned for you. Dust and kitchen grease build back up quickly,
         and regular cleanings keep your home easier to maintain.</p>
      ${offerText ? `<p style="background:${BRAND_CREAM};border-left:4px solid ${BRAND_GOLD};padding:12px 14px;border-radius:6px;"><strong>${esc(offerText)}</strong></p>` : ''}
      <p>Pick a date and time online in under a minute. Weekly and every-2-weeks plans cost less per visit.</p>
      ${button(bookUrl, 'Book my next cleaning')}
      ${unsubscribeNote(unsubscribeUrl)}`),
    textPreview: `Rebook reminder (${days} days) for ${b.booking_code}.`,
  });
}

async function sendNewsletterWelcome(email, { bookUrl, unsubscribeUrl }) {
  return sendEmail({
    to: email,
    emailType: 'newsletter_welcome',
    subject: 'Welcome to BOVIC Premier Cleaning & Property Solutions!',
    headers: listUnsubHeaders(unsubscribeUrl),
    html: wrapHtml('Thanks for subscribing!', `
      <p>Hi there,</p>
      <p>Welcome to <strong>BOVIC Premier Cleaning &amp; Property Solutions</strong>! You're now on our list for seasonal offers, cleaning tips, and property care updates across Atlanta.</p>
      <p>Need a spotless home, deep clean, Airbnb turnover, or office cleaning? Book online in under a minute:</p>
      ${button(bookUrl, 'Book a Service Online')}
      <p>Or call/text us anytime at <strong>678-799-4634</strong>.</p>
      ${unsubscribeNote(unsubscribeUrl)}`),
    textPreview: `Newsletter welcome email sent to ${email}.`,
  });
}

async function sendContactConfirmation({ name, email, service, message, bookUrl }) {
  const first = String(name || '').trim().split(/\s+/)[0] || 'there';
  return sendEmail({
    to: email,
    emailType: 'contact_confirmation',
    subject: 'We received your message — BOVIC Premier Cleaning & Property Solutions',
    html: wrapHtml('We got your message!', `
      <p>Hi <strong>${esc(first)}</strong>,</p>
      <p>Thank you for contacting <strong>BOVIC Premier Cleaning &amp; Property Solutions</strong>. Our team has received your inquiry and will reply shortly.</p>
      ${service ? `<p><strong>Service:</strong> ${esc(service)}</p>` : ''}
      ${message ? `<p style="background:${BRAND_CREAM};border-left:4px solid ${BRAND_GOLD};padding:12px 14px;border-radius:6px;">${nl2br(message)}</p>` : ''}
      <p>Want to pick a date right away?</p>
      ${button(bookUrl, 'Book Online or Request Free Estimate')}`),
    textPreview: `Contact confirmation sent to ${email}.`,
  });
}

async function sendJobCompletedAdmin(b, actor) {
  const who = (actor && actor.name) || b.worker_name || 'Staff';
  return sendEmail({
    bookingId: b.id,
    to: adminEmail(),
    emailType: 'job_completed_admin',
    subject: `Job Completed (${b.booking_code}) — Marked Done by ${who}`,
    html: wrapHtml('Cleaning Job Marked Completed', `
      <p><strong>${esc(who)}</strong> just marked booking <strong>${esc(b.booking_code)}</strong> as <strong>Completed</strong>.</p>
      ${detailsTable(b)}
      <p><strong>Client:</strong> ${esc(b.customer_name)} · ${esc(b.customer_phone)} · ${esc(b.customer_email)}</p>
      <p>Your automatic thank-you &amp; review follow-up is scheduled per your Admin settings.</p>`),
    textPreview: `Job ${b.booking_code} marked completed by ${who}.`,
  });
}

async function sendJobCompletedCustomer(b) {
  const first = String(b.customer_name || '').trim().split(/\s+/)[0] || 'there';
  return sendEmail({
    bookingId: b.id,
    to: b.customer_email,
    emailType: 'job_completed_client',
    subject: `Your Cleaning Is Complete! (${b.booking_code}) — Bovic Premier`,
    html: wrapHtml('Your Space Is Sparkling Clean!', `
      <p>Hi <strong>${esc(first)}</strong>,</p>
      <p>Our team has just completed your <strong>${esc(b.service_type || 'cleaning')}</strong> at <strong>${esc(b.address)}</strong>.</p>
      <p>Thank you for choosing <strong>Bovic Premier Cleaning &amp; Property Solutions LLC</strong>! Everything is backed by our <strong>100% Satisfaction Guarantee</strong> — if anything was missed, simply reply to this email or call/text <strong>(678) 799-4634</strong> within 48 hours and we will make it right.</p>`),
    textPreview: `Cleaning completed for ${b.booking_code}.`,
  });
}

module.exports = {
  emailProvider,
  sendFollowupThanks,
  sendFollowupRebook,
  sendNewsletterWelcome,
  sendContactConfirmation,
  sendJobCompletedAdmin,
  sendJobCompletedCustomer,
  esc,
  formatMoney,
  sendEmail,
  sendBookingConfirmation,
  sendBookingReceived,
  sendQuoteReceived,
  sendReminder,
  sendWorkerAssignment,
  sendCustomerMessage,
  sendPaymentRequest,
  sendStaffNotification,
};
