const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db } = require('../db/init');
const { verifyToken } = require('../middleware/auth');
const { verifyPassword } = require('../utils/passwordPool');
const { isBlocked, recordFailure, clearAccount } = require('../utils/loginGuard');

const router = express.Router();

/** Students stay logged in longer (they would otherwise all log in again every single morning). */
function tokenLifetime(role) {
  if (role === 'student') return process.env.JWT_EXPIRES_IN_STUDENT || '30d';
  return process.env.JWT_EXPIRES_IN || '8h';
}

/**
 * POST /api/auth/login
 * body: { identifier, password, role }
 * role must be one of 'student' | 'staff' | 'admin'
 */
router.post('/login', async (req, res) => {
  try {
    const { identifier, password, role } = req.body;

    if (!identifier || !password || !role) {
      return res.status(400).json({ error: 'identifier, password and role are required.' });
    }
    if (!['student', 'staff', 'admin'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role.' });
    }

    const accountKey = `${role}:${String(identifier).toUpperCase()}`;
    const ipKey = `ip:${req.ip}`;
    if (isBlocked(accountKey, ipKey)) {
      return res.status(429).json({ error: 'Too many failed login attempts. Please wait 15 minutes and try again.' });
    }

    const user = db
      .prepare('SELECT * FROM users WHERE UPPER(identifier) = UPPER(?) AND role = ?')
      .get(identifier, role);

    if (!user) {
      recordFailure(accountKey, ipKey);
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    if (!user.is_active) {
      return res.status(403).json({ error: 'This account has been deactivated. Contact your admin.' });
    }

    const passwordOk = await verifyPassword(password, user.password_hash);
    if (!passwordOk) {
      recordFailure(accountKey, ipKey);
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    clearAccount(accountKey);

    const tokenPayload = {
      id: user.id,
      identifier: user.identifier,
      role: user.role,
      name: user.name,
      department: user.department,
      class: user.class,
    };

    const token = jwt.sign(tokenPayload, process.env.JWT_SECRET, { expiresIn: tokenLifetime(user.role) });

    return res.json({ token, user: tokenPayload });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Login failed. Please try again.' });
  }
});

/**
 * GET /api/auth/me
 * Lightweight check used by the frontend to validate a stored token.
 */
router.get('/me', verifyToken, (req, res) => {
  return res.json({ user: req.user });
});

/**
 * PUT /api/auth/change-password
 * body: { currentPassword, newPassword }
 * Any logged-in user (student/staff/admin) can change their own password.
 */
router.put('/change-password', verifyToken, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current and new password are required.' });
    }
    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!user || !(await verifyPassword(currentPassword, user.password_hash))) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(newPassword, 10), user.id);
    return res.json({ message: 'Password changed successfully.' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Could not change password. Please try again.' });
  }
});

module.exports = router;
