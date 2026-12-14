require('dotenv').config();
const http = require('http');
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');

const { db, initDb, resolvedDbPath } = require('./db/init');
const { scheduleDailyBackup } = require('./utils/backup');

// Initialize (and seed, if empty) the SQLite database before mounting routes
initDb();

// Back up the database once a day automatically (kept for BACKUP_KEEP_DAYS days).
scheduleDailyBackup(db, resolvedDbPath);

const authRoutes = require('./routes/auth');
const studentRoutes = require('./routes/student');
const staffRoutes = require('./routes/staff');
const adminRoutes = require('./routes/admin');
const attendanceAlertsRoutes = require('./routes/attendanceAlerts');
const absenteeDetectionRoutes = require('./routes/absenteeDetection');
const suspiciousActivityRoutes = require('./routes/suspiciousActivity');

const app = express();

app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN || 'http://localhost:3000',
    credentials: true,
  })
);
app.use(express.json({ limit: '2mb' })); // 2mb comfortably fits a bulk import of several thousand users

// Trust the first proxy hop so req.ip reflects X-Forwarded-For when deployed
// behind a reverse proxy / load balancer.
app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);

// ---------- Rate limiting ----------
// Login brute-force protection lives in utils/loginGuard.js (counts failed attempts per
// account, not per IP — the whole college shares one public IP).
//
// OTP / class-code endpoints: a 6-digit code can't be guessed in bulk, so each LOGGED-IN
// USER gets their own small allowance. Keyed by user id (not IP) for the same reason.
function perUserKey(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(header.slice(7), process.env.JWT_SECRET);
      return `user:${payload.id}`;
    } catch (err) {
      // fall through
    }
  }
  return 'anonymous'; // unauthenticated requests are rejected with 401 anyway
}

const codeLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: parseInt(process.env.CODE_ATTEMPTS_PER_10_MIN, 10) || 40,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: perUserKey,
  message: { error: 'Too many attempts. Please wait a few minutes and try again.' },
});
app.use(['/api/student/checkin', '/api/staff/class-code', '/api/staff/attendance/checkin'], codeLimiter);

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/alerts/attendance', attendanceAlertsRoutes);
app.use('/api/alerts/absentee', absenteeDetectionRoutes);
app.use('/api/alerts/suspicious', suspiciousActivityRoutes);

// Centralized error handler (catches any synchronous throws in route handlers)
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error.' });
});

app.use((req, res) => {
  res.status(404).json({ error: 'Route not found.' });
});

const PORT = process.env.PORT || 5000;
// A large accept queue (backlog) matters at 8:30 AM: thousands of phones connecting in the
// same few seconds would otherwise overflow Node's default queue of 511 and get dropped.
http.createServer(app).listen({ port: PORT, backlog: 4096 }, () => {
  // eslint-disable-next-line no-console
  console.log(`Smart Attendance API running on http://localhost:${PORT}`);
});
