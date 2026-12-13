const express = require('express');
const { db } = require('../db/init');
const { verifyToken, requireRole } = require('../middleware/auth');

const {
  isBeforeStudentCheckinDeadline,
  isWithinStaffWindow,
  todayDateString,
} = require('../utils/timeCheck');

const { verifyLocation } = require('../utils/geoCheck');
const { getHoliday } = require('../utils/holidays');

const router = express.Router();

router.use(verifyToken, requireRole('student'));

const OTP_TTL_SECONDS = parseInt(process.env.OTP_TTL_SECONDS, 10) || 60;

// Student OTP self-check-in is for morning only.
const SESSION_TYPE = 'morning';

/**
 * GET /api/student/status
 * Current attendance status for today's morning session.
 */
router.get('/status', (req, res) => {
  const date = req.query.date || todayDateString();

  const record = db
    .prepare(
      `SELECT status, marked_by, marked_at
       FROM attendance
       WHERE student_id = ?
       AND session_date = ?
       AND session_type = ?`
    )
    .get(req.user.id, date, SESSION_TYPE);

  const withinTimeWindow =
    date === todayDateString() && isBeforeStudentCheckinDeadline();

  const status = record ? record.status : 'ABSENT';

  const venueCount = db
    .prepare('SELECT COUNT(*) AS c FROM venues WHERE latitude IS NOT NULL')
    .get().c;

  const holiday = getHoliday(date);

  const studentFlags = db.prepare('SELECT is_elite FROM users WHERE id = ?').get(req.user.id);

  return res.json({
    date,
    sessionType: SESSION_TYPE,
    isElite: !!(studentFlags && studentFlags.is_elite),
    status,
    markedBy: record ? record.marked_by : null,
    markedAt: record ? record.marked_at : null,

    canCheckIn:
      withinTimeWindow &&
      status !== 'PRESENT' &&
      venueCount > 0 &&
      !holiday,

    withinTimeWindow,
    venueCount,
    isHoliday: !!holiday,
    holidayName: holiday ? holiday.name : null,
  });
});


/**
 * POST /api/student/checkin/otp/request
 * Morning OTP request.
 */
router.post('/checkin/otp/request', (req, res) => {
  const date = todayDateString();

  // Check morning attendance time.
  if (!isBeforeStudentCheckinDeadline()) {
    return res.status(403).json({
      error: 'Morning attendance is open only from 9:15 AM to 10:15 AM.',
    });
  }

  const holiday = getHoliday(date);

  if (holiday) {
    return res.status(403).json({
      error: `Today is a holiday (${holiday.name}). Attendance is not being taken.`,
    });
  }

  // Verify GPS and campus Wi-Fi.
  const requestedDepartment = String(req.body.attendanceDepartment || req.user.department || '').trim();
  const student = db.prepare("SELECT department, is_elite FROM users WHERE id = ? AND role = 'student'").get(req.user.id);
  const isSdc = requestedDepartment.toLowerCase() === 'skill development cell';
  if (!student || (isSdc && !student.is_elite) || (!isSdc && requestedDepartment !== student.department)) {
    return res.status(403).json({ error: 'You are not permitted to mark attendance for this department.' });
  }
  const loc = verifyLocation(req, requestedDepartment);

  if (!loc.ok) {
    return res.status(loc.status).json({
      error: loc.error,
      ...(loc.extra || {}),
    });
  }

  const existing = db
    .prepare(
      `SELECT status FROM attendance
       WHERE student_id = ?
       AND session_date = ?
       AND session_type = ?`
    )
    .get(req.user.id, date, SESSION_TYPE);

  if (existing && existing.status === 'PRESENT') {
    return res.status(400).json({
      error: 'You are already marked present for today.',
    });
  }

  const code = String(
    Math.floor(100000 + Math.random() * 900000)
  );

  const expiresAt = new Date(
    Date.now() + OTP_TTL_SECONDS * 1000
  ).toISOString();

  // Delete previous unverified OTPs.
  db.prepare(
    `DELETE FROM otp_codes
     WHERE student_id = ?
     AND session_date = ?
     AND verified = 0`
  ).run(req.user.id, date);

  // Generate new OTP.
  db.prepare(
    `INSERT INTO otp_codes
     (student_id, session_date, code, expires_at, attendance_department)
     VALUES (?, ?, ?, ?, ?)`
  ).run(req.user.id, date, code, expiresAt, requestedDepartment);

  return res.json({
    message: 'OTP generated. Enter it within 60 seconds.',
    otp: code,
    expiresAt,
    ttlSeconds: OTP_TTL_SECONDS,
  });
});


/**
 * POST /api/student/checkin/otp/verify
 * Body: { code }
 */
router.post('/checkin/otp/verify', (req, res) => {
  const { code } = req.body;
  const date = todayDateString();

  if (!code) {
    return res.status(400).json({
      error: 'OTP code is required.',
    });
  }

  // Check morning time again during verification.
  if (!isBeforeStudentCheckinDeadline()) {
    return res.status(403).json({
      error: 'Morning attendance window has closed.',
    });
  }

  const holiday = getHoliday(date);

  if (holiday) {
    return res.status(403).json({
      error: `Today is a holiday (${holiday.name}).`,
    });
  }

  const otpRow = db
    .prepare(
      `SELECT *
       FROM otp_codes
       WHERE student_id = ?
       AND session_date = ?
       AND verified = 0
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(req.user.id, date);

  if (!otpRow) {
    return res.status(400).json({
      error: 'No active OTP found. Please request a new one.',
    });
  }

  if (new Date(otpRow.expires_at).getTime() < Date.now()) {
    return res.status(400).json({
      error: 'OTP has expired. Please request a new one.',
    });
  }

  if (otpRow.code !== String(code).trim()) {
    return res.status(400).json({
      error: 'Incorrect OTP code.',
    });
  }

  const now = new Date().toISOString();

  db.transaction(() => {
    db.prepare(
      'UPDATE otp_codes SET verified = 1 WHERE id = ?'
    ).run(otpRow.id);

    const existing = db
      .prepare(
        `SELECT id
         FROM attendance
         WHERE student_id = ?
         AND session_date = ?
         AND session_type = ?`
      )
      .get(req.user.id, date, SESSION_TYPE);

    if (existing) {
      db.prepare(
        `UPDATE attendance
         SET status = ?, marked_by = ?, marked_at = ?
         WHERE id = ?`
      ).run('PRESENT', 'SELF', now, existing.id);
    } else {
      db.prepare(
        `INSERT INTO attendance
         (student_id, session_date, session_type, status, marked_by, marked_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        req.user.id,
        date,
        SESSION_TYPE,
        'PRESENT',
        'SELF',
        now
      );
    }
  })();

  return res.json({
    message: 'Morning attendance marked PRESENT successfully.',
    status: 'PRESENT',
    attendanceDepartment: otpRow.attendance_department || req.user.department,
    syncedToDepartment: req.user.department,
  });
});


/**
 * GET /api/student/history
 * Full attendance history.
 */
router.get('/history', (req, res) => {
  const rows = db
    .prepare(
      `SELECT session_date, session_type, status, marked_by, marked_at
       FROM attendance
       WHERE student_id = ?
       ORDER BY session_date DESC, session_type ASC`
    )
    .all(req.user.id);

  return res.json({
    history: rows,
  });
});


/**
 * GET /api/student/summary
 * Overall attendance percentage.
 */
router.get('/summary', (req, res) => {
  const rows = db
    .prepare(
      'SELECT status FROM attendance WHERE student_id = ?'
    )
    .all(req.user.id);

  const total = rows.length;

  const present = rows.filter(
    (r) => r.status === 'PRESENT'
  ).length;

  const od = rows.filter(
    (r) => r.status === 'OD'
  ).length;

  const absent = rows.filter(
    (r) => r.status === 'ABSENT'
  ).length;

  const attended = present + od;

  const percentage =
    total > 0
      ? Math.round((attended / total) * 1000) / 10
      : 0;

  return res.json({
    totalSessions: total,
    present,
    absent,
    od,
    attended,
    percentage,
  });
});


/**
 * POST /api/student/checkin/class-code
 *
 * Body:
 * {
 *   code,
 *   latitude,
 *   longitude,
 *   accuracy
 * }
 *
 * Morning and afternoon attendance through staff class code.
 */
router.post('/checkin/class-code', (req, res) => {
  const { code } = req.body;

  if (!code) {
    return res.status(400).json({
      error: 'Enter the code your staff announced.',
    });
  }

  // Verify GPS and campus Wi-Fi.
  const loc = verifyLocation(req, req.user.department);

  if (!loc.ok) {
    return res.status(loc.status).json({
      error: loc.error,
      ...(loc.extra || {}),
    });
  }

  const row = db
    .prepare(
      `SELECT *
       FROM class_codes
       WHERE department = ?
       AND code = ?
       AND expires_at > ?
       AND (class IS NULL OR class = ?)
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(
      req.user.department,
      String(code).trim(),
      new Date().toISOString(),
      req.user.class || ''
    );

  if (!row) {
    return res.status(400).json({
      error: 'That code is incorrect or has expired. Ask your staff for the current code.',
    });
  }

  // Attendance codes are valid only for today's session.
  const today = todayDateString();

  if (row.session_date !== today) {
    return res.status(403).json({
      error: 'This attendance code is not valid for today.',
    });
  }

  // Check the correct session time.
  if (!isWithinStaffWindow(row.session_type)) {
    if (row.session_type === 'morning') {
      return res.status(403).json({
        error: 'Morning attendance is open only from 9:15 AM to 10:15 AM.',
      });
    }

    if (row.session_type === 'afternoon') {
      return res.status(403).json({
        error: 'Afternoon attendance is open only from 1:15 PM to 2:15 PM.',
      });
    }

    return res.status(403).json({
      error: 'Invalid attendance session.',
    });
  }

  const holiday = getHoliday(row.session_date);

  if (holiday) {
    return res.status(403).json({
      error: `${row.session_date} is a holiday (${holiday.name}).`,
    });
  }

  // Check whether staff has locked this session.
  const lockClassKey = row.class || '';

  const lock = db
    .prepare(
      `SELECT is_locked
       FROM session_locks
       WHERE session_date = ?
       AND session_type = ?
       AND department = ?
       AND class = ?`
    )
    .get(
      row.session_date,
      row.session_type,
      row.department,
      lockClassKey
    );

  if (lock && lock.is_locked) {
    return res.status(423).json({
      error: 'This session has already been submitted and locked by your staff.',
    });
  }

  const now = new Date().toISOString();

  const existing = db
    .prepare(
      `SELECT id, status
       FROM attendance
       WHERE student_id = ?
       AND session_date = ?
       AND session_type = ?`
    )
    .get(
      req.user.id,
      row.session_date,
      row.session_type
    );

  if (existing) {
    db.prepare(
      `UPDATE attendance
       SET status = ?, marked_by = ?, marked_at = ?
       WHERE id = ?`
    ).run(
      'PRESENT',
      'CLASS_CODE',
      now,
      existing.id
    );
  } else {
    db.prepare(
      `INSERT INTO attendance
       (student_id, session_date, session_type, status, marked_by, marked_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      req.user.id,
      row.session_date,
      row.session_type,
      'PRESENT',
      'CLASS_CODE',
      now
    );
  }

  return res.json({
    message: `Marked PRESENT for the ${row.session_type} session.`,
    sessionDate: row.session_date,
    sessionType: row.session_type,
  });
});


module.exports = router;