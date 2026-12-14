import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';
import { todayStr } from '../utils/dates';

export default function AbsenteeAlerts() {
  const [date, setDate] = useState(todayStr());
  const [session, setSession] = useState('morning');
  const [days, setDays] = useState(3);
  const [today, setToday] = useState({ count: 0, absentees: [] });
  const [streak, setStreak] = useState({ count: 0, students: [], dates: [] });
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [t, c] = await Promise.all([
        api.get('/alerts/absentee/today', { params: { date, session } }),
        api.get('/alerts/absentee/consecutive', { params: { days } }),
      ]);
      setToday(t.data);
      setStreak(c.data);
    } catch (e) {
      setErr('Could not load absentee alerts.');
    } finally {
      setLoading(false);
    }
  }, [date, session, days]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-6">
      <div className="card p-6 flex flex-wrap gap-4 items-end">
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1">Date</label>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2" />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1">Session</label>
          <select value={session} onChange={(e) => setSession(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2">
            <option value="morning">Morning</option>
            <option value="afternoon">Afternoon</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1">Consecutive days</label>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="border border-gray-300 rounded-lg px-3 py-2">
            {[2, 3, 4, 5, 7].map((d) => <option key={d} value={d}>{d} days</option>)}
          </select>
        </div>
      </div>

      {err && <p className="text-sm text-red-600">{err}</p>}

      <div className="grid grid-cols-2 gap-4">
        <div className="card p-5 text-center">
          <p className="text-3xl font-bold text-red-600">{today.count}</p>
          <p className="text-xs text-gray-500 mt-1">Absent / not marked ({session})</p>
        </div>
        <div className="card p-5 text-center">
          <p className="text-3xl font-bold text-red-900">{streak.count}</p>
          <p className="text-xs text-gray-500 mt-1">Absent {days} sessions in a row</p>
        </div>
      </div>

      <div className="card p-6 overflow-x-auto">
        <h3 className="font-semibold text-gray-700 mb-3">Absent on {date} ({session})</h3>
        {loading ? (
          <p className="text-sm text-gray-400">Loading...</p>
        ) : today.holiday ? (
          <p className="text-sm text-gray-500">Holiday: {today.holiday}. No attendance is taken.</p>
        ) : (
          <table className="attendance-table w-full">
            <thead>
              <tr><th>Student ID</th><th>Name</th><th>Department</th><th>Year</th><th>Class</th><th>Status</th></tr>
            </thead>
            <tbody>
              {today.absentees.map((s) => (
                <tr key={s.identifier}>
                  <td>{s.identifier}</td><td>{s.name}</td><td>{s.department}</td><td>{s.year}</td><td>{s.class}</td>
                  <td className="text-red-600 font-semibold">{s.status}</td>
                </tr>
              ))}
              {today.absentees.length === 0 && (
                <tr><td colSpan={6} className="text-center text-gray-400 py-6">Everyone is present.</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      <div className="card p-6 overflow-x-auto">
        <h3 className="font-semibold text-gray-700 mb-3">Absent {days} sessions in a row</h3>
        <table className="attendance-table w-full">
          <thead>
            <tr><th>Student ID</th><th>Name</th><th>Department</th><th>Year</th><th>Class</th><th>Email</th></tr>
          </thead>
          <tbody>
            {streak.students.map((s) => (
              <tr key={s.identifier}>
                <td>{s.identifier}</td><td>{s.name}</td><td>{s.department}</td><td>{s.year}</td><td>{s.class}</td>
                <td>{s.email || '-'}</td>
              </tr>
            ))}
            {streak.students.length === 0 && (
              <tr><td colSpan={6} className="text-center text-gray-400 py-6">No continuous absentees.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}