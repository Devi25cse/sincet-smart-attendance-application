/**
 * Brute-force protection that only counts FAILED logins.
 *
 * Why not a plain per-IP limiter: the whole college sits behind one public IP,
 * so a per-IP cap would lock out every student after the first few logins.
 * Instead we count failures per account (10 wrong passwords -> that one account
 * waits 15 minutes) and apply only a very high ceiling per IP (stops one machine
 * from guessing across thousands of accounts). Successful logins never count.
 */
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS_PER_ACCOUNT = parseInt(process.env.LOGIN_MAX_FAILS_PER_ACCOUNT, 10) || 10;
const MAX_FAILS_PER_IP = parseInt(process.env.LOGIN_MAX_FAILS_PER_IP, 10) || 1000;

const fails = new Map(); // key -> { count, resetAt }

function current(key) {
  const entry = fails.get(key);
  if (!entry) return 0;
  if (entry.resetAt <= Date.now()) {
    fails.delete(key);
    return 0;
  }
  return entry.count;
}

function isBlocked(accountKey, ipKey) {
  return current(accountKey) >= MAX_FAILS_PER_ACCOUNT || current(ipKey) >= MAX_FAILS_PER_IP;
}

function recordFailure(accountKey, ipKey) {
  [accountKey, ipKey].forEach((key) => {
    const entry = fails.get(key);
    if (!entry || entry.resetAt <= Date.now()) fails.set(key, { count: 1, resetAt: Date.now() + WINDOW_MS });
    else entry.count += 1;
  });
}

function clearAccount(accountKey) {
  fails.delete(accountKey);
}

// Housekeeping so the map can't grow forever.
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of fails) if (entry.resetAt <= now) fails.delete(key);
}, 5 * 60 * 1000).unref();

module.exports = { isBlocked, recordFailure, clearAccount };
