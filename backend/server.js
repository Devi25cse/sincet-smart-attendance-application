require('dotenv').config();

const http = require('http');
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');

// PostgreSQL connection
const pool = require('./db/postgres');

// Routes
const authRoutes = require('./routes/auth');
const studentRoutes = require('./routes/student');
const staffRoutes = require('./routes/staff');
const adminRoutes = require('./routes/admin');
const analyticsRoutes = require('./routes/analytics');

const app = express();

// CORS
app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN || 'http://localhost:3000',
    credentials: true,
  })
);

// Body parser
app.use(express.json({ limit: '2mb' }));

// Trust proxy
app.set(
  'trust proxy',
  process.env.TRUST_PROXY === 'true' ? 1 : false
);

// Rate limiting key
function perUserKey(req) {
  const header = req.headers.authorization || '';

  if (header.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(
        header.slice(7),
        process.env.JWT_SECRET
      );

      return `user:${payload.id}`;
    } catch (err) {
      // Use anonymous key for invalid token
    }
  }

  return 'anonymous';
}

// Check-in rate limiter
const codeLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: parseInt(process.env.CODE_ATTEMPTS_PER_10_MIN, 10) || 40,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: perUserKey,
  message: {
    error: 'Too many attempts. Please wait a few minutes and try again.'
  },
});

app.use(
  [
    '/api/student/checkin',
    '/api/staff/class-code',
    '/api/staff/attendance/checkin'
  ],
  codeLimiter
);

// Health check - verifies Neon connection
app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');

    res.json({
      status: 'ok',
      database: 'connected',
      time: new Date().toISOString()
    });

  } catch (error) {
    console.error('[Health Check]', error.message);

    res.status(503).json({
      status: 'error',
      database: 'disconnected'
    });
  }
});

// API routes
app.use('/api/auth', authRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/analytics', analyticsRoutes);

// Global error handler
app.use((err, req, res, next) => {
  console.error('[Server Error]', err);

  res.status(500).json({
    error: 'Internal server error.'
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    error: 'Route not found.'
  });
});

// Start server
const PORT = process.env.PORT || 5000;

const server = http.createServer(app);

server.listen(
  {
    port: PORT,
    backlog: 4096
  },
  () => {
    console.log(
      `Smart Attendance API running on port ${PORT}`
    );
  }
);

// Graceful shutdown
async function shutdown() {
  console.log('Shutting down server...');

  server.close(async () => {
    try {
      await pool.end();
      console.log('PostgreSQL connection closed.');
      process.exit(0);
    } catch (error) {
      console.error('Shutdown error:', error.message);
      process.exit(1);
    }
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);