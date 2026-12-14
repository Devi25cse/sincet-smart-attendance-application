const pool = require('../db/postgres');
const DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday'
];

/**
 * Weekly off days:
 * 1. Admin database setting
 * 2. .env WEEKLY_OFF_DAYS
 * 3. Default Saturday + Sunday
 */
async function weeklyOffDays() {
  const result = await pool.query(
    "SELECT value FROM settings WHERE key = $1",
    ['weekly_off_days']
  );

  let raw;

  if (result.rows.length > 0) {
    raw = result.rows[0].value;
  } else {
    raw =
      process.env.WEEKLY_OFF_DAYS === undefined
        ? '0,6'
        : process.env.WEEKLY_OFF_DAYS;
  }

  return String(raw)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number)
    .filter(
      (n) => Number.isInteger(n) && n >= 0 && n <= 6
    );
}

/**
 * Saves weekly off days.
 */
async function setWeeklyOffDays(days) {
  const clean = Array.from(new Set(days))
    .sort((a, b) => a - b);

  await pool.query(
    `INSERT INTO settings (key, value)
     VALUES ($1, $2)
     ON CONFLICT (key)
     DO UPDATE SET value = EXCLUDED.value`,
    ['weekly_off_days', clean.join(',')]
  );

  return clean;
}

/**
 * Returns weekday (0-6).
 */
function weekdayOf(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) {
    return NaN;
  }

  const [y, m, d] = dateStr.split('-').map(Number);

  const date = new Date(y, m - 1, d);

  if (
    date.getFullYear() !== y ||
    date.getMonth() !== m - 1 ||
    date.getDate() !== d
  ) {
    return NaN;
  }

  return date.getDay();
}

/**
 * Returns holiday information or null.
 */
async function getHoliday(date) {
  const holidayResult = await pool.query(
    'SELECT * FROM holidays WHERE date = $1',
    [date]
  );

  if (holidayResult.rows.length > 0) {
    return holidayResult.rows[0];
  }

  const wd = weekdayOf(date);

  if (Number.isNaN(wd)) {
    return null;
  }

  const offDays = await weeklyOffDays();

  if (offDays.includes(wd)) {
    const workingResult = await pool.query(
      'SELECT 1 AS x FROM working_days WHERE date = $1',
      [date]
    );

    if (workingResult.rows.length === 0) {
      return {
        name: `${DAY_NAMES[wd]} (weekly off)`,
        weekly: true
      };
    }
  }

  return null;
}

module.exports = {
  getHoliday,
  weeklyOffDays,
  setWeeklyOffDays,
  weekdayOf,
  DAY_NAMES
};
