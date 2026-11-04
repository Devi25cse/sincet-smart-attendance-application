import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import ChangePasswordModal from './ChangePasswordModal';

export default function Header({ title, subtitle }) {
  const { logout } = useAuth();
  const [showPwModal, setShowPwModal] = useState(false);

  return (
    <>
      <header className="sincet-header gap-2">
        <div className="flex items-center gap-2 md:gap-3 min-w-0">
          <img src="/logo.png" alt="SINCET" className="h-10 md:h-14 w-auto shrink-0" />
          <div className="min-w-0">
            <p className="text-[10px] md:text-xs tracking-wider text-yellow-300 font-semibold truncate">
              SINCET SMART ATTENDANCE APP
            </p>
            <h1 className="text-base md:text-lg font-bold text-white leading-tight truncate">{title}</h1>
            <p className="text-xs text-red-100 truncate">{subtitle}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setShowPwModal(true)}
            className="text-sm bg-white/15 hover:bg-white/25 text-white px-3 py-1.5 md:px-4 md:py-2 rounded-lg border border-white/30"
          >
            Change Password
          </button>
          <button
            onClick={logout}
            className="text-sm bg-white/15 hover:bg-white/25 text-white px-3 py-1.5 md:px-4 md:py-2 rounded-lg border border-white/30"
          >
            Logout
          </button>
        </div>
      </header>
      {showPwModal && <ChangePasswordModal onClose={() => setShowPwModal(false)} />}
    </>
  );
}
