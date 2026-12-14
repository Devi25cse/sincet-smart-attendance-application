import React, { useCallback, useEffect, useState } from 'react';
import api from '../api/axios';
import { DEPARTMENTS, YEARS } from '../constants';
import PasswordInput from './PasswordInput';

const emptyForm = {
  role: 'student',
  identifier: '',
  roll_number: '',
  is_elite: 0,
  name: '',
  department: '',
  class: '',
  year: '',
  email: '',
  password: ''
};

const inp = 'border border-gray-300 rounded-lg px-3 py-2 w-full text-sm';

// Year buttons
function YearButtons({ value, onChange, years = YEARS }) {
  return (
    <div className="flex gap-2">
      {years.map((y) => (
        <button
          key={y}
          type="button"
          onClick={() => onChange(y)}
          className={`flex-1 py-2 rounded-lg text-sm font-medium border ${
            value === y
              ? 'sincet-btn text-white border-transparent'
              : 'bg-white text-gray-600 border-gray-200'
          }`}
        >
          Year {y}
        </button>
      ))}
    </div>
  );
}

export default function AdminUsers() {
  const [users, setUsers] = useState([]);
  const [filterRole, setFilterRole] = useState('ALL');
  const [filterDept, setFilterDept] = useState('ALL');
  const [filterYear, setFilterYear] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('active');
  const [q, setQ] = useState('');

  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);

  const [bulkRole, setBulkRole] = useState('student');
  const [bulkDept, setBulkDept] = useState(DEPARTMENTS[0]);
  const [bulkYear, setBulkYear] = useState('1');
  const [bulkText, setBulkText] = useState('');

  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/admin/users', {
        params: {
          role: filterRole,
          department: filterDept,
          year: filterYear,
          status: filterStatus,
          q
        }
      });

      setUsers(res.data.users || []);
    } catch (e) {
      setErr('Could not load users.');
    }
  }, [filterRole, filterDept, filterYear, filterStatus, q]);

  useEffect(() => {
    load();
  }, [load]);

  const notify = (m, e = '') => {
    setMsg(m);
    setErr(e);
  };

  const setField = (k) => (e) => {
    setForm({ ...form, [k]: e.target.value });
  };

  const startEdit = (u) => {
    setEditingId(u.id);

    setForm({
      role: u.role,
      identifier: u.identifier,
      roll_number: u.roll_number || '',
      is_elite: u.is_elite || 0,
      name: u.name || '',
      department: u.department || '',
      class: u.class || '',
      year: u.year || '',
      email: u.email || '',
      password: ''
    });

    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setForm(emptyForm);
  };

  const submitForm = async (e) => {
    e.preventDefault();

    try {
      if (editingId) {
        await api.put(`/admin/users/${editingId}`, form);
        notify('User updated.');
        setEditingId(null);
      } else {
        await api.post('/admin/users', form);
        notify('User created. They can log in now.');
      }

      setForm({
        ...emptyForm,
        role: form.role,
        department: form.department
      });

      load();
    } catch (e2) {
      notify(
        '',
        e2.response?.data?.error || 'Failed to save user.'
      );
    }
  };

  // Bulk import
  const bulkImport = async () => {
    const rows = bulkText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => l.split(',').map((s) => s.trim()))
      .filter(
        (r) =>
          r[0].toLowerCase() !== 'identifier' &&
          r[0].toLowerCase() !== 'id'
      )
      .map(([identifier, name, klass, password]) => ({
        identifier,
        name,
        department: bulkDept,
        class: klass || (bulkRole === 'student' ? bulkDept : undefined),
        year: bulkRole === 'student' ? bulkYear : undefined,
        password
      }));

    if (!rows.length) {
      return notify('', 'Paste at least one line first.');
    }

    try {
      const res = await api.post('/admin/users/bulk', {
        role: bulkRole,
        users: rows
      });

      const s = res.data.skipped || [];

      notify(
        `Created ${res.data.created}, skipped ${s.length}${
          s.length
            ? ': ' +
              s
                .slice(0, 5)
                .map((x) => `${x.identifier} (${x.reason})`)
                .join(', ')
            : ''
        }`
      );

      setBulkText('');
      load();
    } catch (e2) {
      notify(
        '',
        e2.response?.data?.error || 'Import failed.'
      );
    }
  };

  const onFile = (e) => {
    const f = e.target.files[0];

    if (!f) return;

    const r = new FileReader();

    r.onload = () => setBulkText(String(r.result));
    r.readAsText(f);
  };

  const resetPw = async (u) => {
    const p = window.prompt(
      `New password for ${u.identifier} (min 6 characters):`
    );

    if (!p) return;

    try {
      await api.put(`/admin/users/${u.id}/password`, {
        password: p
      });

      notify('Password updated.');
    } catch (e2) {
      notify('', e2.response?.data?.error || 'Failed.');
    }
  };

  const deactivate = async (u) => {
    if (
      !window.confirm(
        `Deactivate ${u.name} (${u.identifier})? They won't be able to log in, but their attendance history is kept. You can reactivate anytime.`
      )
    ) {
      return;
    }

    try {
      await api.delete(`/admin/users/${u.id}`);
      notify('User deactivated.');
      load();
    } catch (e2) {
      notify('', 'Failed to deactivate user.');
    }
  };

  const restore = async (u) => {
    try {
      await api.post(`/admin/users/${u.id}/restore`);
      notify('User reactivated.');
      load();
    } catch (e2) {
      notify('', 'Failed to reactivate user.');
    }
  };

  return (
    <div className="space-y-6">

      {err && (
        <div className="bg-red-50 text-red-700 text-sm px-4 py-3 rounded-lg border border-red-100">
          {err}
        </div>
      )}

      {msg && !err && (
        <div className="bg-green-50 text-green-700 text-sm px-4 py-3 rounded-lg border border-green-100">
          {msg}
        </div>
      )}

      {/* Add User and Bulk Import */}
      <div className="grid md:grid-cols-2 gap-6">

        {/* Add User Form */}
        <form
          onSubmit={submitForm}
          className="card p-5 space-y-3"
        >

          <div className="flex justify-between items-center">
            <h2 className="font-semibold text-gray-800">
              {editingId ? 'Edit user' : 'Add a user'}
            </h2>

            {editingId && (
              <button
                type="button"
                onClick={cancelEdit}
                className="text-xs text-gray-500 underline"
              >
                Cancel edit
              </button>
            )}
          </div>

          <select
            value={form.role}
            onChange={setField('role')}
            className={inp}
            disabled={!!editingId}
          >
            <option value="student">Student</option>
            <option value="staff">Staff</option>
          </select>

          <input
            required
            disabled={!!editingId}
            placeholder={
              form.role === 'student'
                ? 'Student ID (e.g. 21CS001)'
                : 'Staff/Class login ID (e.g. STAFF002 or CSE-A-LOGIN)'
            }
            value={form.identifier}
            onChange={setField('identifier')}
            className={inp + (editingId ? ' bg-gray-100' : '')}
          />

          {form.role === 'student' && (
            <input
              required
              placeholder="Enter student roll number"
              value={form.roll_number}
              onChange={setField('roll_number')}
              className={inp}
            />
          )}

          <input
            required
            placeholder="Full name / login label"
            value={form.name}
            onChange={setField('name')}
            className={inp}
          />

          {/* Department Dropdown */}
          <select
            required
            value={form.department}
            onChange={(e) => {
              const department = e.target.value;

              const allowedYears =
                department === 'SKILL DEVELOPMENT CELL'
                  ? ['1', '2']
                  : YEARS;

              setForm({
                ...form,
                department,
                year: allowedYears.includes(form.year)
                  ? form.year
                  : allowedYears[0]
              });
            }}
            className={inp}
          >
            <option value="">Select department</option>

            {DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          {form.role === 'student' && (
            <>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={Number(form.is_elite) === 1}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      is_elite: e.target.checked ? 1 : 0
                    })
                  }
                />
                Elite student (Admin controlled)
              </label>

              <p className="text-xs text-gray-500 -mb-1">
                Year
              </p>

              <YearButtons
                value={form.year}
                years={
                  form.department === 'SKILL DEVELOPMENT CELL'
                    ? ['1', '2']
                    : YEARS
                }
                onChange={(y) =>
                  setForm({ ...form, year: y })
                }
              />

              <input
                placeholder="Class/Section (e.g. CSE-A)"
                value={form.class}
                onChange={setField('class')}
                className={inp}
              />

              <input
                type="email"
                placeholder="Email (optional — for low-attendance alerts)"
                value={form.email}
                onChange={setField('email')}
                className={inp}
              />
            </>
          )}

          {form.role === 'staff' && (
            <input
              placeholder="Class this login is for (optional — e.g. CSE-A). Leave blank for whole-department access."
              value={form.class}
              onChange={setField('class')}
              className={inp}
            />
          )}

          {!editingId && (
            <PasswordInput
              placeholder={`Password (blank = ${
                form.role === 'student'
                  ? 'Student@123'
                  : 'Staff@123'
              })`}
              value={form.password}
              onChange={setField('password')}
              className={inp}
            />
          )}

          <button
            type="submit"
            className="sincet-btn text-white text-sm font-medium px-5 py-2 rounded-lg"
          >
            {editingId ? 'Save changes' : 'Create user'}
          </button>

        </form>

        {/* Bulk Import */}
        <div className="card p-5 space-y-3">

          <h2 className="font-semibold text-gray-800">
            Bulk import (many users at once)
          </h2>

          <p className="text-xs text-gray-500">
            One per line: ID, Name, Class/Section, Password
            (class and password optional). All rows use the
            Department and Year picked below. You can also load
            a .csv file.
          </p>

          <div className="flex gap-2">

            <select
              value={bulkRole}
              onChange={(e) => setBulkRole(e.target.value)}
              className={inp}
            >
              <option value="student">Students</option>
              <option value="staff">Staff</option>
            </select>

            <select
              value={bulkDept}
              onChange={(e) => {
                setBulkDept(e.target.value);
                setBulkYear('1');
              }}
              className={inp}
            >
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

          </div>

          {bulkRole === 'student' && (
            <div>
              <p className="text-xs text-gray-500 mb-1">
                Year for all rows below
              </p>

              <YearButtons
                value={bulkYear}
                years={
                  bulkDept === 'SKILL DEVELOPMENT CELL'
                    ? ['1', '2']
                    : YEARS
                }
                onChange={setBulkYear}
              />
            </div>
          )}

          <input
            type="file"
            accept=".csv,.txt"
            onChange={onFile}
            className="text-xs"
          />

          <textarea
            rows={5}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={
              '21CS001,Arun Kumar,CSE-A\n21CS002,Divya S,CSE-A,MyPass@1'
            }
            className={inp + ' font-mono'}
          />

          <button
            type="button"
            onClick={bulkImport}
            className="sincet-btn text-white text-sm font-medium px-5 py-2 rounded-lg"
          >
            Import
          </button>

        </div>

      </div>

      {/* User List */}
      <div className="card p-5">

        <div className="flex flex-wrap gap-3 mb-4">

          <select
            value={filterRole}
            onChange={(e) => setFilterRole(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
          >
            <option value="ALL">All roles</option>
            <option value="student">Students</option>
            <option value="staff">Staff</option>
          </select>

          <select
            value={filterDept}
            onChange={(e) => setFilterDept(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
          >
            <option value="ALL">All departments</option>

            {DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={filterYear}
            onChange={(e) => setFilterYear(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
          >
            <option value="ALL">All years</option>

            {YEARS.map((y) => (
              <option key={y} value={y}>
                Year {y}
              </option>
            ))}
          </select>

          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
          >
            <option value="active">Active only</option>
            <option value="inactive">Deactivated only</option>
            <option value="all">All (active + deactivated)</option>
          </select>

          <input
            placeholder="Search ID or name"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm flex-1 min-w-[160px]"
          />

        </div>

        {/* Fixed user table */}
        <div className="overflow-x-auto w-full">
          <table className="attendance-table w-full min-w-[1100px] table-auto">

            <thead>
              <tr>
                <th>ID</th>
                <th>Roll Number</th>
                <th>Name</th>
                <th>Role</th>
                <th>Department</th>
                <th>Year</th>
                <th>Class</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>

            <tbody>

              {users.map((u) => (
                <tr
                  key={u.id}
                  className={!u.is_active ? 'opacity-60' : ''}
                >

                  <td className="px-3 py-3 whitespace-nowrap">
                    {u.identifier || '-'}
                  </td>

                  <td className="px-3 py-3 whitespace-nowrap">
                    {u.role === 'student'
                      ? (u.roll_number || '-')
                      : '-'}
                  </td>

                  <td className="px-3 py-3 min-w-[170px]">
                    {u.name || '-'}
                  </td>

                  <td className="px-3 py-3 whitespace-nowrap capitalize">
                    {u.role || '-'}
                  </td>

                  <td className="px-3 py-3 min-w-[190px]">
                    {u.department || '-'}
                  </td>

                  <td className="px-3 py-3 whitespace-nowrap">
                    {u.year || '-'}
                  </td>

                  <td className="px-3 py-3 whitespace-nowrap">
                    {u.class || '-'}
                  </td>

                  <td className="px-3 py-3 whitespace-nowrap">
                    <span
                      className={`px-2 py-1 rounded-full text-xs font-medium border ${
                        u.is_active
                          ? 'bg-green-100 text-green-700 border-green-200'
                          : 'bg-gray-100 text-gray-600 border-gray-200'
                      }`}
                    >
                      {u.is_active ? 'Active' : 'Deactivated'}
                    </span>
                  </td>

                  <td className="px-3 py-3 whitespace-nowrap">

                    <button
                      onClick={() => startEdit(u)}
                      className="text-xs text-indigo-600 mr-3"
                    >
                      Edit
                    </button>

                    <button
                      onClick={() => resetPw(u)}
                      className="text-xs text-blue-600 mr-3"
                    >
                      Reset password
                    </button>

                    {u.is_active ? (
                      <button
                        onClick={() => deactivate(u)}
                        className="text-xs text-red-600"
                      >
                        Deactivate
                      </button>
                    ) : (
                      <button
                        onClick={() => restore(u)}
                        className="text-xs text-green-600"
                      >
                        Reactivate
                      </button>
                    )}

                  </td>

                </tr>
              ))}

              {users.length === 0 && (
                <tr>
                  <td
                    colSpan={9}
                    className="text-center text-gray-400 py-6"
                  >
                    No users found.
                  </td>
                </tr>
              )}

            </tbody>

          </table>
        </div>

      </div>

    </div>
  );
}
