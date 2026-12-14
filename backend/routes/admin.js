const express = require('express');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const pool = require('../db/postgres');

const { sendExcelReport, sendPdfReport } = require('../utils/reportExport');
const { DEPARTMENTS, YEARS } = require('../utils/constants');

const {
  weeklyOffDays,
  setWeeklyOffDays,
  weekdayOf,
  DAY_NAMES,
} = require('../utils/holidays');

const { sendLowAttendanceEmails } = require('../utils/mailer');
const { verifyToken, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(verifyToken, requireRole('admin'));

const isDup = (e) => e.code === '23505';

const BACKUP_DIR = path.join(__dirname, '..', 'data', 'postgres-backups');

function ensureBackupDir() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

function buildWhere({ start, end, department, year }, alias = 'a') {
  const clauses = [
    `${alias}.session_date BETWEEN $1 AND $2`,
  ];

  const params = [start, end];

  if (department && department !== 'ALL') {
    params.push(department);
    clauses.push(`u.department = $${params.length}`);
  }

  if (year && year !== 'ALL') {
    params.push(year);
    clauses.push(`u.year = $${params.length}`);
  }

  return {
    where: clauses.join(' AND '),
    params,
  };
}

async function fetchReportRows(filters) {
  const { where, params } = buildWhere(filters);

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
     WHERE ${where}
     ORDER BY
       a.session_date ASC,
       a.session_type ASC,
       u.identifier ASC`,
    params
  );

  return result.rows;
}

function attendanceSummary(rows) {
  return rows.reduce(
    (acc, row) => {
      acc[row.status] = (acc[row.status] || 0) + 1;
      return acc;
    },
    { PRESENT: 0, ABSENT: 0, OD: 0 }
  );
}

function getPercentage(attended, total) {
  return total > 0
    ? Math.round((attended / total) * 1000) / 10
    : 0;
}


// --------------------------------------------------
// DEPARTMENTS
// --------------------------------------------------

router.get('/departments', (req, res) => {
  return res.json({
    departments: DEPARTMENTS,
    years: YEARS,
  });
});


// --------------------------------------------------
// ATTENDANCE REPORT
// --------------------------------------------------

router.get('/report', async (req, res) => {
  try {
    const { start, end, department, year } = req.query;

    if (!start || !end) {
      return res.status(400).json({
        error: 'start and end query params are required.',
      });
    }

    const rows = await fetchReportRows({
      start,
      end,
      department,
      year,
    });

    return res.json({
      rows,
      summary: attendanceSummary(rows),
      count: rows.length,
    });

  } catch (err) {
    console.error('Admin report error:', err);
    return res.status(500).json({ error: 'Failed to generate report.' });
  }
});


router.get('/report/export', async (req, res) => {
  try {
    const { start, end, department, year, format } = req.query;

    if (!start || !end) {
      return res.status(400).json({
        error: 'start and end query params are required.',
      });
    }

    const rows = await fetchReportRows({
      start,
      end,
      department,
      year,
    });

    const filename = `attendance_report_${start}_to_${end}`;

    const title =
      `Attendance Report (${start} to ${end}` +
      `${department && department !== 'ALL' ? ' · ' + department : ''})`;

    if ((format || 'xlsx').toLowerCase() === 'pdf') {
      return sendPdfReport(res, { rows, title, filename });
    }

    return sendExcelReport(res, { rows, title, filename });

  } catch (err) {
    console.error('Admin report export error:', err);
    return res.status(500).json({ error: 'Failed to export report.' });
  }
});


// --------------------------------------------------
// DASHBOARD SUMMARY
// --------------------------------------------------

router.get('/summary', async (req, res) => {
  try {
    const date = req.query.date;

    if (!date) {
      return res.status(400).json({
        error: 'date query param is required.',
      });
    }

    const [attendanceResult, usersResult] = await Promise.all([
      pool.query(
        `SELECT session_type, status, COUNT(*) AS count
         FROM attendance
         WHERE session_date = $1
         GROUP BY session_type, status`,
        [date]
      ),

      pool.query(
        `SELECT COUNT(*) AS count
         FROM users
         WHERE role = 'student'
         AND is_active = 1`
      ),
    ]);

    return res.json({
      date,
      totalStudents: Number(usersResult.rows[0].count),
      breakdown: attendanceResult.rows,
    });

  } catch (err) {
    console.error('Admin summary error:', err);
    return res.status(500).json({ error: 'Failed to load dashboard summary.' });
  }
});


// --------------------------------------------------
// CAMPUS VENUES
// --------------------------------------------------

router.get('/venues', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, latitude, longitude,
              radius_meters, department
       FROM venues
       ORDER BY name`
    );

    return res.json({ venues: result.rows });

  } catch (err) {
    console.error('Venue list error:', err);
    return res.status(500).json({ error: 'Failed to load campus locations.' });
  }
});


router.post('/venues', async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const latitude = Number(req.body.latitude);
    const longitude = Number(req.body.longitude);
    const radius = Number(req.body.radius_meters) || 60;

    if (!name) {
      return res.status(400).json({ error: 'Location name is required.' });
    }

    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
      return res.status(400).json({
        error: 'Enter a valid latitude (-90 to 90).',
      });
    }

    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      return res.status(400).json({
        error: 'Enter a valid longitude (-180 to 180).',
      });
    }

    if (radius < 10 || radius > 1000) {
      return res.status(400).json({
        error: 'Radius should be between 10 and 1000 meters.',
      });
    }

    const department =
      String(req.body.department || '').trim().toUpperCase() || null;

    await pool.query(
      `INSERT INTO venues
       (name, latitude, longitude, radius_meters, department)
       VALUES ($1, $2, $3, $4, $5)`,
      [name, latitude, longitude, radius, department]
    );

    return res.status(201).json({
      message: 'Campus location added.',
    });

  } catch (err) {
    console.error('Venue creation error:', err);
    return res.status(500).json({ error: 'Failed to add campus location.' });
  }
});


router.delete('/venues/:id', async (req, res) => {
  try {
    const result = await pool.query(
      'DELETE FROM venues WHERE id = $1',
      [req.params.id]
    );

    if (!result.rowCount) {
      return res.status(404).json({ error: 'Venue not found.' });
    }

    return res.json({ message: 'Venue removed.' });

  } catch (err) {
    console.error('Venue deletion error:', err);
    return res.status(500).json({ error: 'Failed to remove venue.' });
  }
});


// --------------------------------------------------
// USER MANAGEMENT
// --------------------------------------------------

const DEFAULT_PASSWORDS = {
  student: 'Student@123',
  staff: 'Staff@123',
};


function validateUser(u) {
  if (!['student', 'staff'].includes(u.role)) {
    return 'role must be student or staff.';
  }

  if (!u.identifier || !u.name) {
    return 'ID and name are required.';
  }

  const dept = String(u.department || '').trim().toUpperCase();

  if (!DEPARTMENTS.includes(dept)) {
    return `department must be one of: ${DEPARTMENTS.join(', ')}.`;
  }

  if (u.role === 'student') {
    if (!u.roll_number && !u._allowMissingRoll) {
      return 'Roll Number is required for students.';
    }

    const yr = String(u.year || '').trim();

    if (!YEARS.includes(yr)) {
      return `year must be one of: ${YEARS.join(', ')}.`;
    }
  }

  if (u.password && String(u.password).length < 6) {
    return 'password must be at least 6 characters.';
  }

  if (
    u.email &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.email)
  ) {
    return 'email address looks invalid.';
  }

  return null;
}


async function insertUser(client, u, hashFn) {
  const dept = String(u.department).trim().toUpperCase();

  const year =
    u.role === 'student'
      ? String(u.year).trim()
      : null;

  let classValue = null;

  if (u.role === 'student') {
    classValue = String(u.class || dept).trim().toUpperCase();
  } else if (u.class && String(u.class).trim()) {
    classValue = String(u.class).trim().toUpperCase();
  }

  const result = await client.query(
    `INSERT INTO users
     (
       role,
       identifier,
       password_hash,
       name,
       department,
       year,
       class,
       email,
       roll_number,
       is_elite
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (identifier) DO NOTHING
     RETURNING id`,
    [
      u.role,
      String(u.identifier).trim().toUpperCase(),
      hashFn(u.password || DEFAULT_PASSWORDS[u.role]),
      String(u.name).trim(),
      dept,
      year,
      classValue,
      u.email ? String(u.email).trim() : null,
      u.role === 'student'
        ? String(u.roll_number || '').trim().toUpperCase()
        : null,
      u.role === 'student' && Number(u.is_elite) === 1 ? 1 : 0,
    ]
  );

  return result.rowCount > 0;
}


// GET USERS

router.get('/users', async (req, res) => {
  try {
    const { role, department, year, q, status } = req.query;

    const where = ["role IN ('student','staff')"];
    const params = [];

    if (role && role !== 'ALL') {
      params.push(role);
      where.push(`role = $${params.length}`);
    }

    if (department && department !== 'ALL') {
      params.push(department);
      where.push(`department = $${params.length}`);
    }

    if (year && year !== 'ALL') {
      params.push(year);
      where.push(`year = $${params.length}`);
    }

    if (q) {
      params.push(`%${q}%`);
      const first = params.length;

      params.push(`%${q}%`);
      const second = params.length;

      where.push(
        `(identifier ILIKE $${first} OR name ILIKE $${second})`
      );
    }

    if (status === 'inactive') {
      where.push('is_active = 0');
    } else if (status !== 'all') {
      where.push('is_active = 1');
    }

    const result = await pool.query(
      `SELECT
         id, role, identifier, roll_number, name,
         department, year, class, email, is_active, is_elite
       FROM users
       WHERE ${where.join(' AND ')}
       ORDER BY role, identifier
       LIMIT 500`,
      params
    );

    return res.json({ users: result.rows });

  } catch (err) {
    console.error('Admin users list error:', err);
    return res.status(500).json({ error: 'Failed to load users.' });
  }
});


// CREATE USER

router.post('/users', async (req, res) => {
  try {
    const err = validateUser(req.body);

    if (err) {
      return res.status(400).json({ error: err });
    }

    const created = await insertUser(
      pool,
      req.body,
      (password) => bcrypt.hashSync(password, 10)
    );

    if (!created) {
      return res.status(409).json({
        error: 'That ID already exists.',
      });
    }

    return res.status(201).json({
      message: 'User created.',
    });

  } catch (err) {
    console.error('User creation error:', err);
    return res.status(500).json({ error: 'Failed to create user.' });
  }
});


// BULK USER IMPORT

router.post('/users/bulk', async (req, res) => {
  const client = await pool.connect();

  try {
    const { role, users } = req.body;

    if (!Array.isArray(users) || users.length === 0) {
      return res.status(400).json({
        error: 'users[] is required.',
      });
    }

    const cache = {};

    const hashFn = (password) => {
      if (!cache[password]) {
        cache[password] = bcrypt.hashSync(password, 10);
      }

      return cache[password];
    };

    let created = 0;
    const skipped = [];

    await client.query('BEGIN');

    for (const row of users) {
      const u = { ...row, role };

      const err = validateUser(u);

      if (err) {
        skipped.push({
          identifier: row.identifier || '?',
          reason: err,
        });
        continue;
      }

      const inserted = await insertUser(client, u, hashFn);

      if (inserted) {
        created += 1;
      } else {
        skipped.push({
          identifier: row.identifier || '?',
          reason: 'already exists',
        });
      }
    }

    await client.query('COMMIT');

    return res.json({ created, skipped });

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Bulk user import error:', err);
    return res.status(500).json({ error: 'Bulk import failed.' });

  } finally {
    client.release();
  }
});


// EDIT USER

router.put('/users/:id', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT *
       FROM users
       WHERE id = $1
       AND role IN ('student','staff')`,
      [req.params.id]
    );

    const existing = result.rows[0];

    if (!existing) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const merged = {
      ...existing,
      ...req.body,
      role: existing.role,
    };

    const err = validateUser({
      ...merged,
      password: undefined,
    });

    if (err) {
      return res.status(400).json({ error: err });
    }

    const dept = String(merged.department).trim().toUpperCase();

    const year =
      existing.role === 'student'
        ? String(merged.year).trim()
        : null;

    let classValue = null;

    if (existing.role === 'student') {
      classValue = String(merged.class || dept).trim().toUpperCase();
    } else if (merged.class && String(merged.class).trim()) {
      classValue = String(merged.class).trim().toUpperCase();
    }

    if (
      existing.role === 'student' &&
      !String(merged.roll_number || '').trim()
    ) {
      return res.status(400).json({
        error: 'Roll Number is required.',
      });
    }

    await pool.query(
      `UPDATE users
       SET
         name = $1,
         department = $2,
         year = $3,
         class = $4,
         email = $5,
         roll_number = $6,
         is_elite = $7
       WHERE id = $8`,
      [
        String(merged.name).trim(),
        dept,
        year,
        classValue,
        merged.email ? String(merged.email).trim() : null,
        existing.role === 'student'
          ? String(merged.roll_number).trim().toUpperCase()
          : null,
        existing.role === 'student' && Number(merged.is_elite) === 1 ? 1 : 0,
        existing.id,
      ]
    );

    return res.json({ message: 'User updated.' });

  } catch (err) {
    console.error('User update error:', err);

    if (isDup(err)) {
      return res.status(409).json({
        error: 'That user information already exists.',
      });
    }

    return res.status(500).json({ error: 'Failed to update user.' });
  }
});


// PASSWORD RESET

router.put('/users/:id/password', async (req, res) => {
  try {
    const { password } = req.body;

    if (!password || String(password).length < 6) {
      return res.status(400).json({
        error: 'Password must be at least 6 characters.',
      });
    }

    const result = await pool.query(
      `UPDATE users
       SET password_hash = $1
       WHERE id = $2
       AND role IN ('student','staff')`,
      [
        bcrypt.hashSync(password, 10),
        req.params.id,
      ]
    );

    if (!result.rowCount) {
      return res.status(404).json({ error: 'User not found.' });
    }

    return res.json({ message: 'Password updated.' });

  } catch (err) {
    console.error('Password update error:', err);
    return res.status(500).json({ error: 'Failed to update password.' });
  }
});


// SOFT DELETE

router.delete('/users/:id', async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users
       SET is_active = 0
       WHERE id = $1
       AND role IN ('student','staff')
       RETURNING id`,
      [req.params.id]
    );

    if (!result.rowCount) {
      return res.status(404).json({ error: 'User not found.' });
    }

    return res.json({
      message: 'User deactivated. Their attendance history has been kept.',
    });

  } catch (err) {
    console.error('User deactivation error:', err);
    return res.status(500).json({ error: 'Failed to deactivate user.' });
  }
});


// RESTORE USER

router.post('/users/:id/restore', async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users
       SET is_active = 1
       WHERE id = $1
       AND role IN ('student','staff')
       RETURNING id`,
      [req.params.id]
    );

    if (!result.rowCount) {
      return res.status(404).json({ error: 'User not found.' });
    }

    return res.json({ message: 'User reactivated.' });

  } catch (err) {
    console.error('User restore error:', err);
    return res.status(500).json({ error: 'Failed to restore user.' });
  }
});


// --------------------------------------------------
// STUDENT ATTENDANCE PERCENTAGE
// --------------------------------------------------

router.get('/percentage', async (req, res) => {
  try {
    const { start, end, department, year } = req.query;

    if (!start || !end) {
      return res.status(400).json({
        error: 'start and end query params are required.',
      });
    }

    const rows = await fetchReportRows({
      start,
      end,
      department,
      year,
    });

    const byStudent = new Map();

    for (const row of rows) {
      const key = row.student_id;

      if (!byStudent.has(key)) {
        byStudent.set(key, {
          identifier: row.student_id,
          name: row.student_name,
          department: row.department,
          year: row.year,
          class: row.class,
          total: 0,
          attended: 0,
        });
      }

      const student = byStudent.get(key);

      student.total += 1;

      if (row.status === 'PRESENT' || row.status === 'OD') {
        student.attended += 1;
      }
    }

    const students = Array.from(byStudent.values())
      .map((student) => ({
        ...student,
        percentage: getPercentage(student.attended, student.total),
      }))
      .sort((a, b) => a.percentage - b.percentage);

    const overallTotal = students.reduce(
      (sum, student) => sum + student.total,
      0
    );

    const overallAttended = students.reduce(
      (sum, student) => sum + student.attended,
      0
    );

    const overallPercentage = getPercentage(
      overallAttended,
      overallTotal
    );

    return res.json({
      students,
      overallPercentage,
      belowSeventyFive: students.filter(
        (student) => student.percentage < 75
      ).length,
    });

  } catch (err) {
    console.error('Attendance percentage error:', err);
    return res.status(500).json({ error: 'Failed to calculate percentages.' });
  }
});


// --------------------------------------------------
// STAFF ATTENDANCE
// --------------------------------------------------

const STAFF_COLUMNS = [
  { header: 'Staff ID', key: 'identifier', width: 16, pdfWidth: 90 },
  { header: 'Name', key: 'name', width: 26, pdfWidth: 160 },
  { header: 'Department', key: 'department', width: 14, pdfWidth: 90 },
  { header: 'Date', key: 'session_date', width: 14, pdfWidth: 100 },
  { header: 'Status', key: 'status', width: 12, pdfWidth: 90 },
  { header: 'Marked By', key: 'marked_by', width: 14, pdfWidth: 110 },
];


async function fetchStaffAttendanceRows({ start, end, department }) {
  const clauses = [
    'sa.session_date BETWEEN $1 AND $2',
  ];

  const params = [start, end];

  if (department && department !== 'ALL') {
    params.push(department);
    clauses.push(`u.department = $${params.length}`);
  }

  const result = await pool.query(
    `SELECT
       u.identifier,
       u.name,
       u.department,
       sa.session_date,
       sa.status,
       sa.marked_by
     FROM staff_attendance sa
     JOIN users u ON u.id = sa.staff_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY sa.session_date ASC, u.identifier ASC`,
    params
  );

  return result.rows;
}


router.get('/staff-attendance', async (req, res) => {
  try {
    const { start, end, department } = req.query;

    if (!start || !end) {
      return res.status(400).json({
        error: 'start and end query params are required.',
      });
    }

    const rows = await fetchStaffAttendanceRows({
      start,
      end,
      department,
    });

    const summary = rows.reduce(
      (acc, row) => {
        acc[row.status] = (acc[row.status] || 0) + 1;
        return acc;
      },
      { PRESENT: 0, ABSENT: 0 }
    );

    return res.json({
      rows,
      summary,
      count: rows.length,
    });

  } catch (err) {
    console.error('Staff attendance report error:', err);
    return res.status(500).json({ error: 'Failed to load staff attendance.' });
  }
});


router.get('/staff-attendance/export', async (req, res) => {
  try {
    const { start, end, department, format } = req.query;

    if (!start || !end) {
      return res.status(400).json({
        error: 'start and end query params are required.',
      });
    }

    const rows = await fetchStaffAttendanceRows({
      start,
      end,
      department,
    });

    const filename = `staff_attendance_${start}_to_${end}`;

    const title =
      `Staff Attendance (${start} to ${end}` +
      `${department && department !== 'ALL' ? ' · ' + department : ''})`;

    if ((format || 'xlsx').toLowerCase() === 'pdf') {
      return sendPdfReport(res, {
        rows,
        title,
        filename,
        columns: STAFF_COLUMNS,
      });
    }

    return sendExcelReport(res, {
      rows,
      title,
      filename,
      columns: STAFF_COLUMNS,
    });

  } catch (err) {
    console.error('Staff attendance export error:', err);
    return res.status(500).json({ error: 'Failed to export staff attendance.' });
  }
});


// --------------------------------------------------
// SESSION LOCKS
// --------------------------------------------------

router.get('/session-locks', async (req, res) => {
  try {
    const { start, end, department } = req.query;

    if (!start || !end) {
      return res.status(400).json({
        error: 'start and end query params are required.',
      });
    }

    const clauses = [
      'session_date BETWEEN $1 AND $2',
      'is_locked = 1',
    ];

    const params = [start, end];

    if (department && department !== 'ALL') {
      params.push(department);
      clauses.push(`department = $${params.length}`);
    }

    const result = await pool.query(
      `SELECT *
       FROM session_locks
       WHERE ${clauses.join(' AND ')}
       ORDER BY session_date DESC, session_type ASC`,
      params
    );

    return res.json({ locks: result.rows });

  } catch (err) {
    console.error('Session lock list error:', err);
    return res.status(500).json({ error: 'Failed to load session locks.' });
  }
});


router.post('/session-locks/unlock', async (req, res) => {
  try {
    const {
      session_date: sessionDate,
      session_type: sessionType,
      department,
      class: classKey,
    } = req.body;

    if (!sessionDate || !sessionType || !department) {
      return res.status(400).json({
        error: 'session_date, session_type and department are required.',
      });
    }

    const result = await pool.query(
      `UPDATE session_locks
       SET is_locked = 0
       WHERE session_date = $1
       AND session_type = $2
       AND department = $3
       AND COALESCE(class, '') = $4`,
      [
        sessionDate,
        sessionType,
        department,
        classKey || '',
      ]
    );

    if (!result.rowCount) {
      return res.status(404).json({
        error: 'No matching locked session found.',
      });
    }

    return res.json({
      message: 'Session unlocked. Staff can now edit and resubmit it.',
    });

  } catch (err) {
    console.error('Session unlock error:', err);
    return res.status(500).json({ error: 'Failed to unlock session.' });
  }
});


// --------------------------------------------------
// HOLIDAY CALENDAR
// --------------------------------------------------

router.get('/holidays', async (req, res) => {
  try {
    const { start, end } = req.query;

    let result;

    if (start && end) {
      result = await pool.query(
        `SELECT *
         FROM holidays
         WHERE date BETWEEN $1 AND $2
         ORDER BY date`,
        [start, end]
      );
    } else {
      result = await pool.query(
        'SELECT * FROM holidays ORDER BY date'
      );
    }

    return res.json({ holidays: result.rows });

  } catch (err) {
    console.error('Holiday list error:', err);
    return res.status(500).json({ error: 'Failed to load holidays.' });
  }
});


router.post('/holidays', async (req, res) => {
  try {
    const { date, name } = req.body;

    if (!date || !name) {
      return res.status(400).json({
        error: 'date and name are required.',
      });
    }

    await pool.query(
      `INSERT INTO holidays (date, name, created_by)
       VALUES ($1, $2, $3)`,
      [
        date,
        String(name).trim(),
        req.user.identifier,
      ]
    );

    return res.status(201).json({ message: 'Holiday added.' });

  } catch (err) {
    if (isDup(err)) {
      return res.status(409).json({
        error: 'That date is already marked as a holiday.',
      });
    }

    console.error('Holiday creation error:', err);
    return res.status(500).json({ error: 'Failed to add holiday.' });
  }
});


router.delete('/holidays/:id', async (req, res) => {
  try {
    const result = await pool.query(
      'DELETE FROM holidays WHERE id = $1',
      [req.params.id]
    );

    if (!result.rowCount) {
      return res.status(404).json({ error: 'Holiday not found.' });
    }

    return res.json({ message: 'Holiday removed.' });

  } catch (err) {
    console.error('Holiday deletion error:', err);
    return res.status(500).json({ error: 'Failed to remove holiday.' });
  }
});


// --------------------------------------------------
// WEEKLY OFF DAYS
// --------------------------------------------------

router.get('/working-days', async (req, res) => {
  try {
    const offDays = await weeklyOffDays();

    const result = await pool.query(
      'SELECT * FROM working_days ORDER BY date DESC'
    );

    return res.json({
      weeklyOffDays: offDays.map((n) => DAY_NAMES[n]),
      weeklyOffNumbers: offDays,
      workingDays: result.rows,
    });

  } catch (err) {
    console.error('Working days list error:', err);
    return res.status(500).json({ error: 'Failed to load working days.' });
  }
});


router.put('/weekly-off', async (req, res) => {
  try {
    const { days } = req.body;

    if (
      !Array.isArray(days) ||
      !days.every(
        (d) => Number.isInteger(d) && d >= 0 && d <= 6
      )
    ) {
      return res.status(400).json({
        error: 'days must be a list of numbers from 0 (Sunday) to 6 (Saturday).',
      });
    }

    const saved = await setWeeklyOffDays(days);

    return res.json({
      message: 'Weekly off days saved.',
      weeklyOffNumbers: saved,
      weeklyOffDays: saved.map((n) => DAY_NAMES[n]),
    });

  } catch (err) {
    console.error('Weekly off update error:', err);
    return res.status(500).json({ error: 'Failed to save weekly off days.' });
  }
});


router.post('/working-days', async (req, res) => {
  try {
    const { date, note } = req.body;

    const wd = weekdayOf(date);

    if (Number.isNaN(wd)) {
      return res.status(400).json({ error: 'Pick a valid date.' });
    }

    const offDays = await weeklyOffDays();

    if (!offDays.includes(wd)) {
      return res.status(400).json({
        error: `${DAY_NAMES[wd]} is already a normal working day, nothing to add.`,
      });
    }

    await pool.query(
      `INSERT INTO working_days (date, note, created_by)
       VALUES ($1, $2, $3)`,
      [
        date,
        (note || '').trim() || null,
        req.user.identifier,
      ]
    );

    return res.status(201).json({
      message: `${date} (${DAY_NAMES[wd]}) is now a working day.`,
    });

  } catch (err) {
    if (isDup(err)) {
      return res.status(409).json({
        error: 'That date is already marked as a working day.',
      });
    }

    console.error('Working day creation error:', err);
    return res.status(500).json({ error: 'Failed to add working day.' });
  }
});


router.delete('/working-days/:id', async (req, res) => {
  try {
    const result = await pool.query(
      'DELETE FROM working_days WHERE id = $1',
      [req.params.id]
    );

    if (!result.rowCount) {
      return res.status(404).json({ error: 'Working-day exception not found.' });
    }

    return res.json({ message: 'Working-day exception removed.' });

  } catch (err) {
    console.error('Working day deletion error:', err);
    return res.status(500).json({ error: 'Failed to remove working day.' });
  }
});


// --------------------------------------------------
// POSTGRESQL BACKUPS
// --------------------------------------------------

const BACKUP_TABLES = [
  'users',
  'venues',
  'attendance',
  'session_locks',
  'otp_codes',
  'class_codes',
  'staff_attendance',
  'holidays',
  'working_days',
  'settings',
];

function todayStamp() {
  const d = new Date();

  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}


async function createPostgresBackup() {
  ensureBackupDir();

  const backup = {
    database: 'SINCET Smart Attendance',
    type: 'PostgreSQL JSON data backup',
    createdAt: new Date().toISOString(),
    tables: {},
  };

  for (const table of BACKUP_TABLES) {
    const result = await pool.query(`SELECT * FROM "${table}"`);
    backup.tables[table] = result.rows;
  }

  const filename =
    `attendance_${todayStamp()}_${Date.now()}.json`;

  const fullPath = path.join(BACKUP_DIR, filename);

  fs.writeFileSync(
    fullPath,
    JSON.stringify(backup, null, 2),
    'utf8'
  );

  return {
    filename,
    fullPath,
  };
}


function listPostgresBackups() {
  ensureBackupDir();

  const keepDays =
    parseInt(process.env.BACKUP_KEEP_DAYS, 10) || 14;

  const cutoff = Date.now() - keepDays * 24 * 60 * 60 * 1000;

  const files = fs.readdirSync(BACKUP_DIR)
    .filter((name) => /^attendance_\d{4}-\d{2}-\d{2}_\d+\.json$/.test(name))
    .map((name) => {
      const fullPath = path.join(BACKUP_DIR, name);
      const stat = fs.statSync(fullPath);

      return {
        name,
        size: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  for (const file of files) {
    const fullPath = path.join(BACKUP_DIR, file.name);

    if (fs.statSync(fullPath).mtimeMs < cutoff) {
      fs.unlinkSync(fullPath);
    }
  }

  return files.filter(
    (file) => fs.existsSync(path.join(BACKUP_DIR, file.name)) &&
      fs.statSync(path.join(BACKUP_DIR, file.name)).mtimeMs >= cutoff
  );
}


router.get('/backups', (req, res) => {
  try {
    return res.json({
      backups: listPostgresBackups(),
      keepDays: parseInt(process.env.BACKUP_KEEP_DAYS, 10) || 14,
      copyDirConfigured: false,
      backupFormat: 'PostgreSQL JSON',
    });

  } catch (err) {
    console.error('Backup list error:', err);
    return res.status(500).json({ error: 'Failed to list backups.' });
  }
});


router.get('/backups/download/:name', (req, res) => {
  try {
    const name = path.basename(req.params.name);

    if (name !== req.params.name || !name.endsWith('.json')) {
      return res.status(400).json({ error: 'Invalid backup filename.' });
    }

    const fullPath = path.join(BACKUP_DIR, name);

    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'Backup not found.' });
    }

    return res.download(fullPath, name);

  } catch (err) {
    console.error('Backup download error:', err);
    return res.status(500).json({ error: 'Failed to download backup.' });
  }
});


router.get('/backups/now', async (req, res) => {
  try {
    const backup = await createPostgresBackup();

    return res.download(backup.fullPath, backup.filename);

  } catch (err) {
    console.error('PostgreSQL backup error:', err);
    return res.status(500).json({
      error: 'Could not create a PostgreSQL backup right now.',
    });
  }
});


// --------------------------------------------------
// LOW ATTENDANCE EMAIL
// --------------------------------------------------

router.post('/low-attendance/notify', async (req, res) => {
  try {
    const {
      start,
      end,
      department,
      year,
      threshold,
    } = req.body;

    if (!start || !end) {
      return res.status(400).json({
        error: 'start and end are required.',
      });
    }

    const rows = await fetchReportRows({
      start,
      end,
      department,
      year,
    });

    const byStudent = new Map();

    for (const row of rows) {
      if (!byStudent.has(row.student_id)) {
        byStudent.set(row.student_id, {
          identifier: row.student_id,
          name: row.student_name,
          department: row.department,
          total: 0,
          attended: 0,
        });
      }

      const student = byStudent.get(row.student_id);

      student.total += 1;

      if (row.status === 'PRESENT' || row.status === 'OD') {
        student.attended += 1;
      }
    }

    const limit = Number(threshold) || 75;

    const below = Array.from(byStudent.values())
      .map((student) => ({
        ...student,
        percentage: getPercentage(
          student.attended,
          student.total
        ),
      }))
      .filter((student) => student.percentage < limit);

    const identifiers = below.map((student) => student.identifier);

    let withEmail = [];

    if (identifiers.length > 0) {
      const emailResult = await pool.query(
        `SELECT identifier, email
         FROM users
         WHERE role = 'student'
         AND identifier = ANY($1::text[])`,
        [identifiers]
      );

      const emailMap = new Map(
        emailResult.rows.map((row) => [
          row.identifier,
          row.email,
        ])
      );

      withEmail = below.map((student) => ({
        ...student,
        email: emailMap.get(student.identifier) || null,
      }));
    }

    const result = await sendLowAttendanceEmails(
      withEmail,
      limit
    );

    return res.json(result);

  } catch (err) {
    console.error('Low attendance email error:', err);
    return res.status(500).json({
      error: 'Failed to send low-attendance notifications.',
    });
  }
});


module.exports = router;