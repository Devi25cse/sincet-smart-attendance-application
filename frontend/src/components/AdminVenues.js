import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';
import { DEPARTMENTS } from '../constants';
import { getLocation } from '../utils/location';

export default function AdminVenues() {
  const [venues, setVenues] = useState([]);
  const [name, setName] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [radius, setRadius] = useState('60');
  const [department, setDepartment] = useState('');
  const [locating, setLocating] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/admin/venues');
      setVenues(res.data.venues);
    } catch (e) {
      setErr('Could not load campus locations.');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const useMyLocation = async () => {
    setErr(''); setMsg('');
    setLocating(true);
    try {
      const loc = await getLocation();
      setLatitude(loc.latitude.toFixed(6));
      setLongitude(loc.longitude.toFixed(6));
      setMsg(`Location captured (±${Math.round(loc.accuracy)}m accuracy). Stand in the middle of the block/classroom before saving.`);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLocating(false);
    }
  };

  const add = async (e) => {
    e.preventDefault();
    setMsg(''); setErr('');
    try {
      await api.post('/admin/venues', {
        name, latitude: Number(latitude), longitude: Number(longitude), radius_meters: Number(radius), department,
      });
      setMsg('Campus location added.');
      setName(''); setLatitude(''); setLongitude(''); setRadius('60'); setDepartment('');
      load();
    } catch (e2) {
      setErr(e2.response?.data?.error || 'Failed to add location.');
    }
  };

  const remove = async (id) => {
    if (!window.confirm('Remove this campus location? Students will no longer be able to check in near it.')) return;
    await api.delete(`/admin/venues/${id}`);
    load();
  };

  const field = 'border border-gray-300 rounded-lg px-3 py-2 text-sm';

  return (
    <div className="space-y-6">
      <div className="card p-5">
        <h2 className="font-semibold text-gray-800 mb-1">Campus Locations (GPS check-in zones)</h2>
        <p className="text-sm text-gray-500">
          Students and staff can check in only when their phone's GPS location is within the radius of one of these
          points. Add one entry per block/building: walk to the middle of that block with this page open and tap
          "Use my current location" to capture accurate coordinates.
        </p>
      </div>

      {err && <div className="bg-red-50 text-red-700 text-sm px-4 py-3 rounded-lg border border-red-100">{err}</div>}
      {msg && !err && <div className="bg-green-50 text-green-700 text-sm px-4 py-3 rounded-lg border border-green-100">{msg}</div>}

      <form onSubmit={add} className="card p-5 space-y-3">
        <div className="flex flex-wrap gap-3">
          <input required placeholder="Location name (e.g. Block A - CSE)" value={name} onChange={(e) => setName(e.target.value)} className={`${field} flex-1 min-w-[200px]`} />
          <input required placeholder="Latitude" value={latitude} onChange={(e) => setLatitude(e.target.value)} className={`${field} w-36`} />
          <input required placeholder="Longitude" value={longitude} onChange={(e) => setLongitude(e.target.value)} className={`${field} w-36`} />
          <input required type="number" min="10" max="1000" placeholder="Radius (m)" value={radius} onChange={(e) => setRadius(e.target.value)} className={`${field} w-32`} />
          <select value={department} onChange={(e) => setDepartment(e.target.value)} className={`${field} w-56`}>
            <option value="">All departments (open to everyone)</option>
            {DEPARTMENTS.map((d) => <option key={d} value={d}>{d} only</option>)}
          </select>
        </div>
        <p className="text-xs text-gray-500">
          Leave department as "All departments" for a shared location (e.g. main gate), or restrict a block to one
          department (e.g. only CSE students and staff can check in near the CSE block).
        </p>
        <div className="flex gap-3">
          <button type="button" onClick={useMyLocation} disabled={locating}
            className="bg-gray-100 hover:bg-gray-200 disabled:opacity-50 text-gray-700 text-sm font-medium px-4 py-2 rounded-lg">
            📍 {locating ? 'Getting location...' : 'Use my current location'}
          </button>
          <button type="submit" className="sincet-btn text-white text-sm font-medium px-5 py-2 rounded-lg">
            Save location
          </button>
        </div>
      </form>

      <div className="card p-5 overflow-x-auto">
        <table className="attendance-table w-full">
          <thead><tr><th>Name</th><th>Department</th><th>Latitude</th><th>Longitude</th><th>Radius</th><th></th></tr></thead>
          <tbody>
            {venues.map((v) => (
              <tr key={v.id}>
                <td>{v.name}</td>
                <td>{v.department || <span className="text-gray-400">All</span>}</td>
                <td className="font-mono text-xs">{v.latitude}</td>
                <td className="font-mono text-xs">{v.longitude}</td>
                <td>{v.radius_meters}m</td>
                <td><button onClick={() => remove(v.id)} className="text-xs text-red-600">Remove</button></td>
              </tr>
            ))}
            {venues.length === 0 && (
              <tr><td colSpan={6} className="text-center text-gray-400 py-6">
                No locations yet. Nobody can check in until you add at least one.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
