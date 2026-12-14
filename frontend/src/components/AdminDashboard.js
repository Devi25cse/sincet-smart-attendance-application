import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import Header from './Header';
import AdminUsers from './AdminUsers';
import AdminVenues from './AdminVenues';
import AdminPercentage from './AdminPercentage';
import AdminStaffAttendance from './AdminStaffAttendance';
import AdminSessionLocks from './AdminSessionLocks';
import AdminHolidays from './AdminHolidays';
import AdminBackup from './AdminBackup';
import SmartAlerts from './SmartAlerts';
import AbsenteeAlerts from './AbsenteeAlerts';
import SecurityAlerts from './SecurityAlerts';
import { DEPARTMENTS, YEARS } from '../constants';
import { todayStr, firstOfMonthStr } from '../utils/dates';

const TABS = [
  ['reports', 'Student Reports'],
  ['percentage', 'Attendance %'],
  ['staffattendance', 'Staff Attendance'],
  ['users', 'Manage Users'],
  ['venues', 'Campus Locations'],
  ['locks', 'Session Locks'],
  ['holidays', 'Holidays'],
    ['smartalerts', 'Smart Alerts'],
  ['absentees', 'Absentee Alerts'],
  ['security', 'Security Alerts'],
  ['backup', 'Backup'],
];

const statusPill = {
  PRESENT: 'bg-green-100 text-green-700 border-green-200',
  ABSENT: 'bg-red-100 text-red-700 border-red-200',
  OD: 'bg-blue-100 text-blue-700 border-blue-200',
};

export default function AdminDashboard() {
  const { user } = useAuth();
  const [tab, setTab] = useState('reports');
  const [start, setStart] = useState(firstOfMonthStr());
  const [end, setEnd] = useState(todayStr());
  const [department, setDepartment] = useState('ALL');
  const [year, setYear] = useState('ALL');
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({ PRESENT: 0, ABSENT: 0, OD: 0 });
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState('');
  const [error, setError] = useState('');

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/admin/report', { params: { start, end, department, year } });
      setRows(res.data.rows);
      setSummary(res.data.summary);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load report.');
    } finally {
      setLoading(false);
    }
  }, [start, end, department, year]);

  useEffect(() => {
    if (tab === 'reports') loadReport();
  }, [tab, loadReport]);

  const handleExport = async (format) => {
    setExporting(format);
    setError('');
    try {
      const res = await api.get('/admin/report/export', {
        params: { start, end, department, year, format },
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `attendance_report_${start}_to_${end}.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setError('Export failed. Please try again.');
    } finally {
      setExporting('');
    }
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <Header title="Admin Dashboard" subtitle={`${user.name} · ${user.identifier}`} />

      <main className="max-w-6xl mx-auto p-6 space-y-6">
        <div className="flex flex-wrap gap-2">
          {TABS.map(([k, l]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`px-4 py-2 rounded-lg text-sm font-medium border ${
                tab === k ? 'sincet-btn text-white border-transparent' : 'bg-white text-gray-600 border-gray-200'
              }`}
            >
              {l}
            </button>
          ))}
        </div>

        {tab === 'users' && <AdminUsers />}
        {tab === 'venues' && <AdminVenues />}
        {tab === 'percentage' && <AdminPercentage />}
        {tab === 'staffattendance' && <AdminStaffAttendance />}
        {tab === 'locks' && <AdminSessionLocks />}
        {tab === 'holidays' && <AdminHolidays />}
                {tab === 'smartalerts' && <SmartAlerts />}
        {tab === 'absentees' && <AbsenteeAlerts />}
        {tab === 'security' && <SecurityAlerts />}
        {tab === 'backup' && <AdminBackup />}

        {tab === 'reports' && (
          <>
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
                <button
                  onClick={() => handleExport('xlsx')}
                  disabled={!!exporting}
                  className="bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white font-medium px-5 py-2.5 rounded-lg transition"
                >
                  {exporting === 'xlsx' ? 'Generating...' : '📊 Export Excel'}
                </button>
                <button
                  onClick={() => handleExport('pdf')}
                  disabled={!!exporting}
                  className="bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-medium px-5 py-2.5 rounded-lg transition"
                >
                  {exporting === 'pdf' ? 'Generating...' : '📄 Export PDF'}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Year</label>
              <div className="flex flex-wrap gap-2">
                {['ALL', ...YEARS].map((y) => (
                  <button
                    key={y}
                    onClick={() => setYear(y)}
                    className={`px-4 py-2 rounded-lg text-sm font-medium border ${
                      year === y ? 'sincet-btn text-white border-transparent' : 'bg-white text-gray-600 border-gray-200'
                    }`}
                  >
                    {y === 'ALL' ? 'All Years' : `Year ${y}`}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-4">
              <div className="card p-5 text-center">
                <p className="text-2xl font-bold text-green-600">{summary.PRESENT}</p>
                <p className="text-xs text-gray-500 mt-1">Present</p>
              </div>
              <div className="card p-5 text-center">
                <p className="text-2xl font-bold text-red-600">{summary.ABSENT}</p>
                <p className="text-xs text-gray-500 mt-1">Absent</p>
              </div>
              <div className="card p-5 text-center">
                <p className="text-2xl font-bold text-blue-600">{summary.OD}</p>
                <p className="text-xs text-gray-500 mt-1">On Duty</p>
              </div>
            </div>

            {error && (
              <div className="bg-red-50 text-red-700 text-sm px-4 py-3 rounded-lg border border-red-100">{error}</div>
            )}

            <div className="card p-6 overflow-x-auto">
              {loading ? (
                <p className="text-sm text-gray-400">Loading report...</p>
              ) : (
                <table className="attendance-table w-full">
                  <thead>
                    <tr>
                      <th>Student ID</th><th>Name</th><th>Department</th><th>Year</th><th>Class</th>
                      <th>Date</th><th>Session</th><th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, idx) => (
                      <tr key={idx}>
                        <td>{r.student_id}</td>
                        <td>{r.student_name}</td>
                        <td>{r.department}</td>
                        <td>{r.year}</td>
                        <td>{r.class}</td>
                        <td>{r.session_date}</td>
                        <td className="capitalize">{r.session_type}</td>
                        <td>
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium border ${statusPill[r.status] || ''}`}>
                            {r.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={8} className="text-center text-gray-400 py-6">
                          No attendance records found for this filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
