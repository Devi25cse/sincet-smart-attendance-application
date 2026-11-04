import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';
import { DEPARTMENTS } from '../constants';
import { todayStr, daysAgoStr } from '../utils/dates';

export default function AdminSessionLocks() {
  const [start, setStart] = useState(daysAgoStr(30));
  const [end, setEnd] = useState(todayStr());
  const [department, setDepartment] = useState('ALL');
  const [locks, setLocks] = useState([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await api.get('/admin/session-locks', { params: { start, end, department } });
      setLocks(res.data.locks);
    } catch (e) {
      setErr('Failed to load locked sessions.');
    } finally {
      setLoading(false);
    }
  }, [start, end, department]);

  useEffect(() => { load(); }, [load]);

  const unlock = async (lock) => {
    if (!window.confirm(`Unlock ${lock.department}${lock.class ? ' / ' + lock.class : ''} - ${lock.session_date} (${lock.session_type})? Staff will be able to edit and resubmit it.`)) return;
    setMsg(''); setErr('');
    try {
      await api.post('/admin/session-locks/unlock', {
        session_date: lock.session_date,
        session_type: lock.session_type,
        department: lock.department,
        class: lock.class,
      });
      setMsg('Session unlocked.');
      load();
    } catch (e) {
      setErr(e.response?.data?.error || 'Failed to unlock.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="card p-6">
        <h2 className="font-semibold text-gray-800 mb-1">Locked Sessions</h2>
        <p className="text-sm text-gray-500">
          If a staff member submitted a session by mistake, unlock it here so they can go back and fix it.
        </p>
      </div>

      <div className="card p-6 flex flex-wrap gap-4 items-end">
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1">Start Date</label>
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2" />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1">End Date</label>
          <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2" />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1">Department</label>
          <select value={department} onChange={(e) => setDepartment(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2">
            <option value="ALL">All Departments</option>
            {DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
      </div>

      {err && <div className="bg-red-50 text-red-700 text-sm px-4 py-3 rounded-lg border border-red-100">{err}</div>}
      {msg && !err && <div className="bg-green-50 text-green-700 text-sm px-4 py-3 rounded-lg border border-green-100">{msg}</div>}

      <div className="card p-6 overflow-x-auto">
        {loading ? (
          <p className="text-sm text-gray-400">Loading...</p>
        ) : (
          <table className="attendance-table w-full">
            <thead><tr><th>Date</th><th>Session</th><th>Department</th><th>Class</th><th>Locked By</th><th>Locked At</th><th></th></tr></thead>
            <tbody>
              {locks.map((l) => (
                <tr key={l.id}>
                  <td>{l.session_date}</td><td className="capitalize">{l.session_type}</td>
                  <td>{l.department}</td><td>{l.class || <span className="text-gray-400">Whole dept</span>}</td>
                  <td>{l.locked_by || '-'}</td>
                  <td className="text-xs text-gray-500">{l.locked_at ? new Date(l.locked_at).toLocaleString() : '-'}</td>
                  <td><button onClick={() => unlock(l)} className="text-xs text-red-600 font-medium">Unlock</button></td>
                </tr>
              ))}
              {locks.length === 0 && (
                <tr><td colSpan={7} className="text-center text-gray-400 py-6">No locked sessions in this range.</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
