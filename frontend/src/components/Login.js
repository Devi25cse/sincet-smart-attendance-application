import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import PasswordInput from './PasswordInput';

const ROLES = [
  { value: 'student', label: 'Student', idLabel: 'Student ID', hint: 'e.g. STU001' },
  { value: 'staff', label: 'Staff', idLabel: 'Staff ID', hint: 'e.g. STAFF001' },
  { value: 'admin', label: 'Admin', idLabel: 'Admin ID', hint: 'e.g. ADMIN001' },
];

export default function Login() {
  const [role, setRole] = useState('student');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();
  const active = ROLES.find((r) => r.value === role);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const user = await login(identifier.trim(), password, role);
      navigate(`/${user.role}`, { replace: true });
    } catch (err) {
      setError(err.response?.data?.error || 'Login failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="min-h-screen flex flex-col md:flex-row"
      style={{ background: 'linear-gradient(135deg, #4a0d16, #7a1523 50%, #a3202f)' }}
    >
      <div className="md:w-1/2 flex flex-col items-center justify-center px-4 pt-6 pb-3 md:p-10 text-center">
        <img
          src="/logo.png"
          alt="SINCET Logo"
          className="w-28 md:w-80 max-w-full"
          style={{ filter: 'drop-shadow(0 8px 16px rgba(0,0,0,0.35))' }}
        />
        <h1 className="text-2xl md:text-3xl font-extrabold text-white mt-3 md:mt-8 tracking-wide">SINCET</h1>
        <h2 className="text-sm md:text-xl font-bold tracking-widest mt-1" style={{ color: '#f3d36b' }}>
          SMART ATTENDANCE APP
        </h2>
        <p className="hidden md:block text-red-100 text-sm mt-3">
          Sir Issac Newton College of Engineering and Technology
        </p>
        <p className="hidden md:block text-red-200 text-xs mt-1 italic">Fast Forward To Success</p>
      </div>

      <div className="md:w-1/2 flex items-start md:items-center justify-center px-4 pb-6 md:p-6">
        <div className="card w-full max-w-md p-5 md:p-8" style={{ borderTop: '5px solid #d4a72c' }}>
          <h3 className="text-xl md:text-2xl font-bold text-gray-800">Welcome back</h3>
          <p className="text-gray-500 text-sm mb-4 md:mb-6">Sign in to continue</p>

          <div className="grid grid-cols-3 gap-2 mb-4 md:mb-6">
            {ROLES.map((r) => (
              <button
                key={r.value}
                type="button"
                onClick={() => setRole(r.value)}
                className={`py-2 rounded-lg text-sm font-medium border transition ${
                  role === r.value ? 'text-white border-transparent sincet-btn' : 'bg-white text-gray-600 border-gray-200'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{active.idLabel}</label>
              <input
                type="text" required value={identifier}
                onChange={(e) => setIdentifier(e.target.value)} placeholder={active.hint}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-yellow-400"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Password</label>
              <PasswordInput
                required value={password}
                onChange={(e) => setPassword(e.target.value)} placeholder="Enter password"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-yellow-400"
              />
            </div>
            {error && (
              <div className="bg-red-50 text-red-700 text-sm px-3 py-2 rounded-lg border border-red-100">{error}</div>
            )}
            <button
              type="submit" disabled={submitting}
              className="w-full sincet-btn disabled:opacity-60 text-white font-medium py-2.5 rounded-lg transition"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
