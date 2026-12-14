const express = require('express');
const { db } = require('../db/init');
const { verifyToken, requireRole } = require('../middleware/auth');
const { todayDateString } = require('../utils/timeCheck');
const { getHoliday } = require('../utils/holidays');

const router = express.Router();

router.use(verifyToken, requireRole('admin', 'staff'));

function scopeOf(req) {
  if (req.user.role === 'staff') {
    return { department: req.user.department, cls: req.user.class || null };
  }
  const { department, class: cls } = req.query;
  return {
    department: department && department !== 'ALL' ? department : null,
    cls: cls || null,
  };
}

// GET /api/alerts/absentee/today?session=morning
router.get('/today', (req, res) => {
  const date = req.query.date || todayDateString();
  const session = req.query.session === 'afternoon' ? 'afternoon' : 'morning';
  const { department, cls } = scopeOf(req);

  const holiday = getHoliday(date);
  if (holiday) {
    return res.json({ date, session, holiday: holiday.name, count: 0, absentees: [] });
  }

  const clauses = ["u.role = 'student'", 'u.is_active = 1'];
  const params = [date, session];
  if (department) {
    clauses.push('u.department = ?');
    params.push(department);
  }
  if (cls) {
    clauses.push('u.class = ?');
    params.push(cls);
  }

  const absentees = db
    .prepare(
      `SELECT u.id, u.identifier, u.name, u.department, u.year, u.class,
              COALESCE(a.status, 'NOT MARKED') AS status
       FROM users u
       LEFT JOIN attendance a
         ON a.student_id = u.id AND a.session_date = ? AND a.session_type = ?
       WHERE ${clauses.join(' AND ')}
         AND (a.status IS NULL OR a.status = 'ABSENT')
       ORDER BY u.department, u.class, u.name`
    )
    .all(...params);

  return res.json({ date, session, count: absentees.length, absentees });
});

// GET /api/alerts/absentee/consecutive?days=3
router.get('/consecutive', (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 3, 2), 15);
  const { department, cls } = scopeOf(req);

  const dates = db
    .prepare(
      `SELECT DISTINCT session_date FROM attendance
       WHERE session_type = 'morning' AND session_date <= ?
       ORDER BY session_date DESC LIMIT ?`
    )
    .all(todayDateString(), days)
    .map((r) => r.session_date);

  if (dates.length < days) {
    return res.json({ days, dates, count: 0, students: [] });
  }

  const clauses = ["u.role = 'student'", 'u.is_active = 1'];
  const params = [...dates];
  if (department) {
    clauses.push('u.department = ?');
    params.push(department);
  }
  if (cls) {
    clauses.push('u.class = ?');
    params.push(cls);
  }

  const marks = dates.map(() => '?').join(',');
  const students = db
    .prepare(
      `SELECT u.id, u.identifier, u.name, u.department, u.year, u.class, u.email,
              COUNT(*) AS absent_days
       FROM attendance a
       JOIN users u ON u.id = a.student_id
       WHERE a.session_type = 'morning'
         AND a.status = 'ABSENT'
         AND a.session_date IN (${marks})
         AND ${clauses.join(' AND ')}
       GROUP BY u.id
       HAVING absent_days = ${dates.length}
       ORDER BY u.department, u.class, u.name`
    )
    .all(...params);

  return res.json({ days, dates, count: students.length, students });
});

module.exports = router;