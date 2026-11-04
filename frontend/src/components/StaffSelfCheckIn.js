import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';
import { getLocation, describeCheckinError } from '../utils/location';

const statusColor = {
  PRESENT: 'bg-green-100 text-green-700 border-green-200',
  ABSENT: 'bg-red-100 text-red-700 border-red-200',
};

export default function StaffSelfCheckIn() {
  const [status, setStatus] = useState(null);
  const [otp, setOtp] = useState(null);
  const [otpInput, setOtpInput] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [locating, setLocating] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await api.get('/staff/attendance/status');
      setStatus(res.data);
    } catch (err) {
      // non-fatal
    }
  }, []);

  useEffect(() => { loadStatus(); }, [loadStatus]);

  useEffect(() => {
    if (!otp) return undefined;
    const timer = setInterval(() => {
      const remaining = Math.max(0, Math.round((new Date(otp.expiresAt).getTime() - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining <= 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [otp]);

  const requestOtp = async () => {
    setError(''); setMessage(''); setLoading(true); setLocating(true);
    try {
      const loc = await getLocation();
      setLocating(false);
      const res = await api.post('/staff/attendance/checkin/otp/request', {
        latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy,
      });
      setOtp({ code: res.data.otp, expiresAt: res.data.expiresAt });
      setOtpInput('');
      setSecondsLeft(res.data.ttlSeconds);
      setMessage(res.data.message);
    } catch (err) {
      setLocating(false);
      setError(describeCheckinError(err, 'Unable to generate OTP.'));
    } finally {
      setLoading(false);
    }
  };

  const verifyOtp = async (e) => {
    e.preventDefault();
    setError(''); setMessage(''); setLoading(true);
    try {
      const res = await api.post('/staff/attendance/checkin/otp/verify', { code: otpInput });
      setMessage(res.data.message);
      setOtp(null);
      await loadStatus();
    } catch (err) {
      setError(err.response?.data?.error || 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="card p-6 space-y-4">
      <div>
        <h2 className="font-semibold text-gray-800">My Attendance Today</h2>
        <span className={`inline-block mt-2 px-3 py-1 rounded-full text-sm font-semibold border ${statusColor[status?.status] || 'bg-gray-100 text-gray-700 border-gray-200'}`}>
          {status?.status || 'ABSENT'}
        </span>
      </div>

      {status?.isHoliday && (
        <div className="bg-yellow-50 border border-yellow-200 text-yellow-800 text-sm px-4 py-3 rounded-lg">
          🎉 Today is a holiday ({status.holidayName}). Attendance is not being taken.
        </div>
      )}
      {error && <div className="bg-red-50 text-red-700 text-sm px-3 py-2 rounded-lg border border-red-100">{error}</div>}
      {message && !error && <div className="bg-green-50 text-green-700 text-sm px-3 py-2 rounded-lg border border-green-100">{message}</div>}

      {!otp && (
        <>
          <button
            onClick={requestOtp}
            disabled={loading || !status?.canCheckIn}
            className="sincet-btn hover:opacity-90 disabled:opacity-50 text-white font-medium px-5 py-2.5 rounded-lg transition"
          >
            {status?.status === 'PRESENT' ? 'Already Checked In' : locating ? 'Getting your location...' : 'Check In (uses your location)'}
          </button>
          <p className="text-xs text-gray-400">📍 Your browser will ask for location access to confirm you're on campus.</p>
        </>
      )}

      {otp && (
        <form onSubmit={verifyOtp} className="space-y-3">
          <div className="flex items-center gap-3">
            <div className="text-3xl font-bold tracking-widest text-red-900 bg-red-50 px-4 py-2 rounded-lg">{otp.code}</div>
            <div className="text-sm text-gray-500">Expires in <span className="font-semibold text-red-500">{secondsLeft}s</span></div>
          </div>
          <input
            type="text" maxLength={6} value={otpInput}
            onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
            placeholder="Enter 6-digit OTP"
            className="w-full max-w-xs border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-yellow-400 tracking-widest text-center text-lg"
          />
          <div>
            <button type="submit" disabled={loading || secondsLeft <= 0 || otpInput.length !== 6}
              className="bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white font-medium px-5 py-2.5 rounded-lg transition">
              Confirm Attendance
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
