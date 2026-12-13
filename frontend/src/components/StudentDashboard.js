import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import Header from './Header';
import StudentInsights from './StudentInsights';
import { getLocation, describeCheckinError } from '../utils/location';

const statusColor = {
  PRESENT: 'bg-green-100 text-green-700 border-green-200',
  ABSENT: 'bg-red-100 text-red-700 border-red-200',
  OD: 'bg-blue-100 text-blue-700 border-blue-200',
};

export default function StudentDashboard() {
  const { user } = useAuth();
  const [status, setStatus] = useState(null);
  const [history, setHistory] = useState([]);
  const [summary, setSummary] = useState(null);

  const [otp, setOtp] = useState(null); // { code, expiresAt }
  const [otpInput, setOtpInput] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [locating, setLocating] = useState(false);
  const [attendanceDepartment, setAttendanceDepartment] = useState(user?.department || '');

  const [classCode, setClassCode] = useState('');
  const [classCodeMsg, setClassCodeMsg] = useState('');
  const [classCodeErr, setClassCodeErr] = useState('');
  const [classCodeLoading, setClassCodeLoading] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await api.get('/student/status');
      setStatus(res.data);
    } catch (err) {
      setError('Could not load attendance status.');
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const res = await api.get('/student/history');
      setHistory(res.data.history);
    } catch (err) {
      // non-fatal
    }
  }, []);

  const loadSummary = useCallback(async () => {
    try {
      const res = await api.get('/student/summary');
      setSummary(res.data);
    } catch (err) {
      // non-fatal
    }
  }, []);

  const reloadAll = useCallback(async () => {
    await Promise.all([loadStatus(), loadHistory(), loadSummary()]);
  }, [loadStatus, loadHistory, loadSummary]);

  useEffect(() => {
    reloadAll();
  }, [reloadAll]);

  // 60-second OTP countdown
  useEffect(() => {
    if (!otp) return undefined;
    const timer = setInterval(() => {
      const remaining = Math.max(0, Math.round((new Date(otp.expiresAt).getTime() - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining <= 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [otp]);

  const requestOtp = async () => {
    setError('');
    setMessage('');
    setLoading(true);
    setLocating(true);
    try {
      const loc = await getLocation();
      setLocating(false);
      const res = await api.post('/student/checkin/otp/request', {
        latitude: loc.latitude,
        longitude: loc.longitude,
        accuracy: loc.accuracy,
        attendanceDepartment,
      });
      setOtp({ code: res.data.otp, expiresAt: res.data.expiresAt });
      setOtpInput('');
      setSecondsLeft(res.data.ttlSeconds);
      setMessage(res.data.message);
    } catch (err) {
      setLocating(false);
      setError(describeCheckinError(err, 'Unable to generate OTP.'));
    } finally {
      setLoading(false);
    }
  };

  const verifyOtp = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setLoading(true);
    try {
      const res = await api.post('/student/checkin/otp/verify', { code: otpInput });
      setMessage(res.data.message);
      setOtp(null);
      await reloadAll();
    } catch (err) {
      setError(err.response?.data?.error || 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const submitClassCode = async (e) => {
    e.preventDefault();
    setClassCodeErr('');
    setClassCodeMsg('');
    setClassCodeLoading(true);
    try {
      const loc = await getLocation();
      const res = await api.post('/student/checkin/class-code', {
        code: classCode,
        latitude: loc.latitude,
        longitude: loc.longitude,
        accuracy: loc.accuracy,
      });
      setClassCodeMsg(res.data.message);
      setClassCode('');
      await reloadAll();
    } catch (err) {
      setClassCodeErr(describeCheckinError(err, 'Failed to verify code.'));
    } finally {
      setClassCodeLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <Header title="Student Dashboard" subtitle={`${user.name} · ${user.identifier} · ${user.department}`} />

      <main className="max-w-3xl mx-auto p-6 space-y-6">
        <div className="card p-6">
          {status?.isElite && (
            <div className="mb-4">
              <label className="block text-sm font-medium mb-2">Attendance Department</label>
              <select className="input w-full" value={attendanceDepartment} onChange={(e) => setAttendanceDepartment(e.target.value)}>
                <option value={user.department}>{user.department}</option>
                <option value="Skill Development Cell">Skill Development Cell</option>
              </select>
              <p className="text-xs text-gray-500 mt-1">One attendance entry will automatically reflect in your Department and Skill Development Cell records.</p>
            </div>
          )}
          <div className="flex justify-between items-start flex-wrap gap-4">
            <div>
              <p className="text-sm text-gray-500">Today's Morning Session</p>
              <div className="mt-2 flex items-center gap-3">
                <span
                  className={`px-3 py-1 rounded-full text-sm font-semibold border ${
                    statusColor[status?.status] || 'bg-gray-100 text-gray-700 border-gray-200'
                  }`}
                >
                  {status?.status || 'ABSENT'}
                </span>
                {status?.date && <span className="text-xs text-gray-400">{status.date}</span>}
              </div>
            </div>
            <div className="text-right text-xs text-gray-500 space-y-1">
              <p>Time window: {status?.withinTimeWindow ? '✅ Open' : '❌ Closed'}</p>
              <p>Location check: happens when you tap "Check In"</p>
            </div>
          </div>
        </div>

        {status?.isHoliday && (
          <div className="bg-yellow-50 border border-yellow-200 text-yellow-800 text-sm px-4 py-3 rounded-lg">
            🎉 Today is a holiday ({status.holidayName}). Attendance is not being taken.
          </div>
        )}

        {summary && (
          <div className="card p-6">
            <h2 className="font-semibold text-gray-800 mb-3">My Attendance Percentage</h2>
            <div className="flex items-center gap-6 flex-wrap">
              <div className="text-4xl font-extrabold" style={{ color: summary.percentage < 75 ? '#dc2626' : '#16a34a' }}>
                {summary.percentage}%
              </div>
              <div className="text-sm text-gray-600 space-y-1">
                <p>Total sessions recorded: <b>{summary.totalSessions}</b></p>
                <p>
                  Present: <b className="text-green-600">{summary.present}</b> · OD: <b className="text-blue-600">{summary.od}</b> ·
                  Absent: <b className="text-red-600">{summary.absent}</b>
                </p>
                {summary.totalSessions > 0 && summary.percentage < 75 && (
                  <p className="text-red-600 font-medium">⚠️ Below 75% minimum attendance requirement.</p>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="card p-6">
          <h2 className="font-semibold text-gray-800 mb-3">Self Check-In</h2>

          {error && (
            <div className="bg-red-50 text-red-700 text-sm px-3 py-2 rounded-lg border border-red-100 mb-3">{error}</div>
          )}
          {message && !error && (
            <div className="bg-green-50 text-green-700 text-sm px-3 py-2 rounded-lg border border-green-100 mb-3">{message}</div>
          )}

          {!otp && (
            <>
              <button
                onClick={requestOtp}
                disabled={loading || !status?.canCheckIn}
                className="sincet-btn hover:opacity-90 disabled:opacity-50 text-white font-medium px-5 py-2.5 rounded-lg transition"
              >
                {status?.status === 'PRESENT'
                  ? 'Already Checked In'
                  : locating
                  ? 'Getting your location...'
                  : 'Check In (uses your location)'}
              </button>
              <p className="text-xs text-gray-400 mt-2">
                📍 Your phone will ask for location access. Stand inside the classroom/block before tapping this button.
              </p>
              {!status?.canCheckIn && status?.status !== 'PRESENT' && (
                <p className="text-xs text-gray-400 mt-2">
                  {status?.isHoliday
                    ? 'Attendance is not being taken today.'
                    : status?.venueCount === 0
                    ? 'No campus locations have been set up yet — ask your admin to add one.'
                    : !status?.withinTimeWindow
                    ? 'Check-in window has closed for today.'
                    : ''}
                </p>
              )}
            </>
          )}

          {otp && (
            <form onSubmit={verifyOtp} className="mt-4 space-y-3">
              <div className="flex items-center gap-3">
                <div className="text-3xl font-bold tracking-widest text-red-900 bg-red-50 px-4 py-2 rounded-lg">{otp.code}</div>
                <div className="text-sm text-gray-500">
                  Expires in <span className="font-semibold text-red-500">{secondsLeft}s</span>
                </div>
              </div>
              <input
                type="text"
                maxLength={6}
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
                placeholder="Enter 6-digit OTP"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-yellow-400 tracking-widest text-center text-lg"
              />
              <button
                type="submit"
                disabled={loading || secondsLeft <= 0 || otpInput.length !== 6}
                className="w-full bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white font-medium py-2.5 rounded-lg transition"
              >
                Confirm Attendance
              </button>
              {secondsLeft <= 0 && (
                <p className="text-xs text-red-500 text-center">OTP expired. Tap "Check In" again to get a new one.</p>
              )}
            </form>
          )}
        </div>

        <div className="card p-6">
          <h2 className="font-semibold text-gray-800 mb-1">Have a Class Code instead?</h2>
          <p className="text-xs text-gray-500 mb-3">
            If your staff announced a code in class, enter it here — this marks you present for whichever session
            (morning/afternoon) your staff is running. You must be on campus: your browser will ask for location access.
          </p>
          {classCodeErr && (
            <div className="bg-red-50 text-red-700 text-sm px-3 py-2 rounded-lg border border-red-100 mb-3">{classCodeErr}</div>
          )}
          {classCodeMsg && !classCodeErr && (
            <div className="bg-green-50 text-green-700 text-sm px-3 py-2 rounded-lg border border-green-100 mb-3">{classCodeMsg}</div>
          )}
          <form onSubmit={submitClassCode} className="flex gap-3 items-center flex-wrap">
            <input
              type="text"
              maxLength={6}
              value={classCode}
              onChange={(e) => setClassCode(e.target.value.replace(/\D/g, ''))}
              placeholder="6-digit class code"
              className="border border-gray-300 rounded-lg px-3 py-2 text-center tracking-widest text-lg w-52"
            />
            <button
              type="submit"
              disabled={classCodeLoading || classCode.length !== 6}
              className="sincet-btn disabled:opacity-50 text-white font-medium px-5 py-2.5 rounded-lg transition"
            >
              {classCodeLoading ? 'Checking...' : 'Submit Code'}
            </button>
          </form>
        </div>

        <div className="card p-6">
          <h2 className="font-semibold text-gray-800 mb-3">Attendance History</h2>
          {history.length === 0 ? (
            <p className="text-sm text-gray-400">No records yet.</p>
          ) : (
            <table className="attendance-table w-full">
              <thead>
                <tr><th>Date</th><th>Session</th><th>Status</th><th>Marked By</th></tr>
              </thead>
              <tbody>
                {history.map((h, idx) => (
                  <tr key={idx}>
                    <td>{h.session_date}</td>
                    <td className="capitalize">{h.session_type}</td>
                    <td>
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium border ${statusColor[h.status] || ''}`}>
                        {h.status}
                      </span>
                    </td>
                    <td>{h.marked_by || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="space-y-3">
          <h2 className="text-lg font-bold text-gray-800">My Student Profile & AI Insights</h2>
          <StudentInsights own />
        </div>
      </main>
    </div>
  );
}
