import React, { useEffect, useState } from 'react';
import { Bell, CheckCheck, KeyRound, UserCheck } from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiRequest, ApiError } from '../services/api';
import type { NotificationItem } from '../types';
import { Button, FormField, inputClassName } from '../components/ui/Primitives';

export function SettingsPage() {
  const { user, refreshProfile } = useAuth();
  const { showToast } = useToast();

  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [department, setDepartment] = useState(user?.department ?? '');
  const [studentIdNumber, setStudentIdNumber] = useState(user?.studentIdNumber ?? '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const loadNotifications = async () => {
    const res = await apiRequest<{ notifications: NotificationItem[] }>('/api/v1/notifications');
    setNotifications(res.notifications);
  };

  useEffect(() => {
    void loadNotifications();
  }, []);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiRequest('/api/v1/auth/profile', {
        method: 'PUT',
        body: {
          fullName: fullName.trim(),
          department: department.trim(),
          ...(user?.role === 'student'
            ? { studentIdNumber: studentIdNumber.trim() || null }
            : {}),
        },
      });
      await refreshProfile();
      showToast({ type: 'success', title: 'Profile updated & synced' });
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Update failed',
        description: err instanceof ApiError ? err.message : 'Unable to save profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPassword(true);
    try {
      await apiRequest('/api/v1/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      showToast({ type: 'success', title: 'Password changed securely' });
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Password change failed',
        description: err instanceof ApiError ? err.message : 'Check your current password.',
      });
    } finally {
      setSavingPassword(false);
    }
  };

  const markAllRead = async () => {
    await apiRequest('/api/v1/notifications/read-all', { method: 'POST' });
    await loadNotifications();
    await refreshProfile();
    showToast({ type: 'info', title: 'All notifications marked as read' });
  };

  return (
    <DashboardLayout title="Account & Notifications">
      <div className="max-w-4xl space-y-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Account Settings & Notification Center
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {user?.email} · {user?.role} · {user?.institutionName}
          </p>
        </div>

        {/* Notifications */}
        <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="w-5 h-5 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Notifications ({notifications.filter((n) => !n.isRead).length} unread)
              </h2>
            </div>
            {notifications.some((n) => !n.isRead) && (
              <Button size="sm" variant="secondary" onClick={() => void markAllRead()}>
                <CheckCheck className="w-4 h-4" aria-hidden="true" />
                <span>Mark All Read</span>
              </Button>
            )}
          </div>

          {notifications.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">No notifications yet.</p>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {notifications.map((n) => (
                <li key={n.id} className="py-3 flex items-start justify-between gap-4">
                  <div>
                    <p
                      className={`text-sm ${
                        n.isRead
                          ? 'font-normal text-slate-700 dark:text-slate-300'
                          : 'font-semibold text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {n.title}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{n.body}</p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0">
                    {new Date(n.createdAt).toLocaleDateString()}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Profile Form */}
          <form
            onSubmit={saveProfile}
            className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Profile Details
              </h2>
            </div>
            <FormField id="set-email" label="College / institutional email">
              <input
                id="set-email"
                type="email"
                readOnly
                disabled
                value={user?.email ?? ''}
                className={`${inputClassName} opacity-75 cursor-not-allowed`}
              />
            </FormField>
            <FormField id="set-name" label="Full name" required>
              <input
                id="set-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className={inputClassName}
              />
            </FormField>
            <FormField id="set-dept" label="Department" required>
              <input
                id="set-dept"
                type="text"
                required
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className={inputClassName}
              />
            </FormField>
            {user?.role === 'student' && (
              <FormField id="set-sid" label="Student ID">
                <input
                  id="set-sid"
                  type="text"
                  value={studentIdNumber}
                  onChange={(e) => setStudentIdNumber(e.target.value)}
                  placeholder="NB-2026-2041"
                  className={inputClassName}
                />
              </FormField>
            )}
            <Button type="submit" loading={savingProfile}>
              Save Profile
            </Button>
          </form>

          {/* Password Update Form */}
          <form
            onSubmit={changePassword}
            className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Change Password
              </h2>
            </div>
            <FormField id="pw-current" label="Current password" required>
              <input
                id="pw-current"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className={inputClassName}
              />
            </FormField>
            <FormField
              id="pw-new"
              label="New password"
              hint="Minimum 8 characters with letters and numbers."
              required
            >
              <input
                id="pw-new"
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className={inputClassName}
              />
            </FormField>
            <Button type="submit" variant="secondary" loading={savingPassword}>
              Update Password
            </Button>
          </form>
        </div>
      </div>
    </DashboardLayout>
  );
}
