import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import Header from './Header';
import StaffClassCode from './StaffClassCode';
import StaffReport from './StaffReport';
import StaffSelfCheckIn from './StaffSelfCheckIn';
import SmartAlerts from './SmartAlerts';
import AbsenteeAlerts from './AbsenteeAlerts';
import { todayStr } from '../utils/dates';

const STATUS_OPTIONS = ['PRESENT', 'ABSENT', 'OD'];

const statusPill = {
  PRESENT: 'bg-green-100 text-green-700 border-green-200',
  ABSENT: 'bg-red-100 text-red-700 border-red-200',
  OD: 'bg-blue-100 text-blue-700 border-blue-200',
};

const TABS = [
  ['mycheckin', 'My Attendance'],
  ['mark', 'Mark Attendance'],
  ['classcode', 'Class Code'],
  ['percent', 'Attendance %'],
  ['report', 'Download Report'],
    ['smartalerts', 'Smart Alerts'],
  ['absentees', 'Absentee Alerts'],
];

export default function StaffDashboard() {
  const { user } = useAuth();
  const department = user.department;

  const [activeTab, setActiveTab] = useState('mark');
  const [sessionDate, setSessionDate] = useState(todayStr());
  // While "auto", the date always follows the real calendar (even if the app stays open
  // overnight), so staff never have to change the date by hand. Picking another date
  // manually switches auto off until they press "Back to today".
  const [dateIsAuto, setDateIsAuto] = useState(true);
  const [sessionType, setSessionType] = useState('morning');

  const [roster, setRoster] = useState([]);
  const [isLocked, setIsLocked] = useState(false);
  const [withinTimeWindow, setWithinTimeWindow] = useState(true);
  const [holiday, setHoliday] = useState(null);
  const [percentages, setPercentages] = useState([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const syncToToday = () => {
      if (!dateIsAuto) return;
      const t = todayStr();
      setSessionDate((d) => (d === t ? d : t));
    };
    const id = setInterval(syncToToday, 60 * 1000);
    document.addEventListener('visibilitychange', syncToToday);
    window.addEventListener('focus', syncToToday);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', syncToToday);
      window.removeEventListener('focus', syncToToday);
    };
  }, [dateIsAuto]);

  const loadRoster = useCallback(async () => {
    setError('');
    try {
      const res = await api.get('/staff/class/students', {
        params: { session_date: sessionDate, session_type: sessionType, department },
      });
      setRoster(res.data.roster);
      setIsLocked(res.data.isLocked);
      setWithinTimeWindow(res.data.withinTimeWindow);
      setHoliday(res.data.isHoliday ? res.data.holidayName : null);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load class roster.');
    }
  }, [sessionDate, sessionType, department]);

  useEffect(() => {
    loadRoster();
  }, [loadRoster]);

  const loadPercentages = useCallback(async () => {
    try {
      const res = await api.get('/staff/class/summary', { params: { department } });
      setPercentages(res.data.students);
    } catch (err) {
      // non-fatal
    }
  }, [department]);

  useEffect(() => {
    if (activeTab === 'percent') loadPercentages();
  }, [activeTab, loadPercentages]);

  const updateLocalStatus = (studentId, status) => {
    setRoster((prev) => prev.map((r) => (r.studentId === studentId ? { ...r, status } : r)));
  };

  const saveChanges = async () => {
    setMessage('');
    setError('');
    setLoading(true);
    try {
      const marks = roster.map((r) => ({ studentId: r.studentId, status: r.status }));
      await api.post('/staff/class/mark', {
        session_date: sessionDate,
        session_type: sessionType,
        department,
        marks,
      });
      setMessage('Attendance saved. You can still edit until you submit & lock.');
      await loadRoster();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save attendance.');
    } finally {
      setLoading(false);
    }
  };

  const submitAndLock = async () => {
    if (!window.confirm('Submitting will lock this session. Continue? (Only an admin can reopen it afterwards.)')) return;
    setMessage('');
    setError('');
    setLoading(true);
    try {
      // Save the latest statuses first so nothing on screen is lost when the session locks.
      const marks = roster.map((r) => ({ studentId: r.studentId, status: r.status }));
      await api.post('/staff/class/mark', { session_date: sessionDate, session_type: sessionType, department, marks });
      await api.post('/staff/class/submit', { session_date: sessionDate, session_type: sessionType, department });
      setMessage('Session submitted and locked.');
      await loadRoster();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to submit session.');
    } finally {
      setLoading(false);
    }
  };

  const counts = roster.reduce(
    (acc, r) => {
      acc[r.status] = (acc[r.status] || 0) + 1;
      return acc;
    },
    { PRESENT: 0, ABSENT: 0, OD: 0 }
  );

  const controlsDisabled = isLocked || !withinTimeWindow || !!holiday;

  return (
    <div className="min-h-screen bg-gray-50">
      <Header
        title="Staff Dashboard"
        subtitle={`${user.name} · ${user.identifier} · ${department}${user.class ? ' · ' + user.class : ''}`}
      />

      <main className="max-w-5xl mx-auto p-6 space-y-6">
        <div className="flex flex-wrap gap-2">
          {TABS.map(([k, l]) => (
            <button
              key={k}
              onClick={() => setActiveTab(k)}
              className={`px-4 py-2 rounded-lg text-sm font-medium border ${
                activeTab === k ? 'sincet-btn text-white border-transparent' : 'bg-white text-gray-600 border-gray-200'
              }`}
            >
              {l}
            </button>
          ))}
        </div>

        {activeTab === 'mycheckin' && <StaffSelfCheckIn />}

        {activeTab === 'classcode' && (
          <>
            <SessionPicker
              sessionDate={sessionDate} setSessionDate={setSessionDate}
              dateIsAuto={dateIsAuto} setDateIsAuto={setDateIsAuto}
              sessionType={sessionType} setSessionType={setSessionType}
            />
            <StaffClassCode department={department} sessionDate={sessionDate} sessionType={sessionType} />
          </>
        )}

        {activeTab === 'report' && <StaffReport department={department} />}
                {activeTab === 'smartalerts' && <SmartAlerts />}
        {activeTab === 'absentees' && <AbsenteeAlerts />}
        {activeTab === 'percent' && (
          <div className="card p-6 overflow-x-auto">
            <table className="attendance-table w-full">
              <thead>
                <tr><th>Student ID</th><th>Name</th><th>Class</th><th>Sessions</th><th>Attended</th><th>Percentage</th></tr>
              </thead>
              <tbody>
                {percentages.map((s) => (
                  <tr key={s.identifier}>
                    <td>{s.identifier}</td><td>{s.name}</td><td>{s.class}</td>
                    <td>{s.totalSessions}</td><td>{s.attended}</td>
                    <td className={s.percentage < 75 ? 'text-red-600 font-semibold' : 'text-green-600 font-semibold'}>
                      {s.percentage}%
                    </td>
                  </tr>
                ))}
                {percentages.length === 0 && (
                  <tr><td colSpan={6} className="text-center text-gray-400 py-6">No students found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'mark' && (
          <>
            <div className="card p-6 flex flex-wrap gap-4 items-end">
              <SessionPickerFields
                sessionDate={sessionDate} setSessionDate={setSessionDate}
                dateIsAuto={dateIsAuto} setDateIsAuto={setDateIsAuto}
                sessionType={sessionType} setSessionType={setSessionType}
              />
              <div className="ml-auto flex gap-4 text-sm">
                <span className="text-green-600 font-medium">Present: {counts.PRESENT}</span>
                <span className="text-red-600 font-medium">Absent: {counts.ABSENT}</span>
                <span className="text-blue-600 font-medium">OD: {counts.OD}</span>
              </div>
            </div>

            {holiday && (
              <div className="bg-yellow-50 border border-yellow-200 text-yellow-800 text-sm px-4 py-3 rounded-lg">
                🎉 {sessionDate} is a holiday ({holiday}). Attendance cannot be taken.
              </div>
            )}
            {isLocked && (
              <div className="bg-yellow-50 border border-yellow-200 text-yellow-800 text-sm px-4 py-3 rounded-lg">
                🔒 This session has been submitted and is locked. Ask your admin if it must be reopened.
              </div>
            )}
            {!isLocked && !holiday && !withinTimeWindow && (
              <div className="bg-orange-50 border border-orange-200 text-orange-800 text-sm px-4 py-3 rounded-lg">
                ⏰ Outside the allowed marking window for this session. Saving is disabled.
              </div>
            )}
            {error && (
              <div className="bg-red-50 text-red-700 text-sm px-4 py-3 rounded-lg border border-red-100">{error}</div>
            )}
            {message && !error && (
              <div className="bg-green-50 text-green-700 text-sm px-4 py-3 rounded-lg border border-green-100">{message}</div>
            )}

            <div className="card p-6 overflow-x-auto">
              <table className="attendance-table w-full">
                <thead>
                  <tr><th>Student ID</th><th>Name</th><th>Class</th><th>Status</th><th>Marked By</th></tr>
                </thead>
                <tbody>
                  {roster.map((r) => (
                    <tr key={r.studentId}>
                      <td>{r.identifier}</td>
                      <td>{r.name}</td>
                      <td>{r.class}</td>
                      <td>
                        <div className="flex gap-1">
                          {STATUS_OPTIONS.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              disabled={controlsDisabled}
                              onClick={() => updateLocalStatus(r.studentId, opt)}
                              className={`text-xs px-2 py-1 rounded-full border font-medium transition disabled:opacity-40 ${
                                r.status === opt ? statusPill[opt] : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'
                              }`}
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      </td>
                      <td className="text-xs text-gray-400">{r.markedBy || '-'}</td>
                    </tr>
                  ))}
                  {roster.length === 0 && (
                    <tr>
                      <td colSpan={5} className="text-center text-gray-400 py-6">No students found.</td>
                    </tr>
                  )}
                </tbody>
              </table>

              <div className="flex gap-3 mt-6 flex-wrap">
                <button
                  onClick={saveChanges}
                  disabled={controlsDisabled || loading}
                  className="sincet-btn disabled:opacity-50 text-white font-medium px-5 py-2.5 rounded-lg transition"
                >
                  Save Changes
                </button>
                <button
                  onClick={submitAndLock}
                  disabled={controlsDisabled || loading}
                  className="bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-medium px-5 py-2.5 rounded-lg transition"
                >
                  Submit &amp; Lock Session
                </button>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

/** Date + session selectors (the inputs only, to be placed inside a card). */
function SessionPickerFields({ sessionDate, setSessionDate, dateIsAuto, setDateIsAuto, sessionType, setSessionType }) {
  return (
    <>
      <div>
        <label className="block text-xs font-medium text-gray-500 mb-1">Session Date</label>
        <input
          type="date"
          value={sessionDate}
          onChange={(e) => {
            setSessionDate(e.target.value);
            setDateIsAuto(e.target.value === todayStr());
          }}
          className="border border-gray-300 rounded-lg px-3 py-2"
        />
        {!dateIsAuto && (
          <button
            type="button"
            onClick={() => { setSessionDate(todayStr()); setDateIsAuto(true); }}
            className="ml-2 text-xs text-red-800 underline"
          >
            Back to today
          </button>
        )}
      </div>
      <div>
        <label className="block text-xs font-medium text-gray-500 mb-1">Session</label>
        <select
          value={sessionType}
          onChange={(e) => setSessionType(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-2"
        >
          <option value="morning">Morning</option>
          <option value="afternoon">Afternoon</option>
        </select>
      </div>
    </>
  );
}

/** Same selectors wrapped in their own card (used above the Class Code tab). */
function SessionPicker(props) {
  return (
    <div className="card p-6 flex flex-wrap gap-4 items-end">
      <SessionPickerFields {...props} />
    </div>
  );
}
