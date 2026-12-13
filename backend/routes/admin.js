const express = require('express');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const { sendExcelReport, sendPdfReport } = require('../utils/reportExport');
const { DEPARTMENTS, YEARS } = require('../utils/constants');
const { db, resolvedDbPath } = require('../db/init');
const { listBackups, createTempSnapshot, dailyBackupPath, todayStamp } = require('../utils/backup');
const { weeklyOffDays, setWeeklyOffDays, weekdayOf, DAY_NAMES } = require('../utils/holidays');
const { sendLowAttendanceEmails } = require('../utils/mailer');
const { verifyToken, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(verifyToken, requireRole('admin'));

const isDup = (e) => String(e.message).includes('UNIQUE');

/** Shared query builder for fetching attendance rows within a date range / department / year. */
function fetchReportRows({ start, end, department, year }) {
  const clauses = ['a.session_date BETWEEN ? AND ?'];
  const params = [start, end];

  if (department && department !== 'ALL') {
    clauses.push('u.department = ?');
    params.push(department);
  }
  if (year && year !== 'ALL') {
    clauses.push('u.year = ?');
    params.push(year);
  }

  const sql = `
    SELECT u.identifier AS student_id, u.name AS student_name, u.department, u.year, u.class,
           a.session_date, a.session_type, a.status, a.marked_by, a.marked_at
    FROM attendance a
    JOIN users u ON u.id = a.student_id
    WHERE ${clauses.join(' AND ')}
    ORDER BY a.session_date ASC, a.session_type ASC, u.identifier ASC
  `;

  return db.prepare(sql).all(...params);
}

/** GET /api/admin/departments - the fixed department list (and years) used across the app's dropdowns. */
router.get('/departments', (req, res) => {
  return res.json({ departments: DEPARTMENTS, years: YEARS });
});

/**
 * GET /api/admin/report?start=YYYY-MM-DD&end=YYYY-MM-DD&department=CSE|ALL&year=1|ALL
 * Returns JSON rows for on-screen viewing plus a summary count per status.
 */
router.get('/report', (req, res) => {
  const { start, end, department, year } = req.query;
  if (!start || !end) {
    return res.status(400).json({ error: 'start and end query params are required.' });
  }

  const rows = fetchReportRows({ start, end, department, year });

  const summary = rows.reduce(
    (acc, r) => {
      acc[r.status] = (acc[r.status] || 0) + 1;
      return acc;
    },
    { PRESENT: 0, ABSENT: 0, OD: 0 }
  );

  return res.json({ rows, summary, count: rows.length });
});

/**
 * GET /api/admin/report/export?start=&end=&department=&year=&format=xlsx|pdf
 * Streams a generated .xlsx or .pdf report directly as a file download.
 */
router.get('/report/export', async (req, res) => {
  const { start, end, department, year, format } = req.query;
  if (!start || !end) {
    return res.status(400).json({ error: 'start and end query params are required.' });
  }
  const rows = fetchReportRows({ start, end, department, year });
  const filename = `attendance_report_${start}_to_${end}`;
  const title = `Attendance Report (${start} to ${end}${department && department !== 'ALL' ? ' · ' + department : ''})`;

  if ((format || 'xlsx').toLowerCase() === 'pdf') {
    return sendPdfReport(res, { rows, title, filename });
  }
  return sendExcelReport(res, { rows, title, filename });
});

/** GET /api/admin/summary?date=YYYY-MM-DD - quick dashboard counts for a single day */
router.get('/summary', (req, res) => {
  const date = req.query.date;
  if (!date) {
    return res.status(400).json({ error: 'date query param is required.' });
  }

  const rows = db
    .prepare(
      `SELECT session_type, status, COUNT(*) AS count
       FROM attendance WHERE session_date = ?
       GROUP BY session_type, status`
    )
    .all(date);

  const totalStudents = db
    .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'student' AND is_active = 1")
    .get().count;

  return res.json({ date, totalStudents, breakdown: rows });
});

// ---------- Campus Locations (GPS geotag) management ----------
router.get('/venues', (req, res) => {
  return res.json({ venues: db.prepare('SELECT id, name, latitude, longitude, radius_meters, department FROM venues ORDER BY name').all() });
});

router.post('/venues', (req, res) => {
  const name = (req.body.name || '').trim();
  const latitude = Number(req.body.latitude);
  const longitude = Number(req.body.longitude);
  const radius = Number(req.body.radius_meters) || 60;

  if (!name) return res.status(400).json({ error: 'Location name is required.' });
  if (Number.isNaN(latitude) || latitude < -90 || latitude > 90) {
    return res.status(400).json({ error: 'Enter a valid latitude (-90 to 90).' });
  }
  if (Number.isNaN(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: 'Enter a valid longitude (-180 to 180).' });
  }
  if (radius < 10 || radius > 1000) {
    return res.status(400).json({ error: 'Radius should be between 10 and 1000 meters.' });
  }
  const department = (req.body.department || '').trim().toUpperCase() || null;

  db.prepare('INSERT INTO venues (name, latitude, longitude, radius_meters, department) VALUES (?, ?, ?, ?, ?)').run(
    name, latitude, longitude, radius, department
  );
  return res.status(201).json({ message: 'Campus location added.' });
});

router.delete('/venues/:id', (req, res) => {
  db.prepare('DELETE FROM venues WHERE id = ?').run(req.params.id);
  return res.json({ message: 'Venue removed.' });
});

// ---------- User management ----------
const DEFAULT_PASSWORDS = { student: 'Student@123', staff: 'Staff@123' };

function validateUser(u) {
  if (!['student', 'staff'].includes(u.role)) return 'role must be student or staff.';
  if (!u.identifier || !u.name) return 'ID and name are required.';
  const dept = String(u.department || '').trim().toUpperCase();
  if (!DEPARTMENTS.includes(dept)) return `department must be one of: ${DEPARTMENTS.join(', ')}.`;
  if (u.role === 'student') {
    if (!u.roll_number && !u._allowMissingRoll) return 'Roll Number is required for students.';
    const yr = String(u.year || '').trim();
    if (!YEARS.includes(yr)) return `year must be one of: ${YEARS.join(', ')}.`;
  }
  if (u.password && String(u.password).length < 6) return 'password must be at least 6 characters.';
  if (u.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.email)) return 'email address looks invalid.';
  return null;
}

function insertUser(u, hashFn) {
  const dept = String(u.department).trim().toUpperCase();
  const year = u.role === 'student' ? String(u.year).trim() : null;
  // Students: class defaults to the department if left blank.
  // Staff: class is optional — set it to create a shared "class-only" login
  // (e.g. "CSE-A") that one or more teachers can use for just that section;
  // leave blank for a normal department-wide staff login.
  let classValue = null;
  if (u.role === 'student') {
    classValue = String(u.class || dept).trim().toUpperCase();
  } else if (u.class && String(u.class).trim()) {
    classValue = String(u.class).trim().toUpperCase();
  }
  db.prepare(
    'INSERT INTO users (role, identifier, password_hash, name, department, year, class, email, roll_number, is_elite) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    u.role,
    String(u.identifier).trim().toUpperCase(),
    hashFn(u.password || DEFAULT_PASSWORDS[u.role]),
    String(u.name).trim(),
    dept,
    year,
    classValue,
    u.email ? String(u.email).trim() : null,
    u.role === 'student' ? String(u.roll_number || '').trim().toUpperCase() : null,
    u.role === 'student' && Number(u.is_elite) === 1 ? 1 : 0
  );
}

router.get('/users', (req, res) => {
  const { role, department, year, q, status } = req.query;
  const where = ["role IN ('student','staff')"];
  const params = [];
  if (role && role !== 'ALL') { where.push('role = ?'); params.push(role); }
  if (department && department !== 'ALL') { where.push('department = ?'); params.push(department); }
  if (year && year !== 'ALL') { where.push('year = ?'); params.push(year); }
  if (q) { where.push('(identifier LIKE ? OR name LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  if (status === 'inactive') where.push('is_active = 0');
  else if (status !== 'all') where.push('is_active = 1'); // default: active only
  const users = db
    .prepare(`SELECT id, role, identifier, roll_number, name, department, year, class, email, is_active, is_elite FROM users WHERE ${where.join(' AND ')} ORDER BY role, identifier LIMIT 500`)
    .all(...params);
  return res.json({ users });
});

router.post('/users', (req, res) => {
  const err = validateUser(req.body);
  if (err) return res.status(400).json({ error: err });
  try {
    insertUser(req.body, (p) => bcrypt.hashSync(p, 10));
    return res.status(201).json({ message: 'User created.' });
  } catch (e) {
    if (isDup(e)) return res.status(409).json({ error: 'That ID already exists.' });
    throw e;
  }
});

router.post('/users/bulk', (req, res) => {
  const { role, users } = req.body;
  if (!Array.isArray(users) || users.length === 0) {
    return res.status(400).json({ error: 'users[] is required.' });
  }
  const cache = {};
  const hashFn = (p) => cache[p] || (cache[p] = bcrypt.hashSync(p, 10));
  let created = 0;
  const skipped = [];
  // One transaction for the whole import: thousands of rows insert in a second or two.
  db.transaction(() => {
    users.forEach((row) => {
      const u = { ...row, role };
      const err = validateUser(u);
      if (err) { skipped.push({ identifier: row.identifier || '?', reason: err }); return; }
      try { insertUser(u, hashFn); created += 1; }
      catch (e) { skipped.push({ identifier: row.identifier, reason: isDup(e) ? 'already exists' : e.message }); }
    });
  })();
  return res.json({ created, skipped });
});

/**
 * PUT /api/admin/users/:id
 * Edits an existing user's name/department/year/class/email (not identifier
 * or password — use the dedicated password-reset endpoint for that).
 */
router.put('/users/:id', (req, res) => {
  const existing = db.prepare("SELECT * FROM users WHERE id = ? AND role IN ('student','staff')").get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'User not found.' });

  const merged = { ...existing, ...req.body, role: existing.role }; // role can't change via edit
  const err = validateUser({ ...merged, password: undefined });
  if (err) return res.status(400).json({ error: err });

  const dept = String(merged.department).trim().toUpperCase();
  const year = existing.role === 'student' ? String(merged.year).trim() : null;
  let classValue = null;
  if (existing.role === 'student') {
    classValue = String(merged.class || dept).trim().toUpperCase();
  } else if (merged.class && String(merged.class).trim()) {
    classValue = String(merged.class).trim().toUpperCase();
  }

  if (existing.role === 'student' && !String(merged.roll_number || '').trim()) return res.status(400).json({ error: 'Roll Number is required.' });
  db.prepare('UPDATE users SET name = ?, department = ?, year = ?, class = ?, email = ?, roll_number = ?, is_elite = ? WHERE id = ?').run(
    String(merged.name).trim(), dept, year, classValue, merged.email ? String(merged.email).trim() : null,
    existing.role === 'student' ? String(merged.roll_number).trim().toUpperCase() : null,
    existing.role === 'student' && Number(merged.is_elite) === 1 ? 1 : 0, existing.id
  );
  return res.json({ message: 'User updated.' });
});

router.put('/users/:id/password', (req, res) => {
  const { password } = req.body;
  if (!password || String(password).length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  const r = db
    .prepare("UPDATE users SET password_hash = ? WHERE id = ? AND role IN ('student','staff')")
    .run(bcrypt.hashSync(password, 10), req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'User not found.' });
  return res.json({ message: 'Password updated.' });
});

/**
 * DELETE /api/admin/users/:id
 * Soft delete: the account is deactivated (can no longer log in) but its
 * attendance history is kept intact for records/audit purposes. Use
 * POST /users/:id/restore to reactivate it later.
 */
router.delete('/users/:id', (req, res) => {
  const user = db.prepare("SELECT id FROM users WHERE id = ? AND role IN ('student','staff')").get(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(user.id);
  return res.json({ message: 'User deactivated. Their attendance history has been kept.' });
});

/** POST /api/admin/users/:id/restore - reactivates a previously deactivated account. */
router.post('/users/:id/restore', (req, res) => {
  const user = db.prepare("SELECT id FROM users WHERE id = ? AND role IN ('student','staff')").get(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  db.prepare('UPDATE users SET is_active = 1 WHERE id = ?').run(user.id);
  return res.json({ message: 'User reactivated.' });
});

/** GET /api/admin/percentage?start=&end=&department=&year= - per-student attendance % within a date range. */
router.get('/percentage', (req, res) => {
  const { start, end, department, year } = req.query;
  if (!start || !end) return res.status(400).json({ error: 'start and end query params are required.' });

  const rows = fetchReportRows({ start, end, department, year });
  const byStudent = new Map();
  for (const r of rows) {
    const key = r.student_id;
    if (!byStudent.has(key)) {
      byStudent.set(key, { identifier: r.student_id, name: r.student_name, department: r.department, year: r.year, class: r.class, total: 0, attended: 0 });
    }
    const s = byStudent.get(key);
    s.total += 1;
    if (r.status === 'PRESENT' || r.status === 'OD') s.attended += 1;
  }

  const students = Array.from(byStudent.values()).map((s) => ({
    ...s,
    percentage: s.total > 0 ? Math.round((s.attended / s.total) * 1000) / 10 : 0,
  })).sort((a, b) => a.percentage - b.percentage);

  const overallTotal = students.reduce((sum, s) => sum + s.total, 0);
  const overallAttended = students.reduce((sum, s) => sum + s.attended, 0);
  const overallPercentage = overallTotal > 0 ? Math.round((overallAttended / overallTotal) * 1000) / 10 : 0;

  return res.json({ students, overallPercentage, belowSeventyFive: students.filter((s) => s.percentage < 75).length });
});

// ---------- Staff attendance (admin view) ----------
const STAFF_COLUMNS = [
  { header: 'Staff ID', key: 'identifier', width: 16, pdfWidth: 90 },
  { header: 'Name', key: 'name', width: 26, pdfWidth: 160 },
  { header: 'Department', key: 'department', width: 14, pdfWidth: 90 },
  { header: 'Date', key: 'session_date', width: 14, pdfWidth: 100 },
  { header: 'Status', key: 'status', width: 12, pdfWidth: 90 },
  { header: 'Marked By', key: 'marked_by', width: 14, pdfWidth: 110 },
];

function fetchStaffAttendanceRows({ start, end, department }) {
  const clauses = ['sa.session_date BETWEEN ? AND ?'];
  const params = [start, end];
  if (department && department !== 'ALL') {
    clauses.push('u.department = ?');
    params.push(department);
  }
  return db
    .prepare(
      `SELECT u.identifier, u.name, u.department, sa.session_date, sa.status, sa.marked_by
       FROM staff_attendance sa
       JOIN users u ON u.id = sa.staff_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY sa.session_date ASC, u.identifier ASC`
    )
    .all(...params);
}

/** GET /api/admin/staff-attendance?start=&end=&department= */
router.get('/staff-attendance', (req, res) => {
  const { start, end, department } = req.query;
  if (!start || !end) return res.status(400).json({ error: 'start and end query params are required.' });
  const rows = fetchStaffAttendanceRows({ start, end, department });
  const summary = rows.reduce((acc, r) => { acc[r.status] = (acc[r.status] || 0) + 1; return acc; }, { PRESENT: 0, ABSENT: 0 });
  return res.json({ rows, summary, count: rows.length });
});

/** GET /api/admin/staff-attendance/export?start=&end=&department=&format=xlsx|pdf */
router.get('/staff-attendance/export', async (req, res) => {
  const { start, end, department, format } = req.query;
  if (!start || !end) return res.status(400).json({ error: 'start and end query params are required.' });
  const rows = fetchStaffAttendanceRows({ start, end, department });
  const filename = `staff_attendance_${start}_to_${end}`;
  const title = `Staff Attendance (${start} to ${end}${department && department !== 'ALL' ? ' · ' + department : ''})`;

  if ((format || 'xlsx').toLowerCase() === 'pdf') {
    return sendPdfReport(res, { rows, title, filename, columns: STAFF_COLUMNS });
  }
  return sendExcelReport(res, { rows, title, filename, columns: STAFF_COLUMNS });
});

// ---------- Session locks (view + emergency unlock) ----------

/**
 * GET /api/admin/session-locks?start=&end=&department=
 * Lists locked sessions in a date range so admin can find and undo a mistake.
 */
router.get('/session-locks', (req, res) => {
  const { start, end, department } = req.query;
  if (!start || !end) return res.status(400).json({ error: 'start and end query params are required.' });
  const clauses = ['session_date BETWEEN ? AND ?', 'is_locked = 1'];
  const params = [start, end];
  if (department && department !== 'ALL') { clauses.push('department = ?'); params.push(department); }
  const rows = db
    .prepare(`SELECT * FROM session_locks WHERE ${clauses.join(' AND ')} ORDER BY session_date DESC, session_type ASC`)
    .all(...params);
  return res.json({ locks: rows });
});

/**
 * POST /api/admin/session-locks/unlock
 * body: { session_date, session_type, department, class }
 * Reopens a session a staff member accidentally locked, so they can go back
 * and fix a mistake. `class` should be '' for a whole-department session lock.
 */
router.post('/session-locks/unlock', (req, res) => {
  const { session_date: sessionDate, session_type: sessionType, department, class: classKey } = req.body;
  if (!sessionDate || !sessionType || !department) {
    return res.status(400).json({ error: 'session_date, session_type and department are required.' });
  }
  const r = db
    .prepare('UPDATE session_locks SET is_locked = 0 WHERE session_date = ? AND session_type = ? AND department = ? AND class = ?')
    .run(sessionDate, sessionType, department, classKey || '');
  if (!r.changes) return res.status(404).json({ error: 'No matching locked session found.' });
  return res.json({ message: 'Session unlocked. Staff can now edit and resubmit it.' });
});

// ---------- Holiday calendar ----------

/** GET /api/admin/holidays?start=&end= - list holidays (optionally within a date range). */
router.get('/holidays', (req, res) => {
  const { start, end } = req.query;
  if (start && end) {
    return res.json({
      holidays: db.prepare('SELECT * FROM holidays WHERE date BETWEEN ? AND ? ORDER BY date').all(start, end),
    });
  }
  return res.json({ holidays: db.prepare('SELECT * FROM holidays ORDER BY date').all() });
});

/** POST /api/admin/holidays - body: { date, name } */
router.post('/holidays', (req, res) => {
  const { date, name } = req.body;
  if (!date || !name) return res.status(400).json({ error: 'date and name are required.' });
  try {
    db.prepare('INSERT INTO holidays (date, name, created_by) VALUES (?, ?, ?)').run(date, name.trim(), req.user.identifier);
    return res.status(201).json({ message: 'Holiday added.' });
  } catch (e) {
    if (isDup(e)) return res.status(409).json({ error: 'That date is already marked as a holiday.' });
    throw e;
  }
});

/** DELETE /api/admin/holidays/:id */
router.delete('/holidays/:id', (req, res) => {
  db.prepare('DELETE FROM holidays WHERE id = ?').run(req.params.id);
  return res.json({ message: 'Holiday removed.' });
});

// ---------- Weekly off days + working-day exceptions (e.g. a Saturday that is a working day) ----------

/** GET /api/admin/working-days - exceptions list + which weekdays are weekly off. */
router.get('/working-days', (req, res) => {
  return res.json({
    weeklyOffDays: weeklyOffDays().map((n) => DAY_NAMES[n]),
    weeklyOffNumbers: weeklyOffDays(),
    workingDays: db.prepare('SELECT * FROM working_days ORDER BY date DESC').all(),
  });
});

/** PUT /api/admin/weekly-off - body: { days: [0..6] } (0 = Sunday ... 6 = Saturday; [] = no weekly off day). */
router.put('/weekly-off', (req, res) => {
  const { days } = req.body;
  if (!Array.isArray(days) || !days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) {
    return res.status(400).json({ error: 'days must be a list of numbers from 0 (Sunday) to 6 (Saturday).' });
  }
  const saved = setWeeklyOffDays(days);
  return res.json({ message: 'Weekly off days saved.', weeklyOffNumbers: saved, weeklyOffDays: saved.map((n) => DAY_NAMES[n]) });
});

/** POST /api/admin/working-days - body: { date, note } */
router.post('/working-days', (req, res) => {
  const { date, note } = req.body;
  const wd = weekdayOf(date);
  if (Number.isNaN(wd)) return res.status(400).json({ error: 'Pick a valid date.' });
  if (!weeklyOffDays().includes(wd)) {
    return res.status(400).json({ error: `${DAY_NAMES[wd]} is already a normal working day, nothing to add.` });
  }
  try {
    db.prepare('INSERT INTO working_days (date, note, created_by) VALUES (?, ?, ?)').run(date, (note || '').trim() || null, req.user.identifier);
    return res.status(201).json({ message: `${date} (${DAY_NAMES[wd]}) is now a working day.` });
  } catch (e) {
    if (isDup(e)) return res.status(409).json({ error: 'That date is already marked as a working day.' });
    throw e;
  }
});

/** DELETE /api/admin/working-days/:id */
router.delete('/working-days/:id', (req, res) => {
  db.prepare('DELETE FROM working_days WHERE id = ?').run(req.params.id);
  return res.json({ message: 'Working-day exception removed.' });
});

// ---------- Backups (view + download from the browser) ----------

/** GET /api/admin/backups - daily backup files kept on the server + whether an off-computer copy folder is set. */
router.get('/backups', (req, res) => {
  return res.json({
    backups: listBackups(resolvedDbPath),
    keepDays: parseInt(process.env.BACKUP_KEEP_DAYS, 10) || 14,
    copyDirConfigured: !!process.env.BACKUP_COPY_DIR,
  });
});

/** GET /api/admin/backups/download/:name - download one of the daily backups. */
router.get('/backups/download/:name', (req, res) => {
  const full = dailyBackupPath(resolvedDbPath, req.params.name);
  if (!full) return res.status(404).json({ error: 'Backup not found.' });
  return res.download(full, req.params.name);
});

/** GET /api/admin/backups/now - takes a fresh snapshot right now and downloads it. */
router.get('/backups/now', async (req, res) => {
  let tmp;
  try {
    tmp = await createTempSnapshot(db, resolvedDbPath);
    return res.download(tmp, `attendance_backup_${todayStamp()}_${Date.now()}.db`, () => {
      fs.unlink(tmp, () => {});
    });
  } catch (err) {
    if (tmp) fs.unlink(tmp, () => {});
    console.error(err);
    return res.status(500).json({ error: 'Could not create a backup right now.' });
  }
});

// ---------- Low-attendance email notifications ----------

/**
 * POST /api/admin/low-attendance/notify
 * body: { start, end, department, year, threshold }
 * Emails every student below the threshold (default 75%) who has an email
 * address on file. Returns a summary of what happened; does nothing (and
 * says so clearly) if SMTP isn't configured in .env.
 */
router.post('/low-attendance/notify', async (req, res) => {
  const { start, end, department, year, threshold } = req.body;
  if (!start || !end) return res.status(400).json({ error: 'start and end are required.' });

  const rows = fetchReportRows({ start, end, department, year });
  const byStudent = new Map();
  for (const r of rows) {
    if (!byStudent.has(r.student_id)) {
      byStudent.set(r.student_id, { identifier: r.student_id, name: r.student_name, department: r.department, total: 0, attended: 0 });
    }
    const s = byStudent.get(r.student_id);
    s.total += 1;
    if (r.status === 'PRESENT' || r.status === 'OD') s.attended += 1;
  }
  const limit = Number(threshold) || 75;
  const below = Array.from(byStudent.values())
    .map((s) => ({ ...s, percentage: s.total > 0 ? Math.round((s.attended / s.total) * 1000) / 10 : 0 }))
    .filter((s) => s.percentage < limit);

  // Attach each student's email from the users table
  const withEmail = below.map((s) => {
    const u = db.prepare("SELECT email FROM users WHERE identifier = ? AND role = 'student'").get(s.identifier);
    return { ...s, email: u ? u.email : null };
  });

  const result = await sendLowAttendanceEmails(withEmail, limit);
  return res.json(result);
});

module.exports = router;
