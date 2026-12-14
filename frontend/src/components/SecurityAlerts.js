import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';
import { todayStr } from '../utils/dates';

export default function SecurityAlerts() {
  const [date, setDate] = useState(todayStr());
  const [otp, setOtp] = useState([]);
  const [rapid, setRapid] = useState([]);
  const [overrides, setOverrides] = useState([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [a, b, c] = await Promise.all([
        api.get('/alerts/suspicious/otp-failures', { params: { date } }),
        api.get('/alerts/suspicious/rapid-checkins', { params: { date } }),
        api.get('/alerts/suspicious/staff-overrides', { params: { date } }),
      ]);
      setOtp(a.data.alerts);
      setRapid(b.data.alerts);
      setOverrides(c.data.alerts);
    } catch (e) {
      setErr('Could not load security alerts.');
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => { load(); }, [load]);

  const total = otp.length + rapid.length + overrides.length;

  return (
    <div className="space-y-6">
      <div className="card p-6 flex flex-wrap gap-4 items-end">
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1">Date</label>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2" />
        </div>
        <button onClick={load} className="sincet-btn text-white text-sm font-medium px-5 py-2.5 rounded-lg">
          Refresh
        </button>
      </div>

      {err && <p className="text-sm text-red-600">{err}</p>}

      <div className="grid grid-cols-3 gap-4">
        <div className="card p-5 text-center">
          <p className="text-3xl font-bold text-red-600">{otp.length}</p>
          <p className="text-xs text-gray-500 mt-1">OTP failures</p>
        </div>
        <div className="card p-5 text-center">
          <p className="text-3xl font-bold text-red-600">{rapid.length}</p>
          <p className="text-xs text-gray-500 mt-1">Rapid check-in bursts</p>
        </div>
        <div className="card p-5 text-center">
          <p className="text-3xl font-bold text-red-900">{overrides.length}</p>
          <p className="text-xs text-gray-500 mt-1">Staff overrides</p>
        </div>
      </div>

      {loading && <p className="text-sm text-gray-400">Loading...</p>}
      {!loading && total === 0 && (
        <div className="card p-6 text-center text-gray-400">No suspicious activity on {date}. ✅</div>
      )}

      {otp.length > 0 && (
        <div className="card p-6 overflow-x-auto">
          <h3 className="font-semibold text-gray-700 mb-3">Repeated OTP requests, never verified</h3>
          <table className="attendance-table w-full">
            <thead><tr><th>ID</th><th>Name</th><th>Role</th><th>Department</th><th>Class</th><th>OTP requests</th></tr></thead>
            <tbody>
              {otp.map((o) => (
                <tr key={o.id}>
                  <td>{o.identifier}</td><td>{o.name}</td><td>{o.role}</td><td>{o.department}</td><td>{o.class}</td>
                  <td className="text-red-600 font-semibold">{o.otp_requests}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {rapid.length > 0 && (
        <div className="card p-6 overflow-x-auto">
          <h3 className="font-semibold text-gray-700 mb-3">Many check-ins in the same minute</h3>
          <table className="attendance-table w-full">
            <thead><tr><th>Session</th><th>Minute</th><th>Check-ins</th></tr></thead>
            <tbody>
              {rapid.map((r) => (
                <tr key={`${r.session_type}-${r.minute}`}>
                  <td>{r.session_type}</td><td>{r.minute}</td>
                  <td className="text-red-600 font-semibold">{r.checkins}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {overrides.length > 0 && (
        <div className="card p-6 overflow-x-auto">
          <h3 className="font-semibold text-gray-700 mb-3">Attendance marked by staff</h3>
          <table className="attendance-table w-full">
            <thead><tr><th>Staff ID</th><th>Session</th><th>Records changed</th></tr></thead>
            <tbody>
              {overrides.map((o) => (
                <tr key={`${o.staff_identifier}-${o.session_type}`}>
                  <td>{o.staff_identifier}</td><td>{o.session_type}</td>
                  <td className="font-semibold">{o.changes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}