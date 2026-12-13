const express = require('express');
const { db } = require('../db/init');
const { verifyToken, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(verifyToken, requireRole('student', 'staff', 'admin'));

function attendanceForStudent(studentId) {
  const student = db.prepare(`SELECT id, identifier, roll_number, name, department, year, class, email, is_elite
    FROM users WHERE id = ? AND role = 'student' AND is_active = 1`).get(studentId);
  if (!student) return null;

  const rows = db.prepare(`SELECT session_date, session_type, status, marked_by, marked_at
    FROM attendance WHERE student_id = ? ORDER BY session_date DESC, session_type`).all(studentId);
  const total = rows.length;
  const present = rows.filter(r => r.status === 'PRESENT').length;
  const od = rows.filter(r => r.status === 'OD').length;
  const absent = rows.filter(r => r.status === 'ABSENT').length;
  const attended = present + od;
  const percentage = total ? Math.round(attended / total * 1000) / 10 : 0;
  const morning = rows.filter(r => r.session_type === 'morning');
  const afternoon = rows.filter(r => r.session_type === 'afternoon');
  const monthMap = new Map();
  rows.forEach(r => {
    const month = String(r.session_date).slice(0, 7);
    if (!monthMap.has(month)) monthMap.set(month, { month, total: 0, present: 0, absent: 0, od: 0 });
    const m = monthMap.get(month); m.total += 1;
    if (r.status === 'PRESENT') m.present += 1;
    if (r.status === 'ABSENT') m.absent += 1;
    if (r.status === 'OD') m.od += 1;
  });
  const risk = total === 0 ? 'NO_DATA' : percentage >= 85 ? 'GOOD' : percentage >= 75 ? 'WARNING' : percentage >= 65 ? 'ALERT' : 'CRITICAL';
  return {
    profile: { ...student, category: student.is_elite ? 'Elite' : 'Non-Elite' },
    summary: { totalSessions: total, present, absent, od, attended, percentage, risk,
      morning: { total: morning.length, present: morning.filter(r => r.status === 'PRESENT' || r.status === 'OD').length },
      afternoon: { total: afternoon.length, present: afternoon.filter(r => r.status === 'PRESENT' || r.status === 'OD').length } },
    monthly: [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month)),
    history: rows
  };
}

function canViewStudent(req, student) {
  if (!student) return false;
  if (req.user.role === 'admin') return true;
  if (req.user.role === 'student') return Number(req.user.id) === Number(student.id);
  if (req.user.role === 'staff') {
    if (req.user.department !== student.department) return false;
    return !req.user.class || req.user.class === student.class;
  }
  return false;
}

router.get('/me', requireRole('student'), (req, res) => {
  const result = attendanceForStudent(req.user.id);
  if (!result) return res.status(404).json({ error: 'Student profile not found.' });
  return res.json(result);
});

router.get('/student/:rollNumber', requireRole('staff', 'admin'), (req, res) => {
  const student = db.prepare(`SELECT id, department, class FROM users
    WHERE role = 'student' AND roll_number = ? AND is_active = 1`).get(String(req.params.rollNumber).trim().toUpperCase());
  if (!student) return res.status(404).json({ error: 'Student register number not found.' });
  if (!canViewStudent(req, student)) return res.status(403).json({ error: 'You do not have permission to view this student.' });
  return res.json(attendanceForStudent(student.id));
});

router.get('/overview', requireRole('staff', 'admin'), (req, res) => {
  const where = ["u.role = 'student'", 'u.is_active = 1'];
  const params = [];
  if (req.user.role === 'staff') {
    where.push('u.department = ?'); params.push(req.user.department);
    if (req.user.class) { where.push('u.class = ?'); params.push(req.user.class); }
  } else {
    if (req.query.department && req.query.department !== 'ALL') { where.push('u.department = ?'); params.push(req.query.department); }
    if (req.query.year && req.query.year !== 'ALL') { where.push('u.year = ?'); params.push(req.query.year); }
  }
  const students = db.prepare(`SELECT u.id, u.identifier, u.name, u.department, u.year, u.class,
    COUNT(a.id) AS total, SUM(CASE WHEN a.status IN ('PRESENT','OD') THEN 1 ELSE 0 END) AS attended
    FROM users u LEFT JOIN attendance a ON a.student_id = u.id
    WHERE ${where.join(' AND ')} GROUP BY u.id ORDER BY u.identifier`).all(...params);
  const list = students.map(s => ({ ...s, percentage: s.total ? Math.round(s.attended / s.total * 1000) / 10 : 0 }));
  const count = list.length;
  const avg = count ? Math.round(list.reduce((sum, s) => sum + s.percentage, 0) / count * 10) / 10 : 0;
  return res.json({ totalStudents: count, averageAttendance: avg,
    good: list.filter(s => s.percentage >= 85).length,
    warning: list.filter(s => s.percentage >= 75 && s.percentage < 85).length,
    alert: list.filter(s => s.percentage >= 65 && s.percentage < 75).length,
    critical: list.filter(s => s.percentage < 65).length, students: list });
});

router.post('/ai-insights', async (req, res) => {
  const rollNumber = req.user.role === 'student' ? String(db.prepare('SELECT roll_number FROM users WHERE id = ?').get(req.user.id)?.roll_number || '') : String(req.body.rollNumber || '').trim().toUpperCase();
  if (!rollNumber) return res.status(400).json({ error: 'Roll Number is required.' });
  const student = db.prepare(`SELECT id, department, class FROM users WHERE role='student' AND roll_number=? AND is_active=1`).get(rollNumber);
  if (!student) return res.status(404).json({ error: 'Student not found.' });
  if (!canViewStudent(req, student)) return res.status(403).json({ error: 'You do not have permission to analyse this student.' });
  const data = attendanceForStudent(student.id);
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(503).json({ error: 'Gemini is not configured. Add GEMINI_API_KEY to backend/.env.' });
  try {
    const prompt = `You are an attendance support assistant for a college. Analyse these attendance statistics and give concise, practical, encouraging suggestions. Do not invent facts. Mention that this is guidance, not an official decision. Data: ${JSON.stringify({ department: data.profile.department, year: data.profile.year, class: data.profile.class, summary: data.summary, monthly: data.monthly })}. Respond in simple English with: Current status, Main observation, 3 action suggestions.`;
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=' + encodeURIComponent(apiKey), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 500 } })
    });
    const payload = await response.json();
    if (!response.ok) {
      console.error('[Gemini API]', payload.error?.message || response.status);
      return res.status(502).json({ error: 'Gemini could not generate insights. Check the API key and quota.' });
    }
    const insight = payload.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('\n').trim();
    if (!insight) return res.status(502).json({ error: 'Gemini returned an empty response.' });
    return res.json({ rollNumber, insight, generatedBy: 'Gemini 2.5 Flash' });
  } catch (error) {
    console.error('[Gemini request]', error.message);
    return res.status(502).json({ error: 'Unable to connect to Gemini right now.' });
  }
});

module.exports = router;
