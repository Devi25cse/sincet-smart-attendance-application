const fs = require('fs');
const path = require('path');

const BACKUP_KEEP_DAYS = parseInt(process.env.BACKUP_KEEP_DAYS, 10) || 14;
const DAILY_NAME = /^attendance_\d{4}-\d{2}-\d{2}\.db$/;

function todayStamp() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getBackupDir(dbFilePath) {
  const dir = path.join(path.dirname(dbFilePath), 'backups');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Deletes backup files older than BACKUP_KEEP_DAYS from a directory. */
function pruneOldBackups(dir) {
  const cutoff = Date.now() - BACKUP_KEEP_DAYS * 24 * 60 * 60 * 1000;
  let files;
  try {
    files = fs.readdirSync(dir);
  } catch (err) {
    return;
  }
  files.forEach((f) => {
    if (!DAILY_NAME.test(f)) return; // only ever touch our own daily backup files
    const full = path.join(dir, f);
    try {
      if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full);
    } catch (err) {
      // ignore files that vanish mid-loop
    }
  });
}

/** Writes a consistent snapshot of the live database to `dest` (safe while the app is running). */
async function writeSnapshot(db, dbFilePath, dest) {
  if (typeof db.backup === 'function') {
    await db.backup(dest); // better-sqlite3's online backup API
  } else {
    fs.copyFileSync(dbFilePath, dest);
  }
}

/**
 * One automatic backup per calendar day into backend/data/backups/, pruned after
 * BACKUP_KEEP_DAYS. If BACKUP_COPY_DIR is set (e.g. a Google Drive / OneDrive
 * folder, a pen drive, or a network share), the same file is copied there too,
 * so a dead computer doesn't take the backups with it.
 */
async function runDailyBackup(db, dbFilePath) {
  const backupDir = getBackupDir(dbFilePath);
  const dest = path.join(backupDir, `attendance_${todayStamp()}.db`);

  if (!fs.existsSync(dest)) {
    try {
      await writeSnapshot(db, dbFilePath, dest);
      // eslint-disable-next-line no-console
      console.log(`[backup] Database backed up to ${dest}`);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[backup] Failed to create backup:', err.message);
      return { ok: false };
    }
  }

  const copyDir = process.env.BACKUP_COPY_DIR;
  if (copyDir && fs.existsSync(dest)) {
    try {
      if (!fs.existsSync(copyDir)) fs.mkdirSync(copyDir, { recursive: true });
      const copyTarget = path.join(copyDir, path.basename(dest));
      if (!fs.existsSync(copyTarget)) {
        fs.copyFileSync(dest, copyTarget);
        // eslint-disable-next-line no-console
        console.log(`[backup] Copy saved to ${copyTarget}`);
      }
      pruneOldBackups(copyDir);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[backup] Could not copy to BACKUP_COPY_DIR (${copyDir}):`, err.message);
    }
  }

  pruneOldBackups(backupDir);
  return { ok: true, dest };
}

/** Runs the backup now, then every 24 hours for as long as the process stays alive. */
function scheduleDailyBackup(db, dbFilePath) {
  runDailyBackup(db, dbFilePath);
  setInterval(() => runDailyBackup(db, dbFilePath), 24 * 60 * 60 * 1000).unref();
}

/** Lists the daily backup files on disk (newest first) for the admin screen. */
function listBackups(dbFilePath) {
  const dir = getBackupDir(dbFilePath);
  return fs
    .readdirSync(dir)
    .filter((f) => DAILY_NAME.test(f))
    .map((f) => {
      const stat = fs.statSync(path.join(dir, f));
      return { name: f, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => (a.name < b.name ? 1 : -1));
}

/** Creates a fresh one-off snapshot (for the "Backup now & download" button). Caller deletes the file afterwards. */
async function createTempSnapshot(db, dbFilePath) {
  const dir = getBackupDir(dbFilePath);
  const dest = path.join(dir, `manual_${Date.now()}.tmp`);
  await writeSnapshot(db, dbFilePath, dest);
  return dest;
}

function dailyBackupPath(dbFilePath, name) {
  if (!DAILY_NAME.test(name)) return null;
  const full = path.join(getBackupDir(dbFilePath), name);
  return fs.existsSync(full) ? full : null;
}

module.exports = {
  runDailyBackup,
  scheduleDailyBackup,
  listBackups,
  createTempSnapshot,
  dailyBackupPath,
  todayStamp,
};
