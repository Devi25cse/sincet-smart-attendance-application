import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';
import { DEPARTMENTS } from '../constants';
import { todayStr, firstOfMonthStr } from '../utils/dates';

const statusPill = {
  PRESENT: 'bg-green-100 text-green-700 border-green-200',
  ABSENT: 'bg-red-100 text-red-700 border-red-200',
};

export default function AdminStaffAttendance() {
  const [start, setStart] = useState(firstOfMonthStr());
  const [end, setEnd] = useState(todayStr());
  const [department, setDepartment] = useState('ALL');
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({ PRESENT: 0, ABSENT: 0 });
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/admin/staff-attendance', { params: { start, end, department } });
      setRows(res.data.rows);
      setSummary(res.data.summary);
    } catch (e) {
      setError('Failed to load staff attendance.');
    } finally {
      setLoading(false);
    }
  }, [start, end, department]);

  useEffect(() => { load(); }, [load]);

  const handleExport = async (format) => {
    setExporting(format);
    setError('');
    try {
      const res = await api.get('/admin/staff-attendance/export', {
        params: { start, end, department, format },
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `staff_attendance_${start}_to_${end}.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (e) {
      setError('Export failed. Please try again.');
    } finally {
      setExporting('');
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
        <div className="ml-auto flex gap-2">
          <button onClick={() => handleExport('xlsx')} disabled={!!exporting}
            className="bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white font-medium px-5 py-2.5 rounded-lg transition">
            {exporting === 'xlsx' ? 'Generating...' : '📊 Export Excel'}
          </button>
          <button onClick={() => handleExport('pdf')} disabled={!!exporting}
            className="bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-medium px-5 py-2.5 rounded-lg transition">
            {exporting === 'pdf' ? 'Generating...' : '📄 Export PDF'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="card p-5 text-center">
          <p className="text-3xl font-bold text-green-600">{summary.PRESENT}</p>
          <p className="text-xs text-gray-500 mt-1">Staff check-ins (present)</p>
        </div>
        <div className="card p-5 text-center">
          <p className="text-3xl font-bold text-red-600">{summary.ABSENT}</p>
          <p className="text-xs text-gray-500 mt-1">Marked absent</p>
        </div>
      </div>

      {error && <div className="bg-red-50 text-red-700 text-sm px-4 py-3 rounded-lg border border-red-100">{error}</div>}

      <div className="card p-6 overflow-x-auto">
        {loading ? (
          <p className="text-sm text-gray-400">Loading...</p>
        ) : (
          <table className="attendance-table w-full">
            <thead><tr><th>Staff ID</th><th>Name</th><th>Department</th><th>Date</th><th>Status</th><th>Marked By</th></tr></thead>
            <tbody>
              {rows.map((r, idx) => (
                <tr key={idx}>
                  <td>{r.identifier}</td><td>{r.name}</td><td>{r.department}</td><td>{r.session_date}</td>
                  <td><span className={`px-2 py-0.5 rounded-full text-xs font-medium border ${statusPill[r.status] || ''}`}>{r.status}</span></td>
                  <td>{r.marked_by || '-'}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={6} className="text-center text-gray-400 py-6">No staff attendance records for this filter.</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
