import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';
import { getLocation, describeCheckinError } from '../utils/location';

export default function StaffClassCode({ department, sessionDate, sessionType }) {
  const [code, setCode] = useState(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [locating, setLocating] = useState(false);

  const checkStatus = useCallback(async () => {
    try {
      const res = await api.get('/staff/class-code/status', {
        params: { session_date: sessionDate, session_type: sessionType, department },
      });
      if (res.data.active) {
        setCode(res.data.code);
        setSecondsLeft(Math.max(0, Math.round((new Date(res.data.expiresAt).getTime() - Date.now()) / 1000)));
      } else {
        setCode(null);
      }
    } catch (e) {
      // non-fatal
    }
  }, [sessionDate, sessionType, department]);

  useEffect(() => { checkStatus(); }, [checkStatus]);

  useEffect(() => {
    if (!code) return undefined;
    const t = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) { clearInterval(t); setCode(null); return 0; }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [code]);

  const generate = async () => {
    setError('');
    setLoading(true);
    setLocating(true);
    try {
      const loc = await getLocation();
      setLocating(false);
      const res = await api.post('/staff/class-code/generate', {
        session_date: sessionDate,
        session_type: sessionType,
        department,
        latitude: loc.latitude,
        longitude: loc.longitude,
        accuracy: loc.accuracy,
      });
      setCode(res.data.code);
      setSecondsLeft(res.data.ttlMinutes * 60);
    } catch (e) {
      setLocating(false);
      setError(describeCheckinError(e, 'Failed to generate code.'));
    } finally {
      setLoading(false);
    }
  };

  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;

  return (
    <div className="card p-8 text-center space-y-4">
      <h2 className="font-semibold text-gray-800 text-lg">Class Code (announce to the whole class)</h2>
      <p className="text-sm text-gray-500 max-w-lg mx-auto">
        You must be physically on campus to generate a code (your browser will ask for your location). Once generated,
        read it out loud or show it on the projector. Students who are on campus and type it into their app are marked{' '}
        <b>PRESENT</b> for the <b>{sessionType}</b> session on {sessionDate}.
      </p>

      {error && <div className="bg-red-50 text-red-700 text-sm px-4 py-2 rounded-lg border border-red-100 inline-block">{error}</div>}

      {code ? (
        <div>
          <div className="text-6xl font-extrabold tracking-widest sincet-btn text-white inline-block px-10 py-6 rounded-2xl">
            {code}
          </div>
          <p className="text-sm text-gray-500 mt-3">
            Expires in <span className="font-semibold text-red-500">{mins}:{String(secs).padStart(2, '0')}</span>
          </p>
          <button onClick={generate} disabled={loading}
            className="mt-4 bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-medium px-4 py-2 rounded-lg">
            {locating ? 'Getting your location...' : 'Generate a new code'}
          </button>
        </div>
      ) : (
        <button onClick={generate} disabled={loading}
          className="sincet-btn disabled:opacity-50 text-white font-medium px-8 py-4 rounded-xl text-lg">
          {loading ? (locating ? 'Getting your location...' : 'Generating...') : 'Generate Class Code'}
        </button>
      )}
    </div>
  );
}
