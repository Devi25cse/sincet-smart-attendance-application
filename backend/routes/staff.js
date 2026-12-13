const express = require('express');
const { db } = require('../db/init');
const { verifyToken, requireRole } = require('../middleware/auth');
const {
  isWithinStaffWindow,
  isWithinStaffMorningWindow,
  todayDateString,
} = require('../utils/timeCheck');
const { verifyLocation } = require('../utils/geoCheck');
const { getHoliday } = require('../utils/holidays');
const { sendExcelReport, sendPdfReport } = require('../utils/reportExport');

const router = express.Router();

router.use(verifyToken, requireRole('staff'));

const VALID_TYPES = ['morning', 'afternoon'];
const VALID_STATUSES = ['PRESENT', 'ABSENT', 'OD'];
const OTP_TTL_SECONDS = parseInt(process.env.OTP_TTL_SECONDS, 10) || 60;

function getEffectiveDepartment(req, suppliedDepartment) {
  return req.user.class
    ? req.user.department
    : (suppliedDepartment || req.user.department);
}

function getClassKey(req) {
  return req.user.class || '';
}

function getLock(sessionDate, sessionType, department, classKey) {
  return db
    .prepare(
      'SELECT * FROM session_locks WHERE session_date = ? AND session_type = ? AND department = ? AND class = ?'
    )
    .get(sessionDate, sessionType, department, classKey);
}

/**
 * GET /api/staff/class/students
 */
router.get('/class/students', (req, res) => {
  const sessionDate = req.query.session_date || todayDateString();
  const sessionType = req.query.session_type;
  const department = getEffectiveDepartment(req, req.query.department);
  const classKey = getClassKey(req);

  if (!VALID_TYPES.includes(sessionType)) {
    return res.status(400).json({
      error: 'session_type must be morning or afternoon.',
    });
  }

  if (!department) {
    return res.status(400).json({
      error: 'department is required.',
    });
  }

  const isSdcDepartment = String(department).toLowerCase() === 'skill development cell';
  const studentParams = isSdcDepartment ? (classKey ? [classKey] : []) : (classKey ? [department, classKey] : [department]);

  const studentClause = isSdcDepartment
    ? (classKey ? 'is_elite = 1 AND class = ?' : 'is_elite = 1')
    : (classKey ? 'department = ? AND class = ?' : 'department = ?');

  const students = db
    .prepare(
      `SELECT id AS student_id, identifier, name, class
       FROM users
       WHERE role = 'student'
       AND is_active = 1
       AND ${studentClause}
       ORDER BY identifier ASC`
    )
    .all(...studentParams);

  const attendanceRows = db
    .prepare(
      `SELECT student_id, status, marked_by, marked_at
       FROM attendance
       WHERE session_date = ?
       AND session_type = ?
       AND student_id IN (
         SELECT id FROM users
         WHERE role = 'student' AND ${studentClause}
       )`
    )
    .all(sessionDate, sessionType, ...studentParams);

  const attendanceMap = new Map(
    attendanceRows.map((r) => [r.student_id, r])
  );

  const roster = students.map((s) => {
    const record = attendanceMap.get(s.student_id);

    return {
      studentId: s.student_id,
      identifier: s.identifier,
      name: s.name,
      class: s.class,
      status: record ? record.status : 'ABSENT',
      markedBy: record ? record.marked_by : null,
      markedAt: record ? record.marked_at : null,
    };
  });

  const lock = getLock(
    sessionDate,
    sessionType,
    department,
    classKey
  );

  const holiday = getHoliday(sessionDate);

  return res.json({
    sessionDate,
    sessionType,
    department,
    class: classKey || null,
    isLocked: !!(lock && lock.is_locked),
    withinTimeWindow: isWithinStaffWindow(sessionType),
    isHoliday: !!holiday,
    holidayName: holiday ? holiday.name : null,
    roster,
  });
});


/**
 * POST /api/staff/class/mark
 */
router.post('/class/mark', (req, res) => {
  const {
    session_date: sessionDate,
    session_type: sessionType,
    marks,
  } = req.body;

  const department = getEffectiveDepartment(
    req,
    req.body.department
  );

  const classKey = getClassKey(req);

  if (
    !sessionDate ||
    !VALID_TYPES.includes(sessionType) ||
    !department ||
    !Array.isArray(marks)
  ) {
    return res.status(400).json({
      error: 'session_date, session_type, department and marks[] are required.',
    });
  }

  if (sessionDate !== todayDateString()) {
    return res.status(403).json({
      error: 'Only today attendance can be marked.',
    });
  }

  if (!isWithinStaffWindow(sessionType)) {
    return res.status(403).json({
      error:
        sessionType === 'morning'
          ? 'Morning attendance is open only from 9:15 AM to 10:15 AM.'
          : 'Afternoon attendance is open only from 1:15 PM to 2:15 PM.',
    });
  }

  const holiday = getHoliday(sessionDate);

  if (holiday) {
    return res.status(403).json({
      error: `${sessionDate} is marked as a holiday (${holiday.name}).`,
    });
  }

  const lock = getLock(
    sessionDate,
    sessionType,
    department,
    classKey
  );

  if (lock && lock.is_locked) {
    return res.status(423).json({
      error: 'This session has already been submitted and is locked.',
    });
  }

  const isSdcDepartment = String(department).toLowerCase() === 'skill development cell';
  for (const m of marks) {
    if (isSdcDepartment) {
      const eligible = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'student' AND is_elite = 1").get(m.studentId);
      if (!eligible) return res.status(403).json({ error: 'Only Elite students can be marked in Skill Development Cell.' });
    }
    if (!VALID_STATUSES.includes(m.status)) {
      return res.status(400).json({
        error: `Invalid status "${m.status}" for student ${m.studentId}.`,
      });
    }
  }

  const now = new Date().toISOString();

  db.transaction((markList) => {
    for (const m of markList) {
      const existing = db
        .prepare(
          `SELECT id FROM attendance
           WHERE student_id = ?
           AND session_date = ?
           AND session_type = ?`
        )
        .get(m.studentId, sessionDate, sessionType);

      if (existing) {
        db.prepare(
          `UPDATE attendance
           SET status = ?, marked_by = ?, marked_at = ?
           WHERE id = ?`
        ).run(
          m.status,
          req.user.identifier,
          now,
          existing.id
        );
      } else {
        db.prepare(
          `INSERT INTO attendance
           (student_id, session_date, session_type, status, marked_by, marked_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(
          m.studentId,
          sessionDate,
          sessionType,
          m.status,
          req.user.identifier,
          now
        );
      }
    }
  })(marks);

  return res.json({
    message: 'Attendance updated successfully.',
  });
});


/**
 * POST /api/staff/class/submit
 */
router.post('/class/submit', (req, res) => {
  const {
    session_date: sessionDate,
    session_type: sessionType,
  } = req.body;

  const department = getEffectiveDepartment(
    req,
    req.body.department
  );

  const classKey = getClassKey(req);

  if (
    !sessionDate ||
    !VALID_TYPES.includes(sessionType) ||
    !department
  ) {
    return res.status(400).json({
      error: 'session_date, session_type and department are required.',
    });
  }

  if (sessionDate !== todayDateString()) {
    return res.status(403).json({
      error: "Only today's attendance session can be submitted.",
    });
  }

  if (!isWithinStaffWindow(sessionType)) {
    return res.status(403).json({
      error:
        sessionType === 'morning'
          ? 'Morning attendance can be submitted only from 9:15 AM to 10:15 AM.'
          : 'Afternoon attendance can be submitted only from 1:15 PM to 2:15 PM.',
    });
  }

  const holidayCheck = getHoliday(sessionDate);

  if (holidayCheck) {
    return res.status(403).json({
      error: `${sessionDate} is marked as a holiday (${holidayCheck.name}).`,
    });
  }

  const existingLock = getLock(
    sessionDate,
    sessionType,
    department,
    classKey
  );

  if (existingLock && existingLock.is_locked) {
    return res.status(423).json({
      error: 'This session has already been submitted and is locked.',
    });
  }

  const now = new Date().toISOString();

  if (existingLock) {
    db.prepare(
      `UPDATE session_locks
       SET is_locked = 1, locked_by = ?, locked_at = ?
       WHERE id = ?`
    ).run(
      req.user.identifier,
      now,
      existingLock.id
    );
  } else {
    db.prepare(
      `INSERT INTO session_locks
       (session_date, session_type, department, class,
        is_locked, locked_by, locked_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    ).run(
      sessionDate,
      sessionType,
      department,
      classKey,
      req.user.identifier,
      now
    );
  }

  return res.json({
    message: 'Attendance submitted and locked permanently for this session.',
  });
});


/**
 * GET /api/staff/class/summary
 */
router.get('/class/summary', (req, res) => {
  const department = getEffectiveDepartment(
    req,
    req.query.department
  );

  const classKey = getClassKey(req);

  if (!department) {
    return res.status(400).json({
      error: 'department is required.',
    });
  }

  const params = classKey
    ? [department, classKey]
    : [department];

  const clause = classKey
    ? 'u.department = ? AND u.class = ?'
    : 'u.department = ?';

  const rows = db
    .prepare(
      `SELECT u.identifier, u.name, u.class,
              COUNT(a.id) AS totalSessions,
              COALESCE(
                SUM(
                  CASE
                    WHEN a.status IN ('PRESENT','OD') THEN 1
                    ELSE 0
                  END
                ), 0
              ) AS attended
       FROM users u
       LEFT JOIN attendance a ON a.student_id = u.id
       WHERE u.role = 'student'
       AND u.is_active = 1
       AND ${clause}
       GROUP BY u.id
       ORDER BY u.identifier`
    )
    .all(...params)
    .map((r) => ({
      ...r,
      percentage:
        r.totalSessions > 0
          ? Math.round((r.attended / r.totalSessions) * 1000) / 10
          : 0,
    }));

  return res.json({
    department,
    students: rows,
  });
});


/**
 * POST /api/staff/class-code/generate
 */
router.post('/class-code/generate', (req, res) => {
  const {
    session_date: sessionDate,
    session_type: sessionType,
  } = req.body;

  const department = getEffectiveDepartment(
    req,
    req.body.department
  );

  const classKey = getClassKey(req);

  if (
    !sessionDate ||
    !VALID_TYPES.includes(sessionType) ||
    !department
  ) {
    return res.status(400).json({
      error: 'session_date, session_type and department are required.',
    });
  }

  if (sessionDate !== todayDateString()) {
    return res.status(403).json({
      error: 'Attendance codes can be generated only for today.',
    });
  }

  if (!isWithinStaffWindow(sessionType)) {
    return res.status(403).json({
      error:
        sessionType === 'morning'
          ? 'Morning attendance is open only from 9:15 AM to 10:15 AM.'
          : 'Afternoon attendance is open only from 1:15 PM to 2:15 PM.',
    });
  }

  const holidayGen = getHoliday(sessionDate);

  if (holidayGen) {
    return res.status(403).json({
      error: `${sessionDate} is marked as a holiday (${holidayGen.name}).`,
    });
  }

  const lock = getLock(
    sessionDate,
    sessionType,
    department,
    classKey
  );

  if (lock && lock.is_locked) {
    return res.status(423).json({
      error: 'This session has already been submitted and is locked.',
    });
  }

  const loc = verifyLocation(req, department);

  if (!loc.ok) {
    return res.status(loc.status).json({
      error: loc.error,
      ...(loc.extra || {}),
    });
  }

  const ttlMinutes =
    parseInt(process.env.CLASS_CODE_TTL_MINUTES, 10) || 5;

  const code = String(
    Math.floor(100000 + Math.random() * 900000)
  );

  const expiresAt = new Date(
    Date.now() + ttlMinutes * 60 * 1000
  ).toISOString();

  const classForRow = classKey || null;

  db.prepare(
    `DELETE FROM class_codes
     WHERE department = ?
     AND session_date = ?
     AND session_type = ?
     AND (class IS ? OR class = ?)`
  ).run(
    department,
    sessionDate,
    sessionType,
    classForRow,
    classKey
  );

  db.prepare(
    `INSERT INTO class_codes
     (department, class, session_date, session_type,
      code, expires_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    department,
    classForRow,
    sessionDate,
    sessionType,
    code,
    expiresAt,
    req.user.identifier
  );

  return res.json({
    code,
    expiresAt,
    ttlMinutes,
  });
});


/**
 * GET /api/staff/class-code/status
 */
router.get('/class-code/status', (req, res) => {
  const {
    session_date: sessionDate,
    session_type: sessionType,
  } = req.query;

  const department = getEffectiveDepartment(
    req,
    req.query.department
  );

  const classKey = getClassKey(req);

  if (
    !sessionDate ||
    !VALID_TYPES.includes(sessionType) ||
    !department
  ) {
    return res.status(400).json({
      error: 'session_date, session_type and department are required.',
    });
  }

  const classForRow = classKey || null;

  const row = db
    .prepare(
      `SELECT code, expires_at
       FROM class_codes
       WHERE department = ?
       AND session_date = ?
       AND session_type = ?
       AND (class IS ? OR class = ?)
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(
      department,
      sessionDate,
      sessionType,
      classForRow,
      classKey
    );

  if (
    !row ||
    new Date(row.expires_at).getTime() < Date.now()
  ) {
    return res.json({
      active: false,
    });
  }

  return res.json({
    active: true,
    code: row.code,
    expiresAt: row.expires_at,
  });
});


/**
 * Shared staff report query.
 */
function fetchStaffReportRows(
  department,
  classKey,
  start,
  end
) {
  const params = classKey
    ? [department, classKey, start, end]
    : [department, start, end];

  const clause = classKey
    ? 'u.department = ? AND u.class = ?'
    : 'u.department = ?';

  return db
    .prepare(
      `SELECT u.identifier AS student_id,
              u.name AS student_name,
              u.department,
              u.year,
              u.class,
              a.session_date,
              a.session_type,
              a.status,
              a.marked_by,
              a.marked_at
       FROM attendance a
       JOIN users u ON u.id = a.student_id
       WHERE ${clause}
       AND a.session_date BETWEEN ? AND ?
       ORDER BY a.session_date ASC,
                a.session_type ASC,
                u.identifier ASC`
    )
    .all(...params);
}


/**
 * GET /api/staff/report
 */
router.get('/report', (req, res) => {
  const { start, end } = req.query;

  if (!start || !end) {
    return res.status(400).json({
      error: 'start and end query params are required.',
    });
  }

  const rows = fetchStaffReportRows(
    req.user.department,
    getClassKey(req),
    start,
    end
  );

  const summary = rows.reduce(
    (acc, r) => {
      acc[r.status] = (acc[r.status] || 0) + 1;
      return acc;
    },
    {
      PRESENT: 0,
      ABSENT: 0,
      OD: 0,
    }
  );

  return res.json({
    rows,
    summary,
    count: rows.length,
  });
});


/**
 * GET /api/staff/report/export
 */
router.get('/report/export', async (req, res) => {
  const { start, end, format } = req.query;

  if (!start || !end) {
    return res.status(400).json({
      error: 'start and end query params are required.',
    });
  }

  const rows = fetchStaffReportRows(
    req.user.department,
    getClassKey(req),
    start,
    end
  );

  const label = req.user.class || req.user.department;

  const filename =
    `attendance_${label}_${start}_to_${end}`;

  const title =
    `Attendance Report - ${label} (${start} to ${end})`;

  if ((format || 'xlsx').toLowerCase() === 'pdf') {
    return sendPdfReport(res, {
      rows,
      title,
      filename,
    });
  }

  return sendExcelReport(res, {
    rows,
    title,
    filename,
  });
});


// ---------- Staff's own attendance ----------

/**
 * GET /api/staff/attendance/status
 */
router.get('/attendance/status', (req, res) => {
  const date = todayDateString();

  const record = db
    .prepare(
      `SELECT status, marked_by, marked_at
       FROM staff_attendance
       WHERE staff_id = ? AND session_date = ?`
    )
    .get(req.user.id, date);

  const withinTimeWindow = isWithinStaffMorningWindow();
  const status = record ? record.status : 'ABSENT';

  const venueCount = db
    .prepare(
      'SELECT COUNT(*) AS c FROM venues WHERE latitude IS NOT NULL'
    )
    .get().c;

  const holiday = getHoliday(date);

  return res.json({
    date,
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
 * POST /api/staff/attendance/checkin/otp/request
 */
router.post('/attendance/checkin/otp/request', (req, res) => {
  const date = todayDateString();

  if (!isWithinStaffMorningWindow()) {
    return res.status(403).json({
      error: 'Staff self-check-in is open only from 9:15 AM to 10:15 AM.',
    });
  }

  const staffHoliday = getHoliday(date);

  if (staffHoliday) {
    return res.status(403).json({
      error: `Today is a holiday (${staffHoliday.name}). Attendance is not being taken.`,
    });
  }

  const loc = verifyLocation(req, req.user.department);

  if (!loc.ok) {
    return res.status(loc.status).json({
      error: loc.error,
      ...(loc.extra || {}),
    });
  }

  const existing = db
    .prepare(
      `SELECT status
       FROM staff_attendance
       WHERE staff_id = ? AND session_date = ?`
    )
    .get(req.user.id, date);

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

  db.prepare(
    `DELETE FROM otp_codes
     WHERE student_id = ?
     AND session_date = ?
     AND verified = 0`
  ).run(req.user.id, date);

  db.prepare(
    `INSERT INTO otp_codes
     (student_id, session_date, code, expires_at)
     VALUES (?, ?, ?, ?)`
  ).run(
    req.user.id,
    date,
    code,
    expiresAt
  );

  return res.json({
    message: 'OTP generated. Enter it within 60 seconds to confirm your attendance.',
    otp: code,
    expiresAt,
    ttlSeconds: OTP_TTL_SECONDS,
  });
});


/**
 * POST /api/staff/attendance/checkin/otp/verify
 */
router.post('/attendance/checkin/otp/verify', (req, res) => {
  const { code } = req.body;
  const date = todayDateString();

  if (!code) {
    return res.status(400).json({
      error: 'OTP code is required.',
    });
  }

  if (!isWithinStaffMorningWindow()) {
    return res.status(403).json({
      error: 'Staff morning self-check-in is open only from 9:15 AM to 10:15 AM.',
    });
  }

  const staffVerifyHoliday = getHoliday(date);

  if (staffVerifyHoliday) {
    return res.status(403).json({
      error: `Today is a holiday (${staffVerifyHoliday.name}).`,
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
         FROM staff_attendance
         WHERE staff_id = ? AND session_date = ?`
      )
      .get(req.user.id, date);

    if (existing) {
      db.prepare(
        `UPDATE staff_attendance
         SET status = ?, marked_by = ?, marked_at = ?
         WHERE id = ?`
      ).run(
        'PRESENT',
        'SELF',
        now,
        existing.id
      );
    } else {
      db.prepare(
        `INSERT INTO staff_attendance
         (staff_id, session_date, status, marked_by, marked_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(
        req.user.id,
        date,
        'PRESENT',
        'SELF',
        now
      );
    }
  })();

  return res.json({
    message: 'Attendance marked PRESENT successfully.',
    status: 'PRESENT',
  });
});


/**
 * GET /api/staff/attendance/history
 */
router.get('/attendance/history', (req, res) => {
  const rows = db
    .prepare(
      `SELECT session_date, status, marked_by, marked_at
       FROM staff_attendance
       WHERE staff_id = ?
       ORDER BY session_date DESC`
    )
    .all(req.user.id);

  return res.json({
    history: rows,
  });
});


module.exports = router;