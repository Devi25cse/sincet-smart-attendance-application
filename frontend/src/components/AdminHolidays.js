import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';
import { todayStr } from '../utils/dates';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export default function AdminHolidays() {
  const [holidays, setHolidays] = useState([]);
  const [workingDays, setWorkingDays] = useState([]);
  const [weeklyOff, setWeeklyOff] = useState([]);
  const [offNumbers, setOffNumbers] = useState([]);
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [wdDate, setWdDate] = useState('');
  const [wdNote, setWdNote] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const [h, w] = await Promise.all([api.get('/admin/holidays'), api.get('/admin/working-days')]);
      setHolidays(h.data.holidays);
      setWorkingDays(w.data.workingDays);
      setWeeklyOff(w.data.weeklyOffDays);
      setOffNumbers(w.data.weeklyOffNumbers);
    } catch (e) {
      setErr('Could not load the calendar.');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const add = async (e) => {
    e.preventDefault();
    setMsg(''); setErr('');
    try {
      await api.post('/admin/holidays', { date, name });
      setMsg('Holiday added. No attendance can be marked on this date.');
      setDate(''); setName('');
      load();
    } catch (e2) {
      setErr(e2.response?.data?.error || 'Failed to add holiday.');
    }
  };

  const toggleDay = (n) => {
    setOffNumbers((prev) => (prev.includes(n) ? prev.filter((x) => x !== n) : [...prev, n]));
  };

  const saveWeeklyOff = async () => {
    setMsg(''); setErr('');
    try {
      await api.put('/admin/weekly-off', { days: offNumbers });
      setMsg('Weekly off days saved.');
      load();
    } catch (e2) {
      setErr(e2.response?.data?.error || 'Failed to save.');
    }
  };

  const addWorkingDay = async (e) => {
    e.preventDefault();
    setMsg(''); setErr('');
    try {
      const res = await api.post('/admin/working-days', { date: wdDate, note: wdNote });
      setMsg(res.data.message);
      setWdDate(''); setWdNote('');
      load();
    } catch (e2) {
      setErr(e2.response?.data?.error || 'Failed to add working day.');
    }
  };

  const removeWorkingDay = async (id) => {
    if (!window.confirm('Remove this working-day exception? That date goes back to being a weekly off day.')) return;
    await api.delete(`/admin/working-days/${id}`);
    load();
  };

  const remove = async (id) => {
    if (!window.confirm('Remove this holiday? Attendance can be taken on this date again.')) return;
    await api.delete(`/admin/holidays/${id}`);
    load();
  };

  const today = todayStr();
  const upcoming = holidays.filter((h) => h.date >= today);
  const past = holidays.filter((h) => h.date < today);

  return (
    <div className="space-y-6">
      <div className="card p-6">
        <h2 className="font-semibold text-gray-800 mb-1">Holiday Calendar</h2>
        <p className="text-sm text-gray-500">
          On holidays, students cannot self check-in and staff cannot mark attendance or generate class codes.
        </p>
        <p className="text-sm text-gray-500 mt-2">
          Monday to Friday are working days automatically, you never need to enter them. You only enter the
          days that are different from the normal week.
        </p>
      </div>

      {err && <div className="bg-red-50 text-red-700 text-sm px-4 py-3 rounded-lg border border-red-100">{err}</div>}
      {msg && !err && <div className="bg-green-50 text-green-700 text-sm px-4 py-3 rounded-lg border border-green-100">{msg}</div>}

      <div className="card p-6 space-y-3">
        <h3 className="font-semibold text-gray-800">Days off every week</h3>
        <p className="text-sm text-gray-500">
          Tick the weekdays that are normally a holiday. Currently: <b>{weeklyOff.length ? weeklyOff.join(', ') : 'none'}</b>.
          If Saturdays are <b>mostly working</b>, leave Saturday unticked and add only the Saturdays that are off
          as holidays below. If Saturdays are <b>mostly off</b>, tick Saturday and add only the working Saturdays
          under "Working day exceptions".
        </p>
        <div className="flex flex-wrap gap-2">
          {DAY_NAMES.map((d, n) => (
            <button
              key={d}
              type="button"
              onClick={() => toggleDay(n)}
              className={`px-4 py-2 rounded-lg text-sm font-medium border ${offNumbers.includes(n) ? 'sincet-btn text-white border-transparent' : 'bg-white text-gray-600 border-gray-200'}`}
            >
              {d}
            </button>
          ))}
        </div>
        <button onClick={saveWeeklyOff} className="sincet-btn text-white text-sm font-medium px-5 py-2 rounded-lg">
          Save weekly off days
        </button>
      </div>

      <form onSubmit={add} className="card p-5 space-y-3">
        <h3 className="font-semibold text-gray-800">Add a holiday</h3>
        <div className="flex flex-wrap gap-3 items-end">
          <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2 text-sm" />
          <input required placeholder="Holiday name (e.g. Diwali)" value={name} onChange={(e) => setName(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2 text-sm flex-1 min-w-[180px]" />
          <button type="submit" className="sincet-btn text-white text-sm font-medium px-5 py-2 rounded-lg">Add Holiday</button>
        </div>
      </form>

      <div className="card p-6">
        <h3 className="text-sm font-semibold text-gray-600 mb-3">Upcoming holidays</h3>
        <table className="attendance-table w-full">
          <thead><tr><th>Date</th><th>Name</th><th></th></tr></thead>
          <tbody>
            {upcoming.map((h) => (
              <tr key={h.id}>
                <td>{h.date}</td><td>{h.name}</td>
                <td><button onClick={() => remove(h.id)} className="text-xs text-red-600">Remove</button></td>
              </tr>
            ))}
            {upcoming.length === 0 && <tr><td colSpan={3} className="text-center text-gray-400 py-4">No upcoming holidays set.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card p-6 space-y-4">
        <div>
          <h3 className="font-semibold text-gray-800">Working day exceptions</h3>
          <p className="text-sm text-gray-500">
            Pick a weekly-off day (for example a Saturday) that is a normal working day. Attendance works on that date as usual.
          </p>
        </div>
        <form onSubmit={addWorkingDay} className="flex flex-wrap gap-3 items-end">
          <input type="date" required value={wdDate} onChange={(e) => setWdDate(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2 text-sm" />
          <input placeholder="Note (optional, e.g. Make-up Saturday)" value={wdNote} onChange={(e) => setWdNote(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2 text-sm flex-1 min-w-[180px]" />
          <button type="submit" className="sincet-btn text-white text-sm font-medium px-5 py-2 rounded-lg">Mark as working day</button>
        </form>
        <table className="attendance-table w-full">
          <thead><tr><th>Date</th><th>Note</th><th></th></tr></thead>
          <tbody>
            {workingDays.map((w) => (
              <tr key={w.id}>
                <td>{w.date}</td><td>{w.note || '-'}</td>
                <td><button onClick={() => removeWorkingDay(w.id)} className="text-xs text-red-600">Remove</button></td>
              </tr>
            ))}
            {workingDays.length === 0 && <tr><td colSpan={3} className="text-center text-gray-400 py-4">No working-day exceptions.</td></tr>}
          </tbody>
        </table>
      </div>

      {past.length > 0 && (
        <div className="card p-6">
          <h3 className="text-sm font-semibold text-gray-600 mb-3">Past holidays</h3>
          <table className="attendance-table w-full">
            <thead><tr><th>Date</th><th>Name</th><th></th></tr></thead>
            <tbody>
              {past.map((h) => (
                <tr key={h.id}>
                  <td>{h.date}</td><td>{h.name}</td>
                  <td><button onClick={() => remove(h.id)} className="text-xs text-red-600">Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
