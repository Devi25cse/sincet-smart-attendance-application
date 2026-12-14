const express = require('express');
const { db } = require('../db/init');
const { verifyToken, requireRole } = require('../middleware/auth');
const { todayDateString } = require('../utils/timeCheck');

const router = express.Router();

// Security alerts are for admin only
router.use(verifyToken, requireRole('admin'));

// GET /api/alerts/suspicious/otp-failures?min=3
router.get('/otp-failures', (req, res) => {
  const date = req.query.date || todayDateString();
  const min = Math.max(parseInt(req.query.min, 10) || 3, 1);

  const rows = db
    .prepare(
      `SELECT u.id, u.identifier, u.name, u.role, u.department, u.class,
              COUNT(*) AS otp_requests,
              SUM(o.verified) AS verified_count
       FROM otp_codes o
       JOIN users u ON u.id = o.student_id
       WHERE o.session_date = ?
       GROUP BY u.id
       HAVING otp_requests >= ? AND verified_count = 0
       ORDER BY otp_requests DESC`
    )
    .all(date, min);

  return res.json({ date, min, count: rows.length, alerts: rows });
});

// GET /api/alerts/suspicious/rapid-checkins?min=10
router.get('/rapid-checkins', (req, res) => {
  const date = req.query.date || todayDateString();
  const min = Math.max(parseInt(req.query.min, 10) || 10, 2);

  const rows = db
    .prepare(
      `SELECT session_type, substr(marked_at, 1, 16) AS minute, COUNT(*) AS checkins
       FROM attendance
       WHERE session_date = ?
         AND status = 'PRESENT'
         AND marked_by IN ('SELF', 'CLASS_CODE')
         AND marked_at IS NOT NULL
       GROUP BY session_type, minute
       HAVING checkins >= ?
       ORDER BY checkins DESC`
    )
    .all(date, min);

  return res.json({ date, min, count: rows.length, alerts: rows });
});

// GET /api/alerts/suspicious/staff-overrides
router.get('/staff-overrides', (req, res) => {
  const date = req.query.date || todayDateString();

  const rows = db
    .prepare(
      `SELECT marked_by AS staff_identifier, session_type, COUNT(*) AS changes
       FROM attendance
       WHERE session_date = ?
         AND marked_by IS NOT NULL
         AND marked_by NOT IN ('SELF', 'CLASS_CODE')
       GROUP BY marked_by, session_type
       ORDER BY changes DESC`
    )
    .all(date);

  return res.json({ date, count: rows.length, alerts: rows });
});

module.exports = router;