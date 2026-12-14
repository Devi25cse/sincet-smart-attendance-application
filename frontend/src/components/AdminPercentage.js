import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';
import { DEPARTMENTS, YEARS } from '../constants';
import { todayStr, firstOfMonthStr } from '../utils/dates';

export default function AdminPercentage() {
  const [start, setStart] = useState(firstOfMonthStr());
  const [end, setEnd] = useState(todayStr());
  const [department, setDepartment] = useState('ALL');
  const [year, setYear] = useState('ALL');
  const [data, setData] = useState({ students: [], overallPercentage: 0, belowSeventyFive: 0 });
  const [loading, setLoading] = useState(false);
  const [notifying, setNotifying] = useState(false);
  const [notifyResult, setNotifyResult] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/admin/percentage', { params: { start, end, department, year } });
      setData(res.data);
    } catch (e) {
      // non-fatal
    } finally {
      setLoading(false);
    }
  }, [start, end, department, year]);

  useEffect(() => { load(); }, [load]);

  const notifyLowAttendance = async () => {
    setNotifying(true);
    setNotifyResult('');
    try {
      const res = await api.post('/admin/low-attendance/notify', { start, end, department, year, threshold: 75 });
      if (!res.data.configured) {
        setNotifyResult(res.data.message);
      } else {
        setNotifyResult(`Emailed ${res.data.sent} student(s). ${res.data.skippedNoEmail} had no email on file, ${res.data.failed} failed to send.`);
      }
    } catch (e) {
      setNotifyResult('Failed to send notifications.');
    } finally {
      setNotifying(false);
    }
  };

  return (
    <div className="space-y-6">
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

      <div>
        <label className="block text-xs font-medium text-gray-500 mb-1">Year</label>
        <div className="flex flex-wrap gap-2">
          {['ALL', ...YEARS].map((y) => (
            <button
              key={y}
              onClick={() => setYear(y)}
              className={`px-4 py-2 rounded-lg text-sm font-medium border ${year === y ? 'sincet-btn text-white border-transparent' : 'bg-white text-gray-600 border-gray-200'}`}
            >
              {y === 'ALL' ? 'All Years' : `Year ${y}`}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="card p-5 text-center">
          <p className="text-3xl font-bold text-red-900">{data.overallPercentage}%</p>
          <p className="text-xs text-gray-500 mt-1">Overall attendance (selected range)</p>
        </div>
        <div className="card p-5 text-center">
          <p className="text-3xl font-bold text-red-600">{data.belowSeventyFive}</p>
          <p className="text-xs text-gray-500 mt-1">Students below 75%</p>
        </div>
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        <button onClick={notifyLowAttendance} disabled={notifying || data.belowSeventyFive === 0}
          className="sincet-btn disabled:opacity-50 text-white text-sm font-medium px-5 py-2.5 rounded-lg">
          {notifying ? 'Sending...' : `📧 Email Low Attendance Students (${data.belowSeventyFive})`}
        </button>
        {notifyResult && <span className="text-sm text-gray-600">{notifyResult}</span>}
      </div>

      <div className="card p-6 overflow-x-auto">
        {loading ? (
          <p className="text-sm text-gray-400">Loading...</p>
        ) : (
          <table className="attendance-table w-full">
            <thead>
              <tr><th>Student ID</th><th>Name</th><th>Department</th><th>Year</th><th>Class</th><th>Sessions</th><th>Attended</th><th>Percentage</th></tr>
            </thead>
            <tbody>
              {data.students.map((s) => (
                <tr key={s.identifier}>
                  <td>{s.identifier}</td><td>{s.name}</td><td>{s.department}</td><td>{s.year}</td><td>{s.class}</td>
                  <td>{s.total}</td><td>{s.attended}</td>
                  <td className={s.percentage < 75 ? 'text-red-600 font-semibold' : 'text-green-600 font-semibold'}>{s.percentage}%</td>
                </tr>
              ))}
              {data.students.length === 0 && (
                <tr><td colSpan={8} className="text-center text-gray-400 py-6">No records for this filter.</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
