const express = require('express');
const pool = require('../db/postgres');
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
const SESSION_TYPE = 'morning';


/**
 * GET /api/student/status
 */
router.get('/status', async (req, res) => {
  try {
    const date = req.query.date || todayDateString();

    const [attendanceResult, venueResult, studentResult] = await Promise.all([
      pool.query(
        `SELECT status, marked_by, marked_at
         FROM attendance
         WHERE student_id = $1
         AND session_date = $2
         AND session_type = $3`,
        [req.user.id, date, SESSION_TYPE]
      ),

      pool.query(
        'SELECT COUNT(*) AS c FROM venues WHERE latitude IS NOT NULL'
      ),

      pool.query(
        'SELECT is_elite FROM users WHERE id = $1',
        [req.user.id]
      ),
    ]);

    const record = attendanceResult.rows[0];
    const venueCount = Number(venueResult.rows[0].c);
    const studentFlags = studentResult.rows[0];

    const withinTimeWindow =
      date === todayDateString() && isBeforeStudentCheckinDeadline();

    const status = record ? record.status : 'ABSENT';

    const holiday = await getHoliday(date);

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

  } catch (err) {
    console.error('Student status error:', err);
    return res.status(500).json({ error: 'Failed to load attendance status.' });
  }
});


/**
 * POST /api/student/checkin/otp/request
 */
router.post('/checkin/otp/request', async (req, res) => {
  try {
    const date = todayDateString();

    if (!isBeforeStudentCheckinDeadline()) {
      return res.status(403).json({
        error: 'Morning attendance is open only from 9:15 AM to 10:15 AM.',
      });
    }

    const holiday = await getHoliday(date);

    if (holiday) {
      return res.status(403).json({
        error: `Today is a holiday (${holiday.name}). Attendance is not being taken.`,
      });
    }

    const requestedDepartment = String(
      req.body.attendanceDepartment || req.user.department || ''
    ).trim();

    const studentResult = await pool.query(
      `SELECT department, is_elite
       FROM users
       WHERE id = $1 AND role = 'student'`,
      [req.user.id]
    );

    const student = studentResult.rows[0];

    const isSdc =
      requestedDepartment.toLowerCase() === 'skill development cell';

    if (
      !student ||
      (isSdc && !student.is_elite) ||
      (!isSdc && requestedDepartment !== student.department)
    ) {
      return res.status(403).json({
        error: 'You are not permitted to mark attendance for this department.',
      });
    }

    const loc = await verifyLocation(req, requestedDepartment);

    if (!loc.ok) {
      return res.status(loc.status).json({
        error: loc.error,
        ...(loc.extra || {}),
      });
    }

    const existing = await pool.query(
      `SELECT status
       FROM attendance
       WHERE student_id = $1
       AND session_date = $2
       AND session_type = $3`,
      [req.user.id, date, SESSION_TYPE]
    );

    if (existing.rows[0]?.status === 'PRESENT') {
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

    await pool.query(
      `DELETE FROM otp_codes
       WHERE student_id = $1
       AND session_date = $2
       AND verified = 0`,
      [req.user.id, date]
    );

    await pool.query(
      `INSERT INTO otp_codes
       (student_id, session_date, code, expires_at, attendance_department)
       VALUES ($1, $2, $3, $4, $5)`,
      [req.user.id, date, code, expiresAt, requestedDepartment]
    );

    return res.json({
      message: 'OTP generated. Enter it within the allowed time.',
      otp: code,
      expiresAt,
      ttlSeconds: OTP_TTL_SECONDS,
    });

  } catch (err) {
    console.error('Student OTP request error:', err);
    return res.status(500).json({ error: 'Failed to generate OTP.' });
  }
});


/**
 * POST /api/student/checkin/otp/verify
 */
router.post('/checkin/otp/verify', async (req, res) => {
  const client = await pool.connect();

  try {
    const { code } = req.body;
    const date = todayDateString();

    if (!code) {
      return res.status(400).json({
        error: 'OTP code is required.',
      });
    }

    if (!isBeforeStudentCheckinDeadline()) {
      return res.status(403).json({
        error: 'Morning attendance window has closed.',
      });
    }

    const holiday = await getHoliday(date);

    if (holiday) {
      return res.status(403).json({
        error: `Today is a holiday (${holiday.name}).`,
      });
    }

    await client.query('BEGIN');

    const otpResult = await client.query(
      `SELECT *
       FROM otp_codes
       WHERE student_id = $1
       AND session_date = $2
       AND verified = 0
       ORDER BY id DESC
       LIMIT 1
       FOR UPDATE`,
      [req.user.id, date]
    );

    const otpRow = otpResult.rows[0];

    if (!otpRow) {
      await client.query('ROLLBACK');

      return res.status(400).json({
        error: 'No active OTP found. Please request a new one.',
      });
    }

    if (new Date(otpRow.expires_at).getTime() < Date.now()) {
      await client.query('ROLLBACK');

      return res.status(400).json({
        error: 'OTP has expired. Please request a new one.',
      });
    }

    if (otpRow.code !== String(code).trim()) {
      await client.query('ROLLBACK');

      return res.status(400).json({
        error: 'Incorrect OTP code.',
      });
    }

    const now = new Date().toISOString();

    await client.query(
      `UPDATE otp_codes
       SET verified = 1
       WHERE id = $1`,
      [otpRow.id]
    );

    await client.query(
      `INSERT INTO attendance
       (student_id, session_date, session_type, status, marked_by, marked_at)
       VALUES ($1, $2, $3, 'PRESENT', 'SELF', $4)
       ON CONFLICT (student_id, session_date, session_type)
       DO UPDATE SET
         status = 'PRESENT',
         marked_by = 'SELF',
         marked_at = EXCLUDED.marked_at`,
      [req.user.id, date, SESSION_TYPE, now]
    );

    await client.query('COMMIT');

    return res.json({
      message: 'Morning attendance marked PRESENT successfully.',
      status: 'PRESENT',
      attendanceDepartment: otpRow.attendance_department || req.user.department,
      syncedToDepartment: req.user.department,
    });

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Student OTP verification error:', err);

    return res.status(500).json({
      error: 'Failed to verify OTP and mark attendance.',
    });

  } finally {
    client.release();
  }
});


/**
 * GET /api/student/history
 */
router.get('/history', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT session_date, session_type, status, marked_by, marked_at
       FROM attendance
       WHERE student_id = $1
       ORDER BY session_date DESC, session_type ASC`,
      [req.user.id]
    );

    return res.json({
      history: result.rows,
    });

  } catch (err) {
    console.error('Student history error:', err);
    return res.status(500).json({ error: 'Failed to load attendance history.' });
  }
});


/**
 * GET /api/student/summary
 */
router.get('/summary', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
         COUNT(*) AS total,
         COUNT(*) FILTER (WHERE status = 'PRESENT') AS present,
         COUNT(*) FILTER (WHERE status = 'ABSENT') AS absent,
         COUNT(*) FILTER (WHERE status = 'OD') AS od
       FROM attendance
       WHERE student_id = $1`,
      [req.user.id]
    );

    const row = result.rows[0];

    const total = Number(row.total);
    const present = Number(row.present);
    const absent = Number(row.absent);
    const od = Number(row.od);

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

  } catch (err) {
    console.error('Student summary error:', err);
    return res.status(500).json({ error: 'Failed to calculate attendance summary.' });
  }
});


/**
 * POST /api/student/checkin/class-code
 */
router.post('/checkin/class-code', async (req, res) => {
  try {
    const { code } = req.body;

    if (!code) {
      return res.status(400).json({
        error: 'Enter the code your staff announced.',
      });
    }

    const loc = await verifyLocation(req, req.user.department);

    if (!loc.ok) {
      return res.status(loc.status).json({
        error: loc.error,
        ...(loc.extra || {}),
      });
    }

    const now = new Date().toISOString();

    const result = await pool.query(
      `SELECT *
       FROM class_codes
       WHERE department = $1
       AND code = $2
       AND expires_at > $3
       AND (class IS NULL OR class = $4)
       ORDER BY id DESC
       LIMIT 1`,
      [
        req.user.department,
        String(code).trim(),
        now,
        req.user.class || '',
      ]
    );

    const row = result.rows[0];

    if (!row) {
      return res.status(400).json({
        error: 'That code is incorrect or has expired. Ask your staff for the current code.',
      });
    }

    const today = todayDateString();

    if (row.session_date !== today) {
      return res.status(403).json({
        error: 'This attendance code is not valid for today.',
      });
    }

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

    const holiday = await getHoliday(row.session_date);

    if (holiday) {
      return res.status(403).json({
        error: `${row.session_date} is a holiday (${holiday.name}).`,
      });
    }

    const lockResult = await pool.query(
      `SELECT is_locked
       FROM session_locks
       WHERE session_date = $1
       AND session_type = $2
       AND department = $3
       AND COALESCE(class, '') = $4`,
      [
        row.session_date,
        row.session_type,
        row.department,
        row.class || '',
      ]
    );

    const lock = lockResult.rows[0];

    if (lock && lock.is_locked) {
      return res.status(423).json({
        error: 'This session has already been submitted and locked by your staff.',
      });
    }

    const markedAt = new Date().toISOString();

    await pool.query(
      `INSERT INTO attendance
       (student_id, session_date, session_type, status, marked_by, marked_at)
       VALUES ($1, $2, $3, 'PRESENT', 'CLASS_CODE', $4)
       ON CONFLICT (student_id, session_date, session_type)
       DO UPDATE SET
         status = 'PRESENT',
         marked_by = 'CLASS_CODE',
         marked_at = EXCLUDED.marked_at`,
      [
        req.user.id,
        row.session_date,
        row.session_type,
        markedAt,
      ]
    );

    return res.json({
      message: `Marked PRESENT for the ${row.session_type} session.`,
      sessionDate: row.session_date,
      sessionType: row.session_type,
    });

  } catch (err) {
    console.error('Student class-code check-in error:', err);
    return res.status(500).json({
      error: 'Failed to mark attendance using class code.',
    });
  }
});


module.exports = router;
