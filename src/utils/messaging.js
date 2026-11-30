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

function getGmailConfig() {
  const provider = (process.env.EMAIL_PROVIDER || 'gmail').trim().toLowerCase();
  if (provider !== 'gmail') {
    throw configError(`Unsupported EMAIL_PROVIDER "${provider}". Configure EMAIL_PROVIDER=gmail.`);
  }

  const user = (process.env.GMAIL_USER || '').trim();
  const pass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '').trim();
  const fromName = (process.env.EMAIL_FROM_NAME || 'Barrownz Learning Academy').trim();

  if (!user || !pass) {
    throw configError(
      'Gmail SMTP is not configured. Set GMAIL_USER and GMAIL_APP_PASSWORD in backend/.env.'
    );
  }

  return { user, pass, fromName };
}

function getTransporter() {
  const { user, pass } = getGmailConfig();
  const key = `${user}:${pass.length}`;
  if (!cachedTransporter || cachedKey !== key) {
    cachedTransporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      requireTLS: true,
      auth: { user, pass },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
    cachedKey = key;
  }
  return cachedTransporter;
}

export async function verifyEmailTransport() {
  const transporter = getTransporter();
  await transporter.verify();
  return { ok: true, provider: 'gmail' };
}

function isTransientSmtpError(err) {
  const code = String(err?.code || '').toUpperCase();
  return code === 'ETIMEDOUT' || code === 'ECONNRESET' || code === 'ECONNREFUSED';
}

export async function sendEmail({ to, toName, subject, text, html }, _transportOverride = null) {
  const recipient = String(to || '').trim();
  if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    const err = new Error('Invalid recipient email address.');
    err.statusCode = 400;
    throw err;
  }

  const { user, fromName } = getGmailConfig();
  const transporter = _transportOverride || getTransporter();
  const mailOptions = {
    from: `"${fromName}" <${user}>`,
    to: toName ? `"${toName}" <${recipient}>` : recipient,
    subject,
    text,
    html,
  };

  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const info = await transporter.sendMail(mailOptions);
      return { delivered: true, provider: 'gmail', messageId: info?.messageId || null };
    } catch (err) {
      lastErr = err;
      if (attempt === 0 && isTransientSmtpError(err)) {
        continue;
      }
      break;
    }
  }

  const code = String(lastErr?.code || '').toUpperCase();
  if (code === 'ETIMEDOUT' || lastErr?.name === 'AbortError') {
    const timeoutErr = new Error('Email delivery timed out. Please try again.');
    timeoutErr.statusCode = 504;
    throw timeoutErr;
  }

  const safeErr = new Error('Unable to send email at this time. Please try again later.');
  safeErr.statusCode = 502;
  throw safeErr;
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
