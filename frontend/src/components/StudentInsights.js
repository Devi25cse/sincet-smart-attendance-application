import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';

const riskStyle = {
  GOOD: 'bg-green-100 text-green-700',
  WARNING: 'bg-yellow-100 text-yellow-800',
  ALERT: 'bg-orange-100 text-orange-700',
  CRITICAL: 'bg-red-100 text-red-700',
  NO_DATA: 'bg-gray-100 text-gray-600',
};

export default function StudentInsights({ own = false }) {
  const [identifier, setIdentifier] = useState('');
  const [data, setData] = useState(null);
  const [ai, setAi] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (value) => {
    setBusy(true);
    setError('');
    setAi('');

    try {
      const res = own
        ? await api.get('/analytics/me')
        : await api.get(
            `/analytics/student/${encodeURIComponent(value.trim())}`
          );

      setData(res.data);
    } catch (e) {
      setData(null);
      setError(
        e.response?.data?.error || 'Unable to load student profile.'
      );
    } finally {
      setBusy(false);
    }
  }, [own]);

  useEffect(() => {
    if (own) {
      load('');
    }
  }, [own, load]);

  const generateAi = async () => {
    setBusy(true);
    setError('');
    setAi('');

    try {
      const res = await api.post(
        '/analytics/ai-insights',
        own ? {} : { rollNumber: data.profile.roll_number }
      );

      setAi(res.data.insight);
    } catch (e) {
      setError(
        e.response?.data?.error || 'AI insight generation failed.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4">

      {!own && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (identifier.trim()) load(identifier);
          }}
          className="card p-5 flex flex-wrap gap-3 items-end"
        >
          <div className="flex-1 min-w-52">
            <label className="block text-xs font-medium text-gray-500 mb-1">
              Student Roll Number
            </label>

            <input
              value={identifier}
              onChange={(e) =>
                setIdentifier(e.target.value.toUpperCase())
              }
              placeholder="Enter Roll Number"
              className="w-full border border-gray-300 rounded-lg px-3 py-2"
            />
          </div>

          <button
            disabled={busy || !identifier.trim()}
            className="sincet-btn text-white px-5 py-2 rounded-lg disabled:opacity-50"
          >
            {busy ? 'Loading...' : 'Search Student'}
          </button>
        </form>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 text-sm">
          {error}
        </div>
      )}

      {busy && !data && (
        <p className="text-sm text-gray-500">
          Loading student details...
        </p>
      )}

      {data && (
        <>
          <div className="card p-5">
            <div className="flex flex-wrap justify-between gap-3 items-start">

              <div>
                <h2 className="text-xl font-bold text-gray-800">
                  {data.profile.name}
                </h2>

                <p className="text-sm text-gray-500">
                  Student ID: {data.profile.identifier} ·
                  Roll No: {data.profile.roll_number || '-'} ·
                  {data.profile.department} ·
                  Year {data.profile.year || '-'} ·
                  {data.profile.class || '-'}
                </p>

                <p className="text-xs text-gray-500 mt-1">
                  Category: {data.profile.category} ·
                  Email: {data.profile.email || 'Not provided'}
                </p>
              </div>

              <span
                className={`px-3 py-1 rounded-full text-xs font-bold ${
                  riskStyle[data.summary.risk] || riskStyle.NO_DATA
                }`}
              >
                {data.summary.risk === 'NO_DATA'
                  ? 'NO ATTENDANCE DATA'
                  : data.summary.risk}
              </span>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-5">
              {[
                ['Attendance', `${data.summary.percentage}%`],
                ['Present + OD', data.summary.attended],
                ['Absent', data.summary.absent],
                ['Total Sessions', data.summary.totalSessions],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="bg-gray-50 rounded-lg p-3"
                >
                  <p className="text-xs text-gray-500">{label}</p>
                  <p className="text-2xl font-bold text-gray-800">
                    {value}
                  </p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3 mt-3 text-sm text-gray-600">
              <p>
                Morning attended: {data.summary.morning.present}/
                {data.summary.morning.total}
              </p>

              <p>
                Afternoon attended: {data.summary.afternoon.present}/
                {data.summary.afternoon.total}
              </p>
            </div>

            <button
              onClick={generateAi}
              disabled={busy}
              className="mt-4 sincet-btn text-white px-4 py-2 rounded-lg text-sm disabled:opacity-50"
            >
              {busy
                ? 'Generating...'
                : '✨ Smart Attendance Recommendations'}
            </button>

            {ai && (
              <div className="mt-4 p-4 rounded-lg bg-blue-50 border border-blue-100">
                <h3 className="font-semibold text-blue-900 mb-2">
                  Smart Attendance Recommendations
                </h3>

                <p className="text-sm text-gray-700 whitespace-pre-line">
                  {ai}
                </p>
              </div>
            )}
          </div>

          <div className="card p-5 overflow-x-auto">
            <h3 className="font-semibold mb-3">
              Monthly Attendance Analytics
            </h3>

            {data.monthly.length ? (
              <div className="space-y-3">
                {data.monthly.map((m) => {
                  const pct = m.total
                    ? Math.round(
                        ((m.present + m.od) / m.total) * 100
                      )
                    : 0;

                  return (
                    <div key={m.month}>
                      <div className="flex justify-between text-xs mb-1">
                        <span>{m.month}</span>
                        <span>
                          {pct}% ({m.present + m.od}/{m.total})
                        </span>
                      </div>

                      <div className="h-3 bg-gray-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-green-500 rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-gray-400">
                No attendance records available.
              </p>
            )}
          </div>

          <div className="card p-5 overflow-x-auto">
            <h3 className="font-semibold mb-3">
              Attendance History
            </h3>

            <table className="attendance-table w-full">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Session</th>
                  <th>Status</th>
                  <th>Marked By</th>
                </tr>
              </thead>

              <tbody>
                {data.history.slice(0, 100).map((r, i) => (
                  <tr
                    key={`${r.session_date}-${r.session_type}-${i}`}
                  >
                    <td>{r.session_date}</td>
                    <td className="capitalize">{r.session_type}</td>
                    <td>{r.status}</td>
                    <td>{r.marked_by || '-'}</td>
                  </tr>
                ))}

                {!data.history.length && (
                  <tr>
                    <td
                      colSpan={4}
                      className="text-center py-4 text-gray-400"
                    >
                      No attendance history found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}