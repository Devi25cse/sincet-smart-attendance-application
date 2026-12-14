import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';
import { todayStr, firstOfMonthStr } from '../utils/dates';

const statusPill = {
  PRESENT: 'bg-green-100 text-green-700 border-green-200',
  ABSENT: 'bg-red-100 text-red-700 border-red-200',
  OD: 'bg-blue-100 text-blue-700 border-blue-200',
};

export default function StaffReport({ department }) {
  const [start, setStart] = useState(firstOfMonthStr());
  const [end, setEnd] = useState(todayStr());
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/staff/report', { params: { start, end } });
      setRows(res.data.rows);
    } catch (e) {
      setError('Failed to load report.');
    } finally {
      setLoading(false);
    }
  }, [start, end]);

  useEffect(() => { load(); }, [load]);

  const download = async (format) => {
    setExporting(format);
    setError('');
    try {
      const res = await api.get('/staff/report/export', { params: { start, end, format }, responseType: 'blob' });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `attendance_${department}_${start}_to_${end}.${format}`;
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
        <div className="ml-auto flex gap-2">
          <button onClick={() => download('xlsx')} disabled={!!exporting}
            className="bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white font-medium px-4 py-2.5 rounded-lg text-sm">
            {exporting === 'xlsx' ? 'Generating...' : '📊 Export Excel'}
          </button>
          <button onClick={() => download('pdf')} disabled={!!exporting}
            className="bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-medium px-4 py-2.5 rounded-lg text-sm">
            {exporting === 'pdf' ? 'Generating...' : '📄 Export PDF'}
          </button>
        </div>
      </div>

      {error && <div className="bg-red-50 text-red-700 text-sm px-4 py-3 rounded-lg border border-red-100">{error}</div>}

      <div className="card p-6 overflow-x-auto">
        {loading ? (
          <p className="text-sm text-gray-400">Loading...</p>
        ) : (
          <table className="attendance-table w-full">
            <thead><tr><th>Student ID</th><th>Name</th><th>Date</th><th>Session</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((r, idx) => (
                <tr key={idx}>
                  <td>{r.student_id}</td><td>{r.student_name}</td>
                  <td>{r.session_date}</td><td className="capitalize">{r.session_type}</td>
                  <td><span className={`px-2 py-0.5 rounded-full text-xs font-medium border ${statusPill[r.status] || ''}`}>{r.status}</span></td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={5} className="text-center text-gray-400 py-6">No records for this range.</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
