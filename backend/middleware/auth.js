const jwt = require('jsonwebtoken');
const pool = require('../db/postgres');

async function verifyToken(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ')
    ? header.slice(7)
    : null;

  if (!token) {
    return res.status(401).json({
      error: 'Authentication token missing.'
    });
  }

  let payload;

  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    return res.status(401).json({
      error: 'Invalid or expired token.'
    });
  }

  try {
    const result = await pool.query(
      'SELECT is_active FROM users WHERE id = $1',
      [payload.id]
    );

    const user = result.rows[0];

    if (!user || !user.is_active) {
      return res.status(401).json({
        error: 'This account is no longer active.'
      });
    }

    req.user = payload;
    return next();

  } catch (err) {
    console.error('Authentication error:', err);

    return res.status(500).json({
      error: 'Authentication check failed.'
    });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        error: 'You do not have permission to perform this action.'
      });
    }

    return next();
  };
}

module.exports = {
  verifyToken,
  requireRole
};
