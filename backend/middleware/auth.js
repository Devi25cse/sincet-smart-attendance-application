const jwt = require('jsonwebtoken');
const { db } = require('../db/init');

const activeCheck = db.prepare('SELECT is_active FROM users WHERE id = ?');

function verifyToken(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: 'Authentication token missing.' });
  }

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }

  // A deactivated (or removed) account stops working immediately, even though
  // its token (students get long-lived ones) hasn't expired yet.
  const row = activeCheck.get(payload.id);
  if (!row || !row.is_active) {
    return res.status(401).json({ error: 'This account is no longer active.' });
  }

  req.user = payload;
  return next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have permission to perform this action.' });
    }
    return next();
  };
}

module.exports = { verifyToken, requireRole };
