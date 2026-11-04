# SINCET Smart Attendance App

Web app (installable on phone and laptop) for morning/afternoon attendance.
Backend: Node.js + Express + SQLite. Frontend: React.

## Run it (Windows, VS Code)

Open the `college-attendance-app` folder in VS Code, then use two terminals:

```
cd backend
npm install
npm run dev
```
```
cd frontend
npm install
npm start
```
First time only, if `better-sqlite3` complains: `npm approve-scripts better-sqlite3` then `npm rebuild better-sqlite3`.
Open http://localhost:3000.

First-run demo logins (CHANGE OR DELETE BEFORE GO-LIVE):
Admin `ADMIN001` / `Admin@123`, Staff `STAFF001` / `Staff@123`, Student `STU001` / `Student@123`.

## First-day setup (as Admin)
1. **Campus Locations**: stand inside each block, press "Use my current location", save (optionally tie it to one department).
2. **Manage Users**: add users one by one or bulk import (ID, Name, Class, Password per line; pick department + year first).
3. **Holidays**: tick the weekdays that are off every week (e.g. Sunday), then add only the days that differ from the normal week (holidays, or working Saturdays).
4. **Backup**: set `BACKUP_COPY_DIR` in `backend/.env` (see below).

## How attendance works
- **Student self check-in** (before 10:30): must be inside a campus location (GPS) and on campus Wi-Fi (if `CAMPUS_SUBNETS` is set) -> gets a 60-second OTP -> confirms.
- **Class code**: staff (who must also be on campus) generates a 6-digit code (valid 5 min) and announces it. Students type it in; they must ALSO be on campus (GPS + Wi-Fi), so a forwarded code is useless from home.
- **Staff** can override any status (PRESENT / ABSENT / OD) until 11:00 (morning) or between 1:30-2:30 PM (afternoon), then "Submit & Lock". Admin can unlock a mistaken lock (Session Locks tab).
- Staff also check themselves in; admin sees staff attendance.
- A staff login created with a **class** (e.g. CSE-A) only sees and marks that class.
- Reports (admin and staff) export to Excel and PDF. Attendance % counts OD as attended.
- Deactivating a user blocks their login at once but keeps their attendance history; they can be reactivated.

## Settings (`backend/.env`)
| Setting | Meaning |
|---|---|
| `JWT_SECRET` | Change to a long random string before go-live |
| `JWT_EXPIRES_IN_STUDENT` / `JWT_EXPIRES_IN` | How long students (default 30d) / staff+admin (8h) stay logged in |
| `STUDENT_CHECKIN_DEADLINE`, `STAFF_MORNING_DEADLINE`, `STAFF_AFTERNOON_START/END` | Time windows (HH:mm) |
| `WEEKLY_OFF_DAYS` | Starting value for weekly off days (0=Sun ... 6=Sat). What you save in Admin > Holidays wins over this |
| `CAMPUS_SUBNETS` | Optional Wi-Fi range check; blank = GPS only |
| `ALLOW_LOCALHOST_BYPASS` | `true` only for testing on your own laptop; set `false` for go-live |
| `BACKUP_COPY_DIR` | Second backup location (other drive / Google Drive / OneDrive / network folder) |
| `PASSWORD_WORKERS` | Threads used to check passwords during a login rush (default: CPU cores - 1) |
| `SMTP_*` | Optional, enables the low-attendance email button |

For testing outside college hours, temporarily set the four time windows to `23:59 / 00:00` and clear `WEEKLY_OFF_DAYS`, then restart the backend.

## Backups
A backup is created daily in `backend/data/backups/` (last 14 kept) and copied to `BACKUP_COPY_DIR` if set.
Admin > Backup lets you download any backup, or "Backup now & download". The `.db` files are for restoring only (they look like unreadable symbols if opened in Word/Excel); use the report exports to read data. The tab also explains how to restore.

## Before going live with the whole college
- Use HTTPS (phones block GPS on plain http) and a computer/server that stays on during college hours.
- Set `ALLOW_LOCALHOST_BYPASS=false`, a strong `JWT_SECRET`, and remove the demo accounts.
- Give students individual passwords (or make them change the default on first login) - a shared default password lets anyone log in as anyone.
- Run the backend with 4+ CPU cores if you expect thousands of students to log in around the same time on day one.
