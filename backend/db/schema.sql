-- ==========================================================
-- SINCET Smart Attendance App - Database Schema (SQLite)
-- Re-run safely on every start (CREATE ... IF NOT EXISTS).
-- Older database files are upgraded by the migrate*() functions in db/init.js.
-- ==========================================================

-- USERS: students, staff and admins live in one table, distinguished by `role`.
-- `identifier` is the Student ID / Staff ID / Admin ID used to log in.
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  role          TEXT NOT NULL CHECK(role IN ('student','staff','admin')),
  identifier    TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  department    TEXT,                               -- one of: S&H, AIDS, AIML, CSE, ECE, EEE, IT, MECH
  year          TEXT,                                -- student's academic year: '1'..'4' (NULL for staff/admin)
  class         TEXT,                                -- e.g. 'CSE-A'. Students: their section. Staff: optional class-only login.
  email         TEXT,                                -- optional, used for low-attendance email alerts
  roll_number   TEXT,                                -- separate student register / roll number
  is_active     INTEGER NOT NULL DEFAULT 1,          -- soft delete: 0 = deactivated, attendance history is kept
  created_at    TEXT DEFAULT CURRENT_TIMESTAMP
);

-- VENUES: campus locations (GPS point + radius) where self check-in is allowed.
CREATE TABLE IF NOT EXISTS venues (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL,
  latitude        REAL,
  longitude       REAL,
  radius_meters   INTEGER DEFAULT 60,
  department      TEXT,                              -- optional: restrict this location to one department (NULL = everyone)
  subnet          TEXT                               -- legacy, unused
);

-- ATTENDANCE: one row per student per session (date + morning/afternoon)
CREATE TABLE IF NOT EXISTS attendance (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id    INTEGER NOT NULL REFERENCES users(id),
  session_date  TEXT NOT NULL,                       -- 'YYYY-MM-DD'
  session_type  TEXT NOT NULL CHECK(session_type IN ('morning','afternoon')),
  status        TEXT NOT NULL DEFAULT 'ABSENT' CHECK(status IN ('PRESENT','ABSENT','OD')),
  marked_by     TEXT,                                -- 'SELF', 'CLASS_CODE' or the staff identifier
  marked_at     TEXT,
  UNIQUE(student_id, session_date, session_type)
);

-- SESSION_LOCKS: once staff submits a session it is locked (is_locked = 1).
-- `class` is '' for a whole-department login, or the class for a class-only login.
CREATE TABLE IF NOT EXISTS session_locks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  session_date  TEXT NOT NULL,
  session_type  TEXT NOT NULL CHECK(session_type IN ('morning','afternoon')),
  department    TEXT NOT NULL,
  class         TEXT NOT NULL DEFAULT '',
  is_locked     INTEGER NOT NULL DEFAULT 0,
  locked_by     TEXT,
  locked_at     TEXT,
  UNIQUE(session_date, session_type, department, class)
);

-- OTP_CODES: short-lived 6-digit codes for self check-in (students and staff).
-- (column is called student_id but holds the id of whoever is checking in)
CREATE TABLE IF NOT EXISTS otp_codes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id    INTEGER NOT NULL REFERENCES users(id),
  session_date  TEXT NOT NULL,
  code          TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  verified      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT DEFAULT CURRENT_TIMESTAMP
);

-- CLASS_CODES: a short-lived code staff announce in class. Students who type it in
-- (and are on campus) are marked PRESENT for that session.
CREATE TABLE IF NOT EXISTS class_codes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  department    TEXT NOT NULL,
  class         TEXT,                                -- NULL = whole department; set = only that class
  session_date  TEXT NOT NULL,
  session_type  TEXT NOT NULL CHECK(session_type IN ('morning','afternoon')),
  code          TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  created_by    TEXT,
  created_at    TEXT DEFAULT CURRENT_TIMESTAMP
);

-- STAFF_ATTENDANCE: staff self check-in, one row per staff member per day.
CREATE TABLE IF NOT EXISTS staff_attendance (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id      INTEGER NOT NULL REFERENCES users(id),
  session_date  TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'ABSENT' CHECK(status IN ('PRESENT','ABSENT')),
  marked_by     TEXT,
  marked_at     TEXT,
  UNIQUE(staff_id, session_date)
);

-- HOLIDAYS: dates on which no attendance can be taken.
CREATE TABLE IF NOT EXISTS holidays (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  date          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  created_by    TEXT,
  created_at    TEXT DEFAULT CURRENT_TIMESTAMP
);

-- WORKING_DAYS: exceptions to the weekly off days (e.g. a working Saturday).
CREATE TABLE IF NOT EXISTS working_days (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  date          TEXT NOT NULL UNIQUE,
  note          TEXT,
  created_by    TEXT,
  created_at    TEXT DEFAULT CURRENT_TIMESTAMP
);

-- SETTINGS: small key/value store for options changed from inside the app.
CREATE TABLE IF NOT EXISTS settings (
  key           TEXT PRIMARY KEY,
  value         TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(session_date, session_type);
CREATE INDEX IF NOT EXISTS idx_attendance_student ON attendance(student_id);
CREATE INDEX IF NOT EXISTS idx_otp_student_date ON otp_codes(student_id, session_date);
CREATE INDEX IF NOT EXISTS idx_class_codes_lookup ON class_codes(department, session_date, session_type);
CREATE INDEX IF NOT EXISTS idx_staff_attendance_date ON staff_attendance(session_date);
