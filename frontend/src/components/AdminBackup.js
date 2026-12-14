import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';

function formatSize(bytes) {
  if (bytes > 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function AdminBackup() {
  const [info, setInfo] = useState({ backups: [], keepDays: 14, copyDirConfigured: false });
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/admin/backups');
      setInfo(res.data);
    } catch (e) {
      setErr('Could not load backups.');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const download = async (path, filename, busyKey) => {
    setBusy(busyKey);
    setErr('');
    try {
      const res = await api.get(path, { responseType: 'blob' });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      load();
    } catch (e) {
      setErr('Download failed. Please try again.');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-6">
      <div className="card p-6 space-y-3">
        <h2 className="font-semibold text-gray-800">Database Backups</h2>
        <p className="text-sm text-gray-500">
          A backup is made automatically every day and the last {info.keepDays} days are kept on the server computer.
          That alone is <b>not enough</b>: if the computer's disk dies, the backups die with it.
        </p>
        <div className={`text-sm px-4 py-3 rounded-lg border ${info.copyDirConfigured ? 'bg-green-50 text-green-700 border-green-100' : 'bg-yellow-50 text-yellow-800 border-yellow-200'}`}>
          {info.copyDirConfigured
            ? '✅ Every daily backup is also copied automatically to your second location (BACKUP_COPY_DIR).'
            : '⚠️ No second location set. In backend/.env set BACKUP_COPY_DIR to a folder on another drive (pen drive, Google Drive/OneDrive folder, or a network share), or download a backup below regularly and keep it somewhere else.'}
        </div>
        <div className="text-sm px-4 py-3 rounded-lg border bg-blue-50 text-blue-800 border-blue-100">
          ℹ️ These <b>.db</b> files are a raw copy of the whole database. They are <b>not meant to be opened</b> (Word or
          Excel will only show unreadable symbols). They are only used to restore the app. To read your data, use
          <b> Student Reports → Export Excel / PDF</b>.
        </div>
        <button
          onClick={() => download('/admin/backups/now', `attendance_backup_${new Date().toISOString().slice(0, 10)}.db`, 'now')}
          disabled={busy === 'now'}
          className="sincet-btn disabled:opacity-50 text-white text-sm font-medium px-5 py-2.5 rounded-lg"
        >
          {busy === 'now' ? 'Preparing...' : '⬇️ Backup now & download'}
        </button>
      </div>

      {err && <div className="bg-red-50 text-red-700 text-sm px-4 py-3 rounded-lg border border-red-100">{err}</div>}

      <div className="card p-6 overflow-x-auto">
        <table className="attendance-table w-full">
          <thead><tr><th>Backup file</th><th>Size</th><th>Created</th><th></th></tr></thead>
          <tbody>
            {info.backups.map((b) => (
              <tr key={b.name}>
                <td className="font-mono text-xs">{b.name}</td>
                <td>{formatSize(b.sizeBytes)}</td>
                <td className="text-xs text-gray-500">{new Date(b.modifiedAt).toLocaleString()}</td>
                <td>
                  <button onClick={() => download(`/admin/backups/download/${b.name}`, b.name, b.name)} disabled={busy === b.name}
                    className="text-xs text-indigo-600 font-medium">
                    {busy === b.name ? 'Downloading...' : 'Download'}
                  </button>
                </td>
              </tr>
            ))}
            {info.backups.length === 0 && <tr><td colSpan={4} className="text-center text-gray-400 py-6">No backups yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card p-6">
        <h3 className="font-semibold text-gray-800 mb-2">How to restore a backup (if something goes wrong)</h3>
        <ol className="text-sm text-gray-600 list-decimal pl-5 space-y-1">
          <li>Stop the backend (press Ctrl + C in its terminal).</li>
          <li>Go to <span className="font-mono">backend/data/</span> and rename <span className="font-mono">attendance.db</span> to <span className="font-mono">attendance.db.broken</span>.</li>
          <li>Copy the backup file there and rename it to <span className="font-mono">attendance.db</span>.</li>
          <li>Delete <span className="font-mono">attendance.db-wal</span> and <span className="font-mono">attendance.db-shm</span> if they exist, then start the backend again.</li>
        </ol>
      </div>
    </div>
  );
}
