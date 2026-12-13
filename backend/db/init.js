const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');

const DB_PATH = process.env.DB_PATH || './data/attendance.db';
const resolvedDbPath = path.resolve(__dirname, '..', DB_PATH);

// Ensure the data directory exists before opening the DB file
const dataDir = path.dirname(resolvedDbPath);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new Database(resolvedDbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('synchronous = NORMAL');
db.pragma('busy_timeout = 5000');

function applySchema() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf8');

  db.exec(schema);

  migrateVenuesTable();
  migrateUsersTable();
  migrateOtpTable();
  migrateSessionLocksTable();
  migrateClassCodesTable();
}

/**
 * Adds the 'class' column to an existing session_locks table.
 */
/** Store the selected attendance context for a verified student OTP. */
function migrateOtpTable() {
  const cols = db.prepare('PRAGMA table_info(otp_codes)').all().map((c) => c.name);
  if (!cols.includes('attendance_department')) {
    db.exec("ALTER TABLE otp_codes ADD COLUMN attendance_department TEXT");
  }
}

function migrateSessionLocksTable() {
  const cols = db.prepare('PRAGMA table_info(session_locks)').all().map((c) => c.name);

  if (cols.includes('class')) return;

  db.exec(`
    CREATE TABLE session_locks_new (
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

    INSERT INTO session_locks_new
    (id, session_date, session_type, department, class, is_locked, locked_by, locked_at)
    SELECT id, session_date, session_type, department, '', is_locked, locked_by, locked_at
    FROM session_locks;

    DROP TABLE session_locks;

    ALTER TABLE session_locks_new RENAME TO session_locks;
  `);
}

/** Adds the 'class' column to older class_codes tables. */
function migrateClassCodesTable() {
  const tableExists = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='class_codes'")
    .get();

  if (!tableExists) return;

  const cols = db.prepare('PRAGMA table_info(class_codes)').all().map((c) => c.name);

  if (!cols.includes('class')) {
    db.exec('ALTER TABLE class_codes ADD COLUMN class TEXT');
  }
}

/** Adds geo columns to older venues tables. */
function migrateVenuesTable() {
  const cols = db.prepare('PRAGMA table_info(venues)').all().map((c) => c.name);

  const alters = [];

  if (!cols.includes('latitude')) {
    alters.push('ALTER TABLE venues ADD COLUMN latitude REAL');
  }

  if (!cols.includes('longitude')) {
    alters.push('ALTER TABLE venues ADD COLUMN longitude REAL');
  }

  if (!cols.includes('radius_meters')) {
    alters.push('ALTER TABLE venues ADD COLUMN radius_meters INTEGER DEFAULT 60');
  }

  if (!cols.includes('department')) {
    alters.push('ALTER TABLE venues ADD COLUMN department TEXT');
  }

  alters.forEach((sql) => db.exec(sql));
}

/**
 * Adds missing columns to the users table.
 * is_elite:
 * 0 = Non-Elite
 * 1 = Elite
 */
function migrateUsersTable() {
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);

  if (!cols.includes('year')) {
    db.exec('ALTER TABLE users ADD COLUMN year TEXT');
  }

  if (!cols.includes('email')) {
    db.exec('ALTER TABLE users ADD COLUMN email TEXT');
  }

  if (!cols.includes('is_active')) {
    db.exec('ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1');
  }

  // Elite / Non-Elite classification
  if (!cols.includes('is_elite')) {
    db.exec('ALTER TABLE users ADD COLUMN is_elite INTEGER NOT NULL DEFAULT 0');
  }

  if (!cols.includes('roll_number')) {
    db.exec('ALTER TABLE users ADD COLUMN roll_number TEXT');
  }
}

function seedIfEmpty() {
  const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;

  const venueCount = db.prepare('SELECT COUNT(*) AS count FROM venues').get().count;

  if (venueCount === 0 && process.env.SEED_DEMO_VENUE === 'true') {
    db.prepare(
      'INSERT INTO venues (name, latitude, longitude, radius_meters) VALUES (?, ?, ?, ?)'
    ).run('Demo Block (edit me)', 11.0168, 76.9558, 100);
  }

  if (userCount > 0) return;

  const insertUser = db.prepare(`
    INSERT INTO users
    (role, identifier, password_hash, name, department, year, class)
    VALUES
    (@role, @identifier, @password_hash, @name, @department, @year, @class)
  `);

  const hash = (plain) => bcrypt.hashSync(plain, 10);

  const seedUsers = [
    {
      role: 'admin',
      identifier: 'ADMIN001',
      password_hash: hash('Admin@123'),
      name: 'Dr. Principal',
      department: null,
      year: null,
      class: null
    },
    {
      role: 'staff',
      identifier: 'STAFF001',
      password_hash: hash('Staff@123'),
      name: 'Prof. Ramesh Kumar',
      department: 'CSE',
      year: null,
      class: null
    },
    {
      role: 'student',
      identifier: 'STU001',
      password_hash: hash('Student@123'),
      name: 'Aditi Sharma',
      department: 'CSE',
      year: '1',
      class: 'CSE-A'
    },
    {
      role: 'student',
      identifier: 'STU002',
      password_hash: hash('Student@123'),
      name: 'Rohan Verma',
      department: 'CSE',
      year: '1',
      class: 'CSE-A'
    },
    {
      role: 'student',
      identifier: 'STU003',
      password_hash: hash('Student@123'),
      name: 'Priya Singh',
      department: 'CSE',
      year: '1',
      class: 'CSE-A'
    },
    {
      role: 'student',
      identifier: 'STU004',
      password_hash: hash('Student@123'),
      name: 'Karan Mehta',
      department: 'CSE',
      year: '1',
      class: 'CSE-A'
    }
  ];

  db.transaction((rows) => {
    for (const row of rows) {
      insertUser.run(row);
    }
  })(seedUsers);

  console.log('[db] Seeded default users:');
  console.log('  Admin  -> identifier: ADMIN001 / password: Admin@123');
  console.log('  Staff  -> identifier: STAFF001 / password: Staff@123');
  console.log('  Student-> identifier: STU001..STU004 / password: Student@123');
}

function initDb() {
  applySchema();
  seedIfEmpty();
  return db;
}

module.exports = {
  db,
  initDb,
  resolvedDbPath
};