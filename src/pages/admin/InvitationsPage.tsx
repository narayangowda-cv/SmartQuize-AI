import React, { useEffect, useState } from 'react';
import { KeyRound, Copy, Ban } from 'lucide-react';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { useToast } from '../../context/ToastContext';
import { apiRequest, ApiError } from '../../services/api';
import {
  Button,
  FormField,
  inputClassName,
  LoadingBlock,
} from '../../components/ui/Primitives';

interface InvitationRow {
  id: string;
  code: string;
  email: string | null;
  department: string;
  createdByName: string | null;
  usedByName: string | null;
  expiresAt: string;
  usedAt: string | null;
  revoked: boolean;
  createdAt: string;
}

export function InvitationsPage() {
  const { showToast } = useToast();
  const [invitations, setInvitations] = useState<InvitationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [department, setDepartment] = useState('Computer Science');
  const [expiresInDays, setExpiresInDays] = useState(14);
  const [creating, setCreating] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ invitations: InvitationRow[] }>('/api/v1/admin/invitations');
      setInvitations(res.invitations);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await apiRequest<{ invitation: { code: string } }>('/api/v1/admin/invitations', {
        method: 'POST',
        body: {
          email: email.trim() || null,
          department: department.trim(),
          expiresInDays,
        },
      });
      showToast({
        type: 'success',
        title: `Invitation ${res.invitation.code} generated`,
        description: 'Share this single-use code securely with the incoming faculty member.',
      });
      setEmail('');
      await load();
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Creation failed',
        description: err instanceof ApiError ? err.message : 'Unable to generate invitation.',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string) => {
    await apiRequest(`/api/v1/admin/invitations/${id}/revoke`, { method: 'PATCH' });
    showToast({ type: 'info', title: 'Invitation revoked' });
    await load();
  };

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      showToast({ type: 'success', title: `Copied ${code}` });
    } catch {
      showToast({ type: 'info', title: `Invitation code: ${code}` });
    }
  };

  return (
    <DashboardLayout title="Faculty Invitations">
      <div className="max-w-5xl space-y-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Institutional Teacher Invitation Codes
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Educator registration requires a valid, single-use, time-limited invitation code to prevent unauthorized privilege escalation.
          </p>
        </div>

        <form
          onSubmit={handleCreate}
          className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 grid grid-cols-1 sm:grid-cols-4 gap-4 items-end"
        >
          <FormField id="inv-email" label="Restrict to email (optional)">
            <input
              id="inv-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="faculty@northbridge.edu"
              className={inputClassName}
            />
          </FormField>
          <FormField id="inv-dept" label="Department" required>
            <input
              id="inv-dept"
              type="text"
              required
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className={inputClassName}
            />
          </FormField>
          <FormField id="inv-days" label="Valid for (days)">
            <input
              id="inv-days"
              type="number"
              min={1}
              max={90}
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(Number(e.target.value))}
              className={`${inputClassName} font-mono`}
            />
          </FormField>
          <Button type="submit" loading={creating}>
            <KeyRound className="w-4 h-4" aria-hidden="true" />
            <span>Issue Code</span>
          </Button>
        </form>

        {loading ? (
          <LoadingBlock rows={4} />
        ) : (
          <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 font-medium">Code</th>
                  <th className="py-3 px-4 font-medium">Department & Restriction</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Expires</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {invitations.map((inv) => {
                  const expired = new Date(inv.expiresAt).getTime() < Date.now();
                  const statusLabel = inv.usedAt
                    ? `Used by ${inv.usedByName || 'Faculty'}`
                    : inv.revoked
                    ? 'Revoked'
                    : expired
                    ? 'Expired'
                    : 'Active';
                  const active = !inv.usedAt && !inv.revoked && !expired;

                  return (
                    <tr key={inv.id}>
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {inv.code}
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-slate-800 dark:text-slate-200">{inv.department}</p>
                        <p className="text-xs text-slate-500">
                          {inv.email ? `Restricted to ${inv.email}` : 'Any institutional email'}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold">
                        <span
                          className={
                            active
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }
                        >
                          {statusLabel}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-500">
                        {new Date(inv.expiresAt).toLocaleDateString()}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void copyCode(inv.code)}
                          >
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Copy</span>
                          </Button>
                          {active && (
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => void handleRevoke(inv.id)}
                            >
                              <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Revoke</span>
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
