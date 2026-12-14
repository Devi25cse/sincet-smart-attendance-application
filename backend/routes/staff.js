const express = require('express');
const pool = require('../db/postgres');
const { verifyToken, requireRole } = require('../middleware/auth');

const {
  isWithinStaffWindow,
  isWithinStaffMorningWindow,
  todayDateString,
} = require('../utils/timeCheck');

const { verifyLocation } = require('../utils/geoCheck');
const { getHoliday } = require('../utils/holidays');
const {
  sendExcelReport,
  sendPdfReport,
} = require('../utils/reportExport');

const router = express.Router();

router.use(verifyToken, requireRole('staff'));

const VALID_TYPES = ['morning', 'afternoon'];
const VALID_STATUSES = ['PRESENT', 'ABSENT', 'OD'];

const OTP_TTL_SECONDS =
  parseInt(process.env.OTP_TTL_SECONDS, 10) || 60;

function getEffectiveDepartment(req, suppliedDepartment) {
  return req.user.class
    ? req.user.department
    : suppliedDepartment || req.user.department;
}

function getClassKey(req) {
  return req.user.class || '';
}

async function getLock(sessionDate, sessionType, department, classKey) {
  const result = await pool.query(
    `SELECT *
     FROM session_locks
     WHERE session_date = $1
       AND session_type = $2
       AND department = $3
       AND class IS NOT DISTINCT FROM $4
     LIMIT 1`,
    [sessionDate, sessionType, department, classKey]
  );

  return result.rows[0] || null;
}

function handleError(res, err) {
  console.error('Staff route error:', err);

  return res.status(500).json({
    error: 'Something went wrong. Please try again.',
  });
}

/**
 * GET /api/staff/class/students
 */
router.get('/class/students', async (req, res) => {
  try {
    const sessionDate =
      req.query.session_date || todayDateString();

    const sessionType = req.query.session_type;

    const department = getEffectiveDepartment(
      req,
      req.query.department
    );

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

    const isSdc =
      String(department).toLowerCase() ===
      'skill development cell';

    let studentSql;
    let studentParams;

    if (isSdc) {
      studentSql = `
        SELECT id AS student_id, identifier, name, class
        FROM users
        WHERE role = 'student'
          AND is_active = 1
          AND is_elite = 1
      `;

      studentParams = [];

      if (classKey) {
        studentSql += ' AND class = $1';
        studentParams.push(classKey);
      }
    } else {
      studentSql = `
        SELECT id AS student_id, identifier, name, class
        FROM users
        WHERE role = 'student'
          AND is_active = 1
          AND department = $1
      `;

      studentParams = [department];

      if (classKey) {
        studentSql += ' AND class = $2';
        studentParams.push(classKey);
      }
    }

    studentSql += ' ORDER BY identifier ASC';

    const studentResult = await pool.query(
      studentSql,
      studentParams
    );

    const students = studentResult.rows;

    const ids = students.map((s) => s.student_id);

    let attendanceRows = [];

    if (ids.length > 0) {
      const attendanceResult = await pool.query(
        `SELECT student_id, status, marked_by, marked_at
         FROM attendance
         WHERE session_date = $1
           AND session_type = $2
           AND student_id = ANY($3::int[])`,
        [sessionDate, sessionType, ids]
      );

      attendanceRows = attendanceResult.rows;
    }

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

    const lock = await getLock(
      sessionDate,
      sessionType,
      department,
      classKey
    );

    const holiday = await getHoliday(sessionDate);

    return res.json({
      sessionDate,
      sessionType,
      department,
      class: classKey || null,
      isLocked: !!(lock && Number(lock.is_locked) === 1),
      withinTimeWindow: isWithinStaffWindow(sessionType),
      isHoliday: !!holiday,
      holidayName: holiday ? holiday.name : null,
      roster,
    });

  } catch (err) {
    return handleError(res, err);
  }
});


/**
 * POST /api/staff/class/mark
 */
router.post('/class/mark', async (req, res) => {
  const client = await pool.connect();

  try {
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

    const holiday = await getHoliday(sessionDate);

    if (holiday) {
      return res.status(403).json({
        error: `${sessionDate} is marked as a holiday (${holiday.name}).`,
      });
    }

    const lock = await getLock(
      sessionDate,
      sessionType,
      department,
      classKey
    );

    if (lock && Number(lock.is_locked) === 1) {
      return res.status(423).json({
        error: 'This session has already been submitted and is locked.',
      });
    }

    const isSdc =
      String(department).toLowerCase() ===
      'skill development cell';

    for (const m of marks) {
      if (!m.studentId || !VALID_STATUSES.includes(m.status)) {
        return res.status(400).json({
          error: `Invalid status or student ID for student ${m.studentId}.`,
        });
      }

      let studentSql = `
        SELECT id
        FROM users
        WHERE id = $1
          AND role = 'student'
          AND is_active = 1
      `;

      const params = [m.studentId];

      if (isSdc) {
        studentSql += ' AND is_elite = 1';
      } else {
        studentSql += ' AND department = $2';
        params.push(department);

        if (classKey) {
          studentSql += ' AND class = $3';
          params.push(classKey);
        }
      }

      const eligible = await client.query(
        studentSql,
        params
      );

      if (eligible.rows.length === 0) {
        return res.status(403).json({
          error: isSdc
            ? 'Only Elite students can be marked in Skill Development Cell.'
            : 'This student does not belong to your assigned department or class.',
        });
      }
    }

    const now = new Date().toISOString();

    await client.query('BEGIN');

    for (const m of marks) {
      await client.query(
        `INSERT INTO attendance
         (student_id, session_date, session_type,
          status, marked_by, marked_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (student_id, session_date, session_type)
         DO UPDATE SET
           status = EXCLUDED.status,
           marked_by = EXCLUDED.marked_by,
           marked_at = EXCLUDED.marked_at`,
        [
          m.studentId,
          sessionDate,
          sessionType,
          m.status,
          req.user.identifier,
          now,
        ]
      );
    }

    await client.query('COMMIT');

    return res.json({
      message: 'Attendance updated successfully.',
    });

  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return handleError(res, err);

  } finally {
    client.release();
  }
});


/**
 * POST /api/staff/class/submit
 */
router.post('/class/submit', async (req, res) => {
  try {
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

    const holiday = await getHoliday(sessionDate);

    if (holiday) {
      return res.status(403).json({
        error: `${sessionDate} is marked as a holiday (${holiday.name}).`,
      });
    }

    const existingLock = await getLock(
      sessionDate,
      sessionType,
      department,
      classKey
    );

    if (existingLock && Number(existingLock.is_locked) === 1) {
      return res.status(423).json({
        error: 'This session has already been submitted and is locked.',
      });
    }

    const now = new Date().toISOString();

    await pool.query(
      `INSERT INTO session_locks
       (session_date, session_type, department, class,
        is_locked, locked_by, locked_at)
       VALUES ($1, $2, $3, $4, 1, $5, $6)
       ON CONFLICT (session_date, session_type, department, class)
       DO UPDATE SET
         is_locked = 1,
         locked_by = EXCLUDED.locked_by,
         locked_at = EXCLUDED.locked_at`,
      [
        sessionDate,
        sessionType,
        department,
        classKey,
        req.user.identifier,
        now,
      ]
    );

    return res.json({
      message: 'Attendance submitted and locked permanently for this session.',
    });

  } catch (err) {
    return handleError(res, err);
  }
});


/**
 * GET /api/staff/class/summary
 */
router.get('/class/summary', async (req, res) => {
  try {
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

    const isSdc =
      String(department).toLowerCase() ===
      'skill development cell';

    let sql = `
      SELECT
        u.identifier,
        u.name,
        u.class,
        COUNT(a.id)::int AS "totalSessions",
        COALESCE(
          SUM(
            CASE
              WHEN a.status IN ('PRESENT', 'OD') THEN 1
              ELSE 0
            END
          ), 0
        )::int AS attended
      FROM users u
      LEFT JOIN attendance a ON a.student_id = u.id
      WHERE u.role = 'student'
        AND u.is_active = 1
    `;

    const params = [];

    if (isSdc) {
      sql += ' AND u.is_elite = 1';

      if (classKey) {
        params.push(classKey);
        sql += ` AND u.class = $${params.length}`;
      }
    } else {
      params.push(department);
      sql += ` AND u.department = $${params.length}`;

      if (classKey) {
        params.push(classKey);
        sql += ` AND u.class = $${params.length}`;
      }
    }

    sql += `
      GROUP BY u.id
      ORDER BY u.identifier
    `;

    const result = await pool.query(sql, params);

    const rows = result.rows.map((r) => {
      const total = Number(r.totalSessions);
      const attended = Number(r.attended);

      return {
        ...r,
        percentage:
          total > 0
            ? Math.round((attended / total) * 1000) / 10
            : 0,
      };
    });

    return res.json({
      department,
      students: rows,
    });

  } catch (err) {
    return handleError(res, err);
  }
});


/**
 * POST /api/staff/class-code/generate
 */
router.post('/class-code/generate', async (req, res) => {
  try {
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

    const holiday = await getHoliday(sessionDate);

    if (holiday) {
      return res.status(403).json({
        error: `${sessionDate} is marked as a holiday (${holiday.name}).`,
      });
    }

    const lock = await getLock(
      sessionDate,
      sessionType,
      department,
      classKey
    );

    if (lock && Number(lock.is_locked) === 1) {
      return res.status(423).json({
        error: 'This session has already been submitted and is locked.',
      });
    }

    const loc = await verifyLocation(req, department);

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

    await pool.query(
      `DELETE FROM class_codes
       WHERE department = $1
         AND session_date = $2
         AND session_type = $3
         AND class IS NOT DISTINCT FROM $4`,
      [
        department,
        sessionDate,
        sessionType,
        classForRow,
      ]
    );

    await pool.query(
      `INSERT INTO class_codes
       (department, class, session_date, session_type,
        code, expires_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        department,
        classForRow,
        sessionDate,
        sessionType,
        code,
        expiresAt,
        req.user.identifier,
      ]
    );

    return res.json({
      code,
      expiresAt,
      ttlMinutes,
    });

  } catch (err) {
    return handleError(res, err);
  }
});


/**
 * GET /api/staff/class-code/status
 */
router.get('/class-code/status', async (req, res) => {
  try {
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

    const result = await pool.query(
      `SELECT code, expires_at
       FROM class_codes
       WHERE department = $1
         AND session_date = $2
         AND session_type = $3
         AND class IS NOT DISTINCT FROM $4
       ORDER BY id DESC
       LIMIT 1`,
      [
        department,
        sessionDate,
        sessionType,
        classForRow,
      ]
    );

    const row = result.rows[0];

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

  } catch (err) {
    return handleError(res, err);
  }
});


/**
 * Shared staff report query.
 */
async function fetchStaffReportRows(
  department,
  classKey,
  start,
  end
) {
  const params = [department, start, end];

  let clause = 'u.department = $1';

  if (classKey) {
    params.push(classKey);
    clause += ` AND u.class = $${params.length}`;
  }

  const result = await pool.query(
    `SELECT
       u.identifier AS student_id,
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
       AND a.session_date BETWEEN $2 AND $3
     ORDER BY
       a.session_date ASC,
       a.session_type ASC,
       u.identifier ASC`,
    params
  );

  return result.rows;
}


/**
 * GET /api/staff/report
 */
router.get('/report', async (req, res) => {
  try {
    const { start, end } = req.query;

    if (!start || !end) {
      return res.status(400).json({
        error: 'start and end query params are required.',
      });
    }

    const rows = await fetchStaffReportRows(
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

  } catch (err) {
    return handleError(res, err);
  }
});


/**
 * GET /api/staff/report/export
 */
router.get('/report/export', async (req, res) => {
  try {
    const { start, end, format } = req.query;

    if (!start || !end) {
      return res.status(400).json({
        error: 'start and end query params are required.',
      });
    }

    const rows = await fetchStaffReportRows(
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

  } catch (err) {
    return handleError(res, err);
  }
});


// ---------- Staff's own attendance ----------

/**
 * GET /api/staff/attendance/status
 */
router.get('/attendance/status', async (req, res) => {
  try {
    const date = todayDateString();

    const result = await pool.query(
      `SELECT status, marked_by, marked_at
       FROM staff_attendance
       WHERE staff_id = $1
         AND session_date = $2`,
      [req.user.id, date]
    );

    const record = result.rows[0];

    const withinTimeWindow =
      isWithinStaffMorningWindow();

    const status = record ? record.status : 'ABSENT';

    const venueResult = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM venues
       WHERE latitude IS NOT NULL`
    );

    const venueCount = Number(
      venueResult.rows[0].count
    );

    const holiday = await getHoliday(date);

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

  } catch (err) {
    return handleError(res, err);
  }
});


/**
 * POST /api/staff/attendance/checkin/otp/request
 */
router.post(
  '/attendance/checkin/otp/request',
  async (req, res) => {
    try {
      const date = todayDateString();

      if (!isWithinStaffMorningWindow()) {
        return res.status(403).json({
          error: 'Staff self-check-in is open only from 9:15 AM to 10:15 AM.',
        });
      }

      const holiday = await getHoliday(date);

      if (holiday) {
        return res.status(403).json({
          error: `Today is a holiday (${holiday.name}). Attendance is not being taken.`,
        });
      }

      const loc = await verifyLocation(
        req,
        req.user.department
      );

      if (!loc.ok) {
        return res.status(loc.status).json({
          error: loc.error,
          ...(loc.extra || {}),
        });
      }

      const existingResult = await pool.query(
        `SELECT status
         FROM staff_attendance
         WHERE staff_id = $1
           AND session_date = $2`,
        [req.user.id, date]
      );

      const existing = existingResult.rows[0];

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

      await pool.query(
        `DELETE FROM otp_codes
         WHERE student_id = $1
           AND session_date = $2
           AND verified = 0`,
        [req.user.id, date]
      );

      await pool.query(
        `INSERT INTO otp_codes
         (student_id, session_date, code, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [
          req.user.id,
          date,
          code,
          expiresAt,
        ]
      );

      return res.json({
        message: 'OTP generated. Enter it within the expiry time to confirm your attendance.',
        otp: code,
        expiresAt,
        ttlSeconds: OTP_TTL_SECONDS,
      });

    } catch (err) {
      return handleError(res, err);
    }
  }
);


/**
 * POST /api/staff/attendance/checkin/otp/verify
 */
router.post(
  '/attendance/checkin/otp/verify',
  async (req, res) => {
    const client = await pool.connect();

    try {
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

      if (
        new Date(otpRow.expires_at).getTime() < Date.now()
      ) {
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
        `INSERT INTO staff_attendance
         (staff_id, session_date, status, marked_by, marked_at)
         VALUES ($1, $2, 'PRESENT', 'SELF', $3)
         ON CONFLICT (staff_id, session_date)
         DO UPDATE SET
           status = 'PRESENT',
           marked_by = 'SELF',
           marked_at = EXCLUDED.marked_at`,
        [
          req.user.id,
          date,
          now,
        ]
      );

      await client.query('COMMIT');

      return res.json({
        message: 'Attendance marked PRESENT successfully.',
        status: 'PRESENT',
      });

    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      return handleError(res, err);

    } finally {
      client.release();
    }
  }
);


/**
 * GET /api/staff/attendance/history
 */
router.get('/attendance/history', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT session_date, status, marked_by, marked_at
       FROM staff_attendance
       WHERE staff_id = $1
       ORDER BY session_date DESC`,
      [req.user.id]
    );

    return res.json({
      history: result.rows,
    });

  } catch (err) {
    return handleError(res, err);
  }
});


module.exports = router;