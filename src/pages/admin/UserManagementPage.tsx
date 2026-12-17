import React, { useCallback, useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest, ApiError } from '../../services/api';
import type { UserRole } from '../../types';
import {
  Button,
  ConfirmDialog,
  inputClassName,
  LoadingBlock,
} from '../../components/ui/Primitives';

interface AdminUserRow {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  department: string;
  studentIdNumber: string | null;
  extraTimePercent: number;
  createdAt: string;
}

export function UserManagementPage() {
  const { user: currentAdmin } = useAuth();
  const { showToast } = useToast();

  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [toggleTarget, setToggleTarget] = useState<AdminUserRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (roleFilter !== 'all') qs.set('role', roleFilter);
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiRequest<{ users: AdminUserRow[] }>(
        `/api/v1/admin/users?${qs.toString()}`
      );
      setUsers(res.users);
    } finally {
      setLoading(false);
    }
  }, [roleFilter, search]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const updateUser = async (
    userId: string,
    patch: { isActive?: boolean; role?: UserRole; extraTimePercent?: number }
  ) => {
    setBusyId(userId);
    try {
      await apiRequest(`/api/v1/admin/users/${userId}`, {
        method: 'PATCH',
        body: patch,
      });
      showToast({ type: 'success', title: 'User account updated' });
      await loadUsers();
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Update rejected',
        description: err instanceof ApiError ? err.message : 'Unable to update account.',
      });
    } finally {
      setBusyId(null);
      setToggleTarget(null);
    }
  };

  return (
    <DashboardLayout title="User Directory">
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Institutional User & Role Management
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Manage account activation, role assignments, and verified extended-time accommodations. All changes are recorded in the immutable audit log.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start">
            {(['all', 'student', 'teacher', 'admin'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRoleFilter(r)}
                className={`min-h-[38px] px-3.5 rounded-md text-xs font-semibold capitalize cursor-pointer ${
                  roleFilter === r
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search users"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, email, or department..."
              className={`${inputClassName} pl-10`}
            />
          </div>
        </div>

        {loading ? (
          <LoadingBlock rows={5} />
        ) : (
          <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 font-medium">User</th>
                  <th className="py-3 px-4 font-medium">Department</th>
                  <th className="py-3 px-4 font-medium">Role</th>
                  <th className="py-3 px-4 font-medium">Extra Time</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {users.map((u) => {
                  const isSelf = u.id === currentAdmin?.id;
                  return (
                    <tr key={u.id}>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {u.fullName} {isSelf ? '(You)' : ''}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">{u.email}</p>
                      </td>
                      <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                        {u.department}
                      </td>
                      <td className="py-3 px-4">
                        <select
                          aria-label={`Role for ${u.fullName}`}
                          disabled={isSelf || busyId === u.id}
                          value={u.role}
                          onChange={(e) =>
                            void updateUser(u.id, { role: e.target.value as UserRole })
                          }
                          className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium disabled:opacity-50"
                        >
                          <option value="student">Student</option>
                          <option value="teacher">Teacher</option>
                          <option value="admin">Admin</option>
                        </select>
                      </td>
                      <td className="py-3 px-4">
                        {u.role === 'student' ? (
                          <select
                            aria-label={`Extra time accommodation for ${u.fullName}`}
                            disabled={busyId === u.id}
                            value={u.extraTimePercent}
                            onChange={(e) =>
                              void updateUser(u.id, { extraTimePercent: Number(e.target.value) })
                            }
                            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-mono"
                          >
                            <option value={0}>0%</option>
                            <option value={25}>+25%</option>
                            <option value={50}>+50%</option>
                            <option value={100}>+100%</option>
                          </select>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold">
                        <span
                          className={
                            u.isActive
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }
                        >
                          {u.isActive ? 'Active' : 'Deactivated'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Button
                          size="sm"
                          variant={u.isActive ? 'secondary' : 'primary'}
                          disabled={isSelf || busyId === u.id}
                          onClick={() => setToggleTarget(u)}
                        >
                          {u.isActive ? 'Deactivate' : 'Activate'}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        title={toggleTarget?.isActive ? 'Deactivate user account?' : 'Reactivate user account?'}
        description={
          toggleTarget?.isActive
            ? `${toggleTarget.fullName} (${toggleTarget.email}) will immediately lose API access until reactivated.`
            : `Restore active institutional access for ${toggleTarget?.fullName}?`
        }
        confirmLabel={toggleTarget?.isActive ? 'Deactivate Account' : 'Reactivate Account'}
        variant={toggleTarget?.isActive ? 'danger' : 'primary'}
        loading={Boolean(busyId)}
        onConfirm={() => {
          if (toggleTarget) {
            void updateUser(toggleTarget.id, { isActive: !toggleTarget.isActive });
          }
        }}
        onCancel={() => setToggleTarget(null)}
      />
    </DashboardLayout>
  );
}
