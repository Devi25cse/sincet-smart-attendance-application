const { db } = require('../db/init');

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Weekly off days (0 = Sunday ... 6 = Saturday). Order of precedence:
 *  1. what the admin saved in Admin > Holidays (stored in the database),
 *  2. WEEKLY_OFF_DAYS in .env,
 *  3. default: Saturday + Sunday.
 * A specific off day can be turned into a working day from Admin > Holidays.
 */
function weeklyOffDays() {
  let raw;
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'weekly_off_days'").get();
    raw = row ? row.value : undefined;
  } catch (err) {
    raw = undefined;
  }
  if (raw === undefined) raw = process.env.WEEKLY_OFF_DAYS === undefined ? '0,6' : process.env.WEEKLY_OFF_DAYS;
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
}

/** Saves the weekly off days chosen by the admin (empty array = no weekly off day). */
function setWeeklyOffDays(days) {
  const clean = Array.from(new Set(days)).sort((a, b) => a - b);
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('weekly_off_days', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(clean.join(','));
  return clean;
}

/** Day of week (0-6) for a 'YYYY-MM-DD' string, or NaN if the string is malformed. */
function weekdayOf(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) return NaN;
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

/**
 * Returns { name } if attendance must NOT be taken on this date, otherwise null.
 *  1. An explicit holiday (Admin > Holidays) always wins.
 *  2. Otherwise a weekly off day (e.g. Sunday/Saturday) counts as a holiday,
 *     unless the admin marked that exact date as a working day.
 */
function getHoliday(date) {
  const row = db.prepare('SELECT * FROM holidays WHERE date = ?').get(date);
  if (row) return row;

  const wd = weekdayOf(date);
  if (weeklyOffDays().includes(wd)) {
    const working = db.prepare('SELECT 1 AS x FROM working_days WHERE date = ?').get(date);
    if (!working) return { name: `${DAY_NAMES[wd]} (weekly off)`, weekly: true };
  }
  return null;
}

module.exports = { getHoliday, weeklyOffDays, setWeeklyOffDays, weekdayOf, DAY_NAMES };
