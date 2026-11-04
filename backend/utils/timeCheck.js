/**
 * Attendance time-window rules.
 * Uses the server's local time.
 */

function parseHHMM(str, fallback) {
  if (!str) return fallback;

  const [h, m] = str.split(':').map(Number);

  if (
    Number.isNaN(h) ||
    Number.isNaN(m) ||
    h < 0 ||
    h > 23 ||
    m < 0 ||
    m > 59
  ) {
    return fallback;
  }

  return { h, m };
}

function minutesSinceMidnight(date = new Date()) {
  return date.getHours() * 60 + date.getMinutes();
}

function toMinutes({ h, m }) {
  return h * 60 + m;
}

function getConfig() {
  return {
    morningStart: parseHHMM(
      process.env.ATTENDANCE_MORNING_START,
      { h: 9, m: 15 }
    ),

    morningEnd: parseHHMM(
      process.env.ATTENDANCE_MORNING_END,
      { h: 10, m: 15 }
    ),

    afternoonStart: parseHHMM(
      process.env.ATTENDANCE_AFTERNOON_START,
      { h: 13, m: 15 }
    ),

    afternoonEnd: parseHHMM(
      process.env.ATTENDANCE_AFTERNOON_END,
      { h: 14, m: 15 }
    ),
  };
}

// Morning attendance: 9:15 AM to 10:15 AM
function isWithinStudentMorningWindow(now = new Date()) {
  const config = getConfig();
  const current = minutesSinceMidnight(now);

  return (
    current >= toMinutes(config.morningStart) &&
    current <= toMinutes(config.morningEnd)
  );
}

// Compatibility function used by student.js
function isBeforeStudentCheckinDeadline(now = new Date()) {
  return isWithinStudentMorningWindow(now);
}

// Staff morning attendance
function isWithinStaffMorningWindow(now = new Date()) {
  return isWithinStudentMorningWindow(now);
}

// Staff afternoon attendance: 1:15 PM to 2:15 PM
function isWithinStaffAfternoonWindow(now = new Date()) {
  const config = getConfig();
  const current = minutesSinceMidnight(now);

  return (
    current >= toMinutes(config.afternoonStart) &&
    current <= toMinutes(config.afternoonEnd)
  );
}

// Check attendance session time
function isWithinStaffWindow(sessionType, now = new Date()) {
  if (sessionType === 'morning') {
    return isWithinStaffMorningWindow(now);
  }

  if (sessionType === 'afternoon') {
    return isWithinStaffAfternoonWindow(now);
  }

  return false;
}

// Today's date
function todayDateString(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');

  return `${y}-${m}-${d}`;
}

module.exports = {
  isBeforeStudentCheckinDeadline,
  isWithinStudentMorningWindow,
  isWithinStaffMorningWindow,
  isWithinStaffAfternoonWindow,
  isWithinStaffWindow,
  todayDateString,
  getConfig,
};