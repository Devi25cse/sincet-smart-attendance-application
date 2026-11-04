import React, { useState } from 'react';

/** A text input with a show/hide eye toggle, styled to match the app's other inputs. */
export default function PasswordInput({ value, onChange, placeholder, required, className }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        type={visible ? 'text' : 'password'}
        required={required}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        className={(className || 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm') + ' pr-10'}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        tabIndex={-1}
        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 text-lg leading-none select-none"
        aria-label={visible ? 'Hide password' : 'Show password'}
      >
        {visible ? '🙈' : '👁️'}
      </button>
    </div>
  );
}
