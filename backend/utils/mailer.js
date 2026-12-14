const nodemailer = require('nodemailer');

function isConfigured() {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getTransporter() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT, 10) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}

/**
 * Emails each student in `students` (each needs .email, .name, .percentage)
 * who has an email on file. Returns { configured, sent, skippedNoEmail, failed }.
 * If SMTP isn't configured in .env, does nothing and says so clearly rather
 * than silently failing or crashing the request.
 */
async function sendLowAttendanceEmails(students, threshold) {
  if (!isConfigured()) {
    return {
      configured: false,
      message: 'Email is not configured yet. Add SMTP_HOST, SMTP_USER and SMTP_PASS to backend/.env to enable this.',
      sent: 0,
      skippedNoEmail: students.length,
      failed: 0,
      candidates: students.length,
    };
  }

  const transporter = getTransporter();
  const fromAddress = process.env.SMTP_FROM || process.env.SMTP_USER;

  let sent = 0;
  let skippedNoEmail = 0;
  let failed = 0;

  for (const s of students) {
    if (!s.email) {
      skippedNoEmail += 1;
      continue;
    }
    try {
      // eslint-disable-next-line no-await-in-loop
      await transporter.sendMail({
        from: fromAddress,
        to: s.email,
        subject: 'Low Attendance Alert - SINCET Smart Attendance',
        text:
          `Dear ${s.name},\n\n` +
          `Your current attendance is ${s.percentage}%, which is below the required minimum of ${threshold}%.\n` +
          `Please contact your department office if you have any questions.\n\n` +
          `- SINCET Smart Attendance App`,
      });
      sent += 1;
    } catch (err) {
      failed += 1;
    }
  }

  return { configured: true, sent, skippedNoEmail, failed, candidates: students.length };
}

module.exports = { sendLowAttendanceEmails, isConfigured };
