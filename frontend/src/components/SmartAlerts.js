import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';

const levelPill = {
  CRITICAL: 'bg-red-100 text-red-700 border-red-200',
  WARNING: 'bg-yellow-100 text-yellow-700 border-yellow-200',
};

export default function SmartAlerts() {
  const [threshold, setThreshold] = useState(75);
  const [data, setData] = useState({ count: 0, alerts: [] });
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await api.get('/alerts/attendance', { params: { threshold } });
      setData(res.data);
    } catch (e) {
      setErr('Could not load attendance alerts.');
    } finally {
      setLoading(false);
    }
  }, [threshold]);

  useEffect(() => { load(); }, [load]);

  const critical = data.alerts.filter((a) => a.level === 'CRITICAL').length;

  return (
    <div className="space-y-6">
      <div className="card p-6 flex flex-wrap gap-4 items-end">
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1">Alert below (%)</label>
          <input
            type="number"
            min="1"
            max="100"
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value) || 75)}
            className="border border-gray-300 rounded-lg px-3 py-2 w-28"
          />
        </div>
        <button onClick={load} className="sincet-btn text-white text-sm font-medium px-5 py-2.5 rounded-lg">
          Refresh
        </button>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="card p-5 text-center">
          <p className="text-3xl font-bold text-red-600">{data.count}</p>
          <p className="text-xs text-gray-500 mt-1">Students below {threshold}%</p>
        </div>
        <div className="card p-5 text-center">
          <p className="text-3xl font-bold text-red-900">{critical}</p>
          <p className="text-xs text-gray-500 mt-1">Critical (15%+ below limit)</p>
        </div>
      </div>

      {err && <p className="text-sm text-red-600">{err}</p>}

      <div className="card p-6 overflow-x-auto">
        {loading ? (
          <p className="text-sm text-gray-400">Loading...</p>
        ) : (
          <table className="attendance-table w-full">
            <thead>
              <tr>
                <th>Student ID</th><th>Name</th><th>Department</th><th>Year</th><th>Class</th>
                <th>Sessions</th><th>Attended</th><th>Percentage</th><th>Level</th>
              </tr>
            </thead>
            <tbody>
              {data.alerts.map((s) => (
                <tr key={s.identifier}>
                  <td>{s.identifier}</td><td>{s.name}</td><td>{s.department}</td><td>{s.year}</td><td>{s.class}</td>
                  <td>{s.total}</td><td>{s.attended}</td>
                  <td className="text-red-600 font-semibold">{s.percentage}%</td>
                  <td>
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium border ${levelPill[s.level]}`}>
                      {s.level}
                    </span>
                  </td>
                </tr>
              ))}
              {data.alerts.length === 0 && (
                <tr><td colSpan={9} className="text-center text-gray-400 py-6">No low-attendance alerts. 🎉</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}