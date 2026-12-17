import nodemailer from 'nodemailer';

function configError(message) {
  const err = new Error(message);
  err.statusCode = 503;
  return err;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let cachedTransporter = null;
let cachedKey = '';

const emailHealth = {
  provider: 'gmail',
  lastSuccessAt: null,
  lastFailureAt: null,
  lastErrorCategory: null,
  authErrorCount: 0,
  quotaBlockedCount: 0,
  failedCount: 0,
};

export function getEmailHealthStatus() {
  const user = (process.env.GMAIL_USER || '').trim();
  const pass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '').trim();
  const webhookUrl = (process.env.GMAIL_WEBHOOK_URL || '').trim();
  return {
    provider: webhookUrl ? 'gmail-https' : 'gmail',
    configured: Boolean((user && pass) || webhookUrl),
    ...emailHealth,
  };
}

function getGmailConfig() {
  const provider = (process.env.EMAIL_PROVIDER || 'gmail').trim().toLowerCase();
  if (provider !== 'gmail') {
    throw configError(`Unsupported EMAIL_PROVIDER "${provider}". Configure EMAIL_PROVIDER=gmail.`);
  }

  const user = (process.env.GMAIL_USER || '').trim();
  const pass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '').trim();
  const fromName = (process.env.EMAIL_FROM_NAME || 'Barrownz Learning Academy').trim();
  const fromAddress = (process.env.EMAIL_FROM_ADDRESS || user).trim();
  const port = Number(process.env.SMTP_PORT || 587) === 465 ? 465 : 587;

  if (!user || !pass) {
    throw configError(
      'Email service is temporarily unavailable. Please contact the system administrator.'
    );
  }

  return { user, pass, fromName, fromAddress, port };
}

function getTransporter(portOverride = null) {
  const { user, pass, port: defaultPort } = getGmailConfig();
  const port = portOverride || defaultPort;
  const key = `${user}:${pass.length}:${port}`;
  if (portOverride || !cachedTransporter || cachedKey !== key) {
    const t = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      family: 4,
      auth: { user, pass },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000,
    });
    if (!portOverride) {
      cachedTransporter = t;
      cachedKey = key;
    }
    return t;
  }
  return cachedTransporter;
}

export async function verifyEmailTransport() {
  const transporter = getTransporter();
  await transporter.verify();
  return { ok: true, provider: 'gmail' };
}

export function classifySmtpError(err) {
  const code = String(err?.code || '').toUpperCase();
  const responseCode = Number(err?.responseCode || 0);
  const msg = String(err?.message || '').toLowerCase();

  if (code === 'EAUTH' || responseCode === 535 || responseCode === 534) {
    return { category: 'AUTH_ERROR', retryable: false, statusCode: 502, userMessage: 'Email service is temporarily unavailable. Please contact the system administrator.' };
  }
  if (msg.includes('daily') || msg.includes('quota') || msg.includes('5.4.5') || (responseCode === 421 && msg.includes('limit'))) {
    return { category: 'QUOTA_BLOCKED', retryable: false, statusCode: 429, userMessage: 'Email delivery is temporarily unavailable due to a sending limit. Please try again later or contact BLA support.' };
  }
  if (responseCode === 550 || responseCode === 553 || responseCode === 501) {
    return { category: 'RECIPIENT_ERROR', retryable: false, statusCode: 400, userMessage: 'Unable to deliver email to the provided address.' };
  }
  if (code === 'ETIMEDOUT' || code === 'ECONNRESET' || code === 'ECONNREFUSED' || responseCode === 421 || responseCode === 450 || responseCode === 451 || responseCode === 454) {
    return { category: 'TRANSIENT_ERROR', retryable: true, statusCode: 504, userMessage: "We couldn't send your verification email right now. Please try again after a few minutes." };
  }
  return { category: 'UNKNOWN_ERROR', retryable: false, statusCode: 502, userMessage: "We couldn't send your verification email right now. Please try again after a few minutes." };
}

function formatBlaEmailHtml(subject, html, text) {
  const raw = String(html || '').trim();
  if (raw && (raw.includes('max-width:5') || raw.includes('max-width: 5') || raw.includes('Barrownz Learning Academy</h2>'))) {
    return raw;
  }
  const body = raw || `<p style="margin:0;color:#334155;font-size:14px;line-height:1.6;">${escapeHtml(text || '').replace(/\n/g, '<br/>')}</p>`;
  return `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#f8fafc;border-radius:12px;border:1px solid #e2e8f0;">
      <div style="background:#ffffff;padding:28px;border-radius:10px;border:1px solid #e2e8f0;">
        <h2 style="margin:0 0 6px;color:#2E3192;font-size:20px;">Barrownz Learning Academy</h2>
        <p style="margin:0 0 18px;color:#64748b;font-size:12px;">${escapeHtml(subject || 'Official Notification')}</p>
        <div style="color:#1e293b;font-size:14px;line-height:1.6;">${body}</div>
        <hr style="border:none;border-top:1px solid #e2e8f0;margin:22px 0 14px;" />
        <p style="margin:0;color:#64748b;font-size:12px;">Barrownz Learning Academy • Lucknow</p>
      </div>
    </div>
  `;
}

export async function sendEmail({ to, toName, subject, text, html }, _transportOverride = null) {
  const recipient = String(to || '').trim();
  if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    const err = new Error('Invalid recipient email address.');
    err.statusCode = 400;
    throw err;
  }
  const formattedHtml = formatBlaEmailHtml(subject, html, text);

  const webhookUrl = (process.env.GMAIL_WEBHOOK_URL || '').trim();
  if (!_transportOverride && webhookUrl) {
    const fromName = (process.env.EMAIL_FROM_NAME || 'Barrownz Learning Academy').trim();
    const secret = (process.env.GMAIL_WEBHOOK_SECRET || '').trim();
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          secret,
          to: recipient,
          toName: toName || '',
          subject,
          text: text || '',
          html: formattedHtml,
          fromName,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `Webhook HTTP ${res.status}`);
      }
      emailHealth.lastSuccessAt = new Date().toISOString();
      return { delivered: true, provider: 'gmail-https', messageId: null };
    } catch (err) {
      console.error('[EMAIL_FAIL]', { provider: 'gmail-https', message: err?.message });
      emailHealth.lastFailureAt = new Date().toISOString();
      emailHealth.lastErrorCategory = 'TRANSIENT_ERROR';
      emailHealth.failedCount += 1;
      const safeErr = new Error("We couldn't send your verification email right now. Please try again after a few minutes.");
      safeErr.statusCode = 502;
      throw safeErr;
    }
  }

  const { fromName, fromAddress, port: primaryPort } = getGmailConfig();
  let transporter = _transportOverride || getTransporter();
  const mailOptions = {
    from: `"${fromName}" <${fromAddress}>`,
    to: toName ? `"${toName}" <${recipient}>` : recipient,
    subject,
    text,
    html,
  };

  let lastErr = null;
  let lastClass = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const info = await transporter.sendMail(mailOptions);
      emailHealth.lastSuccessAt = new Date().toISOString();
      return { delivered: true, provider: 'gmail', messageId: info?.messageId || null };
    } catch (err) {
      lastErr = err;
      lastClass = classifySmtpError(err);
      console.error('[EMAIL_FAIL]', { attempt: attempt + 1, category: lastClass.category, code: err?.code, message: err?.message });
      if (attempt < 2 && lastClass.retryable) {
        if (!_transportOverride && lastClass.category === 'TRANSIENT_ERROR') {
          const fallbackPort = primaryPort === 465 ? 587 : 465;
          transporter = getTransporter(fallbackPort);
        }
        const delayMs = 150 * Math.pow(2, attempt) + Math.floor(Math.random() * 50);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      break;
    }
  }

  emailHealth.lastFailureAt = new Date().toISOString();
  emailHealth.lastErrorCategory = lastClass?.category || 'UNKNOWN_ERROR';
  emailHealth.failedCount += 1;
  if (lastClass?.category === 'AUTH_ERROR') emailHealth.authErrorCount += 1;
  if (lastClass?.category === 'QUOTA_BLOCKED') emailHealth.quotaBlockedCount += 1;

  const safeErr = new Error(lastClass?.userMessage || "We couldn't send your verification email right now. Please try again after a few minutes.");
  safeErr.statusCode = lastClass?.statusCode || 502;
  safeErr.category = lastClass?.category || 'UNKNOWN_ERROR';
  throw safeErr;
}

function renderBlaEmailLayout({ heading, bodyHtml }) {
  return `
    <div style="background-color:#F4F7FC;padding:24px 12px;font-family:Segoe UI,Arial,sans-serif;color:#20243A;">
      <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border-radius:12px;overflow:hidden;border:1px solid #E2E8F0;">
        <div style="background-color:#2E3192;padding:20px 24px;text-align:center;">
          <div style="font-size:18px;font-weight:800;color:#FFFFFF;letter-spacing:0.5px;">BARROWNZ LEARNING ACADEMY</div>
          <div style="font-size:11px;color:#CBD5E1;margin-top:4px;">Educate • Innovate • Connect • Inspire</div>
        </div>
        <div style="padding:24px;">
          <h2 style="margin:0 0 14px;font-size:18px;color:#2E3192;">${escapeHtml(heading)}</h2>
          ${bodyHtml}
        </div>
        <div style="background:#F8FAFC;padding:14px 24px;border-top:1px solid #E2E8F0;text-align:center;font-size:11px;color:#64748B;">
          © ${new Date().getFullYear()} Barrownz Learning Academy. All rights reserved.<br/>
          <a href="https://barrownzlearning.com" style="color:#0071BC;text-decoration:none;">www.barrownz.com</a>
        </div>
      </div>
    </div>
  `;
}

export async function sendOtpEmail({ to, toName, otp, expiryMinutes = 10 }, transportOverride = null) {
  const safeName = escapeHtml(toName || 'Student');
  const html = renderBlaEmailLayout({
    heading: 'Verify Your Email Address',
    bodyHtml: `
      <p style="font-size:14px;line-height:1.6;">Hello ${safeName},</p>
      <p style="font-size:14px;line-height:1.6;">Use the 6-digit verification code below to verify your email:</p>
      <div style="background:#EEF6FC;border:1px solid #0071BC;border-radius:8px;padding:14px;text-align:center;margin:16px 0;">
        <span style="font-size:26px;font-weight:800;letter-spacing:6px;color:#2E3192;">${escapeHtml(otp)}</span>
      </div>
      <p style="font-size:12px;color:#64748B;">This code expires in ${expiryMinutes} minutes. Never share your OTP with anyone.</p>
    `,
  });
  const text = `Hello ${toName || 'Student'},\n\nYour BLA verification OTP is: ${otp}\nValid for ${expiryMinutes} minutes. Never share your OTP.`;
  return sendEmail({ to, toName, subject: 'Verify Your Email — Barrownz Learning Academy', text, html }, transportOverride);
}

export async function sendPasswordResetEmail({ to, toName, otp, expiryMinutes = 15 }, transportOverride = null) {
  const safeName = escapeHtml(toName || 'User');
  const html = renderBlaEmailLayout({
    heading: 'Password Reset Request',
    bodyHtml: `
      <p style="font-size:14px;line-height:1.6;">Hello ${safeName},</p>
      <p style="font-size:14px;line-height:1.6;">Use this 6-digit OTP to reset your password:</p>
      <div style="background:#EEF6FC;border:1px solid #0071BC;border-radius:8px;padding:14px;text-align:center;margin:16px 0;">
        <span style="font-size:26px;font-weight:800;letter-spacing:6px;color:#2E3192;">${escapeHtml(otp)}</span>
      </div>
      <p style="font-size:12px;color:#64748B;">Expires in ${expiryMinutes} minutes. If you did not request this reset, please ignore this email.</p>
    `,
  });
  const text = `Hello ${toName || 'User'},\n\nYour password reset OTP is: ${otp}\nExpires in ${expiryMinutes} minutes.`;
  return sendEmail({ to, toName, subject: 'Password Reset Request — BLA', text, html }, transportOverride);
}

export async function sendRegistrationConfirmationEmail({ to, toName, otrNumber, courseName, feeType = 'Registration Fee', paymentStatus, loginUrl }, transportOverride = null) {
  const html = renderBlaEmailLayout({
    heading: 'Registration Confirmed',
    bodyHtml: `
      <p style="font-size:14px;">Hello ${escapeHtml(toName || 'Student')},</p>
      <p style="font-size:14px;">Your registration is confirmed.</p>
      <p style="font-size:13px;"><strong>OTR Number:</strong> ${escapeHtml(otrNumber)}</p>
      ${courseName ? `<p style="font-size:13px;"><strong>Program:</strong> ${escapeHtml(courseName)}</p>` : ''}
      ${feeType ? `<p style="font-size:13px;"><strong>Fee Type:</strong> ${escapeHtml(feeType)}</p>` : ''}
      ${paymentStatus ? `<p style="font-size:13px;"><strong>Payment Status:</strong> ${escapeHtml(paymentStatus)}</p>` : ''}
      ${loginUrl ? `<p style="margin-top:16px;"><a href="${escapeHtml(loginUrl)}" style="background:#2E3192;color:#FFFFFF;padding:10px 18px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:700;">Open Student Portal</a></p>` : ''}
    `,
  });
  const text = `Hello ${toName || 'Student'},\n\nYour BLA registration is confirmed. OTR: ${otrNumber}`;
  return sendEmail({ to, toName, subject: 'Registration Confirmed — Barrownz Learning Academy', text, html }, transportOverride);
}

export async function sendAccountCreationEmail({ to, toName, roleName, loginUrl }, transportOverride = null) {
  const html = renderBlaEmailLayout({
    heading: 'Your BLA Account Is Ready',
    bodyHtml: `
      <p style="font-size:14px;">Hello ${escapeHtml(toName || 'User')},</p>
      <p style="font-size:14px;">An account has been created for you with role <strong>${escapeHtml(roleName)}</strong>.</p>
      ${loginUrl ? `<p style="margin-top:16px;"><a href="${escapeHtml(loginUrl)}" style="background:#0071BC;color:#FFFFFF;padding:10px 18px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:700;">Sign In to BLA</a></p>` : ''}
    `,
  });
  const text = `Hello ${toName || 'User'},\n\nYour BLA account (${roleName}) is ready. Sign in at: ${loginUrl || ''}`;
  return sendEmail({ to, toName, subject: 'Your BLA Account Is Ready', text, html }, transportOverride);
}

export async function sendCertificateEmail({ to, toName, certificateId, courseName, issueDate, verificationUrl }, transportOverride = null) {
  const html = renderBlaEmailLayout({
    heading: 'Certificate Issued',
    bodyHtml: `
      <p style="font-size:14px;">Congratulations ${escapeHtml(toName || 'Student')}!</p>
      <p style="font-size:13px;"><strong>Certificate ID:</strong> ${escapeHtml(certificateId)}</p>
      <p style="font-size:13px;"><strong>Course:</strong> ${escapeHtml(courseName)}</p>
      <p style="font-size:13px;"><strong>Issue Date:</strong> ${escapeHtml(issueDate)}</p>
      ${verificationUrl ? `<p style="margin-top:16px;"><a href="${escapeHtml(verificationUrl)}" style="background:#2E3192;color:#FFFFFF;padding:10px 18px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:700;">Verify Certificate</a></p>` : ''}
    `,
  });
  const text = `Congratulations ${toName || 'Student'}! Certificate ${certificateId} for ${courseName} has been issued.`;
  return sendEmail({ to, toName, subject: 'Certificate Issued — Barrownz Learning Academy', text, html }, transportOverride);
}

export async function sendAdminNotificationEmail({ to, eventTitle, details, timestamp, adminUrl }, transportOverride = null) {
  const html = renderBlaEmailLayout({
    heading: eventTitle || 'BLA Admin Notification',
    bodyHtml: `
      <p style="font-size:14px;">${escapeHtml(details || '')}</p>
      <p style="font-size:12px;color:#64748B;">Time: ${escapeHtml(timestamp || new Date().toISOString())}</p>
      ${adminUrl ? `<p style="margin-top:16px;"><a href="${escapeHtml(adminUrl)}" style="background:#2E3192;color:#FFFFFF;padding:10px 18px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:700;">Open Admin Panel</a></p>` : ''}
    `,
  });
  const text = `${eventTitle || 'Admin Notification'}\n${details || ''}\nTime: ${timestamp || new Date().toISOString()}`;
  return sendEmail({ to, subject: `[BLA Admin] ${eventTitle || 'Notification'}`, text, html }, transportOverride);
}

export async function sendSMS({ to, message }) {
  const providerUrl = (process.env.SMS_PROVIDER_URL || '').trim();
  const providerKey = (process.env.SMS_PROVIDER_API_KEY || '').trim();
  const senderId = (process.env.SMS_SENDER_ID || 'BLAACD').trim();

  if (!providerUrl || !providerKey) {
    throw configError(
      'SMS provider is not configured. Mobile verification remains PENDING.'
    );
  }

  const res = await fetch(providerUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${providerKey}`,
      'x-api-key': providerKey,
    },
    body: JSON.stringify({ to, senderId, message }),
  });

  if (!res.ok) {
    throw new Error(`SMS provider rejected request (${res.status})`);
  }

  return { delivered: true, provider: 'SMS_API' };
}

export async function sendOTRConfirmationEmail({
  to,
  studentName,
  otrNumber,
  mobile,
  registrationDate,
  mobileVerificationStatus = 'Pending',
  websiteUrl,
}) {
  const resolvedWebsiteUrl =
    websiteUrl ||
    process.env.PUBLIC_WEBSITE_URL ||
    (process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(',')[0].trim();
  const formattedDate =
    registrationDate instanceof Date
      ? registrationDate.toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })
      : String(registrationDate || '');

  const subject = 'Congratulations! Your BLA Registration Is Confirmed – OTR Number Generated';

  const text = [
    `Dear ${studentName},`,
    '',
    'Congratulations!',
    '',
    'We are delighted to inform you that your registration with Barrownz Learning Academy has been successfully completed.',
    '',
    'Your unique Online Training Registration (OTR) number has been generated.',
    '',
    'YOUR REGISTRATION DETAILS',
    '',
    `- Student Name: ${studentName}`,
    `- OTR Number: ${otrNumber}`,
    `- Registered Email: ${to}`,
    `- Mobile Number: ${mobile}`,
    `- Registration Date: ${formattedDate}`,
    '- Email Verification: Verified',
    `- Mobile Verification: ${mobileVerificationStatus}`,
    '',
    'IMPORTANT INFORMATION',
    '',
    'Please keep your OTR number safe. It is your unique registration reference and may be required when accessing your student profile and communicating with the academy.',
    '',
    'WELCOME TO BARROWNZ LEARNING ACADEMY!',
    '',
    'We wish you success in your learning journey.',
    '',
    'Regards,',
    '',
    'Admissions Team',
    'Barrownz Learning Academy',
    `Website: ${resolvedWebsiteUrl}`,
  ].join('\n');

  const safeName = escapeHtml(studentName);
  const safeOtr = escapeHtml(otrNumber);
  const safeEmail = escapeHtml(to);
  const safeMobile = escapeHtml(mobile);
  const safeDate = escapeHtml(formattedDate);
  const safeMobileStatus = escapeHtml(mobileVerificationStatus);
  const safeWebsite = escapeHtml(resolvedWebsiteUrl);

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background-color:#f4f7fc;font-family:Arial,Helvetica,sans-serif;color:#20243a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f4f7fc;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
          <tr>
            <td style="background-color:#2E3192;padding:24px 28px;text-align:left;">
              <p style="margin:0;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#bae6fd;font-weight:bold;">Barrownz Learning Academy</p>
              <h1 style="margin:6px 0 0;font-size:20px;line-height:1.3;color:#ffffff;">Congratulations! Registration Confirmed</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <p style="margin:0 0 12px;font-size:15px;line-height:1.6;">Dear <strong>${safeName}</strong>,</p>
              <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Congratulations! We are delighted to inform you that your registration with <strong>Barrownz Learning Academy</strong> has been successfully completed.</p>
              <p style="margin:0 0 20px;font-size:14px;line-height:1.6;">Your unique Online Training Registration (OTR) number has been generated.</p>

              <div style="background-color:#EEF6FC;border:2px solid #0071BC;border-radius:10px;padding:18px;text-align:center;margin:0 0 22px;">
                <p style="margin:0 0 6px;font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#0071BC;font-weight:bold;">Permanent OTR Number</p>
                <p style="margin:0;font-family:Courier New,monospace;font-size:24px;font-weight:bold;color:#2E3192;letter-spacing:2px;">${safeOtr}</p>
              </div>

              <h2 style="margin:0 0 10px;font-size:13px;text-transform:uppercase;letter-spacing:0.6px;color:#2E3192;">Your Registration Details</h2>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="8" style="border-collapse:collapse;font-size:13px;margin:0 0 22px;border:1px solid #e2e8f0;">
                <tr style="background-color:#f8fafc;"><td style="border-bottom:1px solid #e2e8f0;color:#64748b;width:42%;">Student Name</td><td style="border-bottom:1px solid #e2e8f0;font-weight:bold;">${safeName}</td></tr>
                <tr><td style="border-bottom:1px solid #e2e8f0;color:#64748b;">OTR Number</td><td style="border-bottom:1px solid #e2e8f0;font-family:monospace;font-weight:bold;color:#2E3192;">${safeOtr}</td></tr>
                <tr style="background-color:#f8fafc;"><td style="border-bottom:1px solid #e2e8f0;color:#64748b;">Registered Email</td><td style="border-bottom:1px solid #e2e8f0;">${safeEmail}</td></tr>
                <tr><td style="border-bottom:1px solid #e2e8f0;color:#64748b;">Mobile Number</td><td style="border-bottom:1px solid #e2e8f0;">${safeMobile}</td></tr>
                <tr style="background-color:#f8fafc;"><td style="border-bottom:1px solid #e2e8f0;color:#64748b;">Registration Date</td><td style="border-bottom:1px solid #e2e8f0;">${safeDate}</td></tr>
                <tr><td style="border-bottom:1px solid #e2e8f0;color:#64748b;">Email Verification</td><td style="border-bottom:1px solid #e2e8f0;color:#059669;font-weight:bold;">Verified</td></tr>
                <tr style="background-color:#f8fafc;"><td style="color:#64748b;">Mobile Verification</td><td style="font-weight:bold;color:#0071BC;">${safeMobileStatus}</td></tr>
              </table>

              <div style="background-color:#f8fafc;border-left:4px solid #0071BC;padding:12px 14px;margin:0 0 20px;font-size:13px;line-height:1.5;">
                <strong style="color:#2E3192;">Important Information:</strong> Please keep your OTR number safe. It is your unique registration reference and may be required when accessing your student profile and communicating with the academy.
              </div>

              <p style="margin:0 0 8px;font-size:14px;font-weight:bold;color:#2E3192;">WELCOME TO BARROWNZ LEARNING ACADEMY!</p>
              <p style="margin:0 0 18px;font-size:14px;line-height:1.6;">We wish you success in your learning journey.</p>
              <p style="margin:0;font-size:13px;line-height:1.6;color:#475569;">Regards,<br /><strong>Admissions Team</strong><br />Barrownz Learning Academy</p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 28px;text-align:center;font-size:12px;color:#64748b;">
              <strong>Barrownz Learning Academy</strong> &bull; <a href="${safeWebsite}" style="color:#0071BC;text-decoration:none;">${safeWebsite}</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

  return sendEmail({ to, toName: studentName, subject, text, html });
}

export async function sendStaffAccountEmail({ to, name, roleName }) {
  const websiteOrigin =
    process.env.PUBLIC_WEBSITE_URL ||
    (process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(',')[0].trim();
  const loginUrl = `${websiteOrigin}/login?mode=portal`;
  const roleLabel = roleName === 'ADMIN' ? 'Administrator' : 'Trainer / Faculty';

  const subject = `BLA Staff Account Created – ${roleLabel} Access`;
  const text = [
    `Dear ${name},`,
    '',
    `Your ${roleLabel} account at Barrownz Learning Academy (BLA) has been created and activated.`,
    '',
    `Registered Email: ${to}`,
    `Assigned Role: ${roleName}`,
    `Portal Login URL: ${loginUrl}`,
    '',
    'Please sign in using the BLA Login page with your registered email and the password provided by your administrator.',
    '',
    'Regards,',
    'Barrownz Learning Academy',
  ].join('\n');

  const safeName = escapeHtml(name);
  const safeEmail = escapeHtml(to);
  const safeRole = escapeHtml(roleLabel);
  const safeUrl = escapeHtml(loginUrl);

  const html = `
<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:24px 12px;background-color:#f4f7fc;font-family:Arial,Helvetica,sans-serif;color:#20243a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
    <tr>
      <td style="background:#2E3192;padding:22px 26px;color:#ffffff;">
        <p style="margin:0;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#bae6fd;font-weight:bold;">Barrownz Learning Academy</p>
        <h1 style="margin:6px 0 0;font-size:19px;">${safeRole} Account Activated</h1>
      </td>
    </tr>
    <tr>
      <td style="padding:26px;font-size:14px;line-height:1.6;">
        <p style="margin:0 0 12px;">Dear <strong>${safeName}</strong>,</p>
        <p style="margin:0 0 16px;">Your <strong>${safeRole}</strong> account has been created on the BLA ERP + LMS platform.</p>
        <div style="background:#EEF6FC;border:1px solid #0071BC;border-radius:8px;padding:14px;margin:0 0 20px;font-size:13px;">
          <p style="margin:4px 0;"><strong>Email:</strong> ${safeEmail}</p>
          <p style="margin:4px 0;"><strong>Role:</strong> ${safeRole}</p>
        </div>
        <p style="margin:0 0 18px;"><a href="${safeUrl}" style="display:inline-block;background:#2E3192;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:13px;">Open BLA Login</a></p>
        <p style="margin:0;font-size:12px;color:#64748b;">Sign in with your registered email and the password assigned by your administrator.</p>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

  return sendEmail({ to, toName: name, subject, text, html });
}
