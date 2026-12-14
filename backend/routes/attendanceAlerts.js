const express = require('express');
const { db } = require('../db/init');
const { verifyToken, requireRole } = require('../middleware/auth');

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

// GET /api/alerts/attendance?threshold=75
router.get('/', (req, res) => {
  const threshold = Number(req.query.threshold) || 75;
  const start = req.query.start || '0000-01-01';
  const end = req.query.end || '9999-12-31';
  const { department, cls } = scopeOf(req);

  const clauses = ["u.role = 'student'", 'u.is_active = 1', 'a.session_date BETWEEN ? AND ?'];
  const params = [start, end];
  if (department) {
    clauses.push('u.department = ?');
    params.push(department);
  }
  if (cls) {
    clauses.push('u.class = ?');
    params.push(cls);
  }

  const rows = db
    .prepare(
      `SELECT u.id, u.identifier, u.name, u.department, u.year, u.class, u.email,
              COUNT(*) AS total,
              SUM(CASE WHEN a.status IN ('PRESENT','OD') THEN 1 ELSE 0 END) AS attended
       FROM attendance a
       JOIN users u ON u.id = a.student_id
       WHERE ${clauses.join(' AND ')}
       GROUP BY u.id`
    )
    .all(...params);

  const alerts = rows
    .map((r) => ({ ...r, percentage: Math.round((r.attended / r.total) * 1000) / 10 }))
    .filter((r) => r.percentage < threshold)
    .map((r) => ({ ...r, level: r.percentage < threshold - 15 ? 'CRITICAL' : 'WARNING' }))
    .sort((a, b) => a.percentage - b.percentage);

  return res.json({ threshold, count: alerts.length, alerts });
});

module.exports = router;