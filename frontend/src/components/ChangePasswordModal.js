import React, { useState } from 'react';
import api from '../api/axios';
import PasswordInput from './PasswordInput';

export default function ChangePasswordModal({ onClose }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError(''); setSuccess('');
    if (newPassword.length < 6) { setError('New password must be at least 6 characters.'); return; }
    if (newPassword !== confirmPassword) { setError('New password and confirm password do not match.'); return; }
    setSubmitting(true);
    try {
      await api.put('/auth/change-password', { currentPassword, newPassword });
      setSuccess('Password changed successfully.');
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to change password.');
    } finally {
      setSubmitting(false);
    }
  };

  const field = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm';

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 px-4">
      <div className="bg-white rounded-xl p-6 w-full max-w-sm shadow-xl">
        <div className="flex justify-between items-center mb-4">
          <h3 className="font-semibold text-gray-800 text-lg">Change Password</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <PasswordInput required placeholder="Current password" value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)} className={field} />
          <PasswordInput required placeholder="New password (min 6 characters)" value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)} className={field} />
          <PasswordInput required placeholder="Confirm new password" value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)} className={field} />
          {error && <div className="bg-red-50 text-red-700 text-xs px-3 py-2 rounded-lg border border-red-100">{error}</div>}
          {success && <div className="bg-green-50 text-green-700 text-xs px-3 py-2 rounded-lg border border-green-100">{success}</div>}
          <button type="submit" disabled={submitting}
            className="w-full sincet-btn disabled:opacity-50 text-white font-medium py-2 rounded-lg text-sm">
            {submitting ? 'Saving...' : 'Change Password'}
          </button>
        </form>
      </div>
    </div>
  );
}
