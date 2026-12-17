import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, KeyRound, ScrollText, ShieldCheck } from 'lucide-react';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { apiRequest } from '../../services/api';
import { Button, LoadingBlock, MetricStrip } from '../../components/ui/Primitives';

interface AdminOverviewData {
  institution: { id: string; name: string; domain: string; created_at: string };
  counts: {
    totalStudents: number;
    totalTeachers: number;
    totalAdmins: number;
    activeUsers: number;
    totalQuizzes: number;
    publishedQuizzes: number;
    totalAttempts: number;
    submittedAttempts: number;
    activeInvitations: number;
    accommodatedStudents: number;
  };
  recentLogs: Array<{
    id: string;
    action: string;
    resource_type: string;
    actor_name: string | null;
    actor_email: string | null;
    created_at: string;
  }>;
  systemConfig: {
    aiConfigured: boolean;
    aiModel: string;
    databaseEngine: string;
    nodeVersion: string;
  };
}

export function AdminDashboard() {
  const navigate = useNavigate();
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<AdminOverviewData>('/api/v1/admin/overview')
      .then(setData)
      .finally(() => setLoading(false));
  }, []);

  return (
    <DashboardLayout
      title="Institution Overview"
      headerAction={
        <Button size="sm" onClick={() => navigate('/admin/invitations')}>
          <KeyRound className="w-4 h-4" aria-hidden="true" />
          <span>Invite Faculty</span>
        </Button>
      }
    >
      <div className="space-y-8">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100">
            {data?.institution?.name ?? 'Institution Administration'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Domain {data?.institution?.domain} · Role-based institutional governance, accessibility tracking, and security audit trail
          </p>
        </div>

        {loading ? (
          <LoadingBlock rows={5} />
        ) : !data ? null : (
          <>
            <MetricStrip
              items={[
                {
                  label: 'Registered Students',
                  value: data.counts.totalStudents,
                  subtext: `${data.counts.accommodatedStudents} with active accommodations`,
                },
                {
                  label: 'Faculty & Educators',
                  value: data.counts.totalTeachers,
                  subtext: `${data.counts.activeInvitations} active invitation code(s)`,
                },
                {
                  label: 'Total Assessments',
                  value: data.counts.totalQuizzes,
                  subtext: `${data.counts.publishedQuizzes} currently published`,
                },
                {
                  label: 'Examination Attempts',
                  value: data.counts.totalAttempts,
                  subtext: `${data.counts.submittedAttempts} graded submissions`,
                },
              ]}
            />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* System Configuration Summary */}
              <section className="lg:col-span-5 hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    System & Security Posture
                  </h2>
                </div>
                <dl className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  <div className="py-2.5 flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Gemini Server Integration</dt>
                    <dd className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {data.systemConfig.aiConfigured
                        ? `Active (${data.systemConfig.aiModel})`
                        : 'Fallback mode (key unset)'}
                    </dd>
                  </div>
                  <div className="py-2.5 flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Database Layer</dt>
                    <dd className="font-mono text-xs text-slate-900 dark:text-slate-100">
                      {data.systemConfig.databaseEngine}
                    </dd>
                  </div>
                  <div className="py-2.5 flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Active Accounts</dt>
                    <dd className="font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
                      {data.counts.activeUsers} users
                    </dd>
                  </div>
                  <div className="py-2.5 flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Runtime</dt>
                    <dd className="font-mono text-xs text-slate-900 dark:text-slate-100">
                      Node {data.systemConfig.nodeVersion}
                    </dd>
                  </div>
                </dl>

                <div className="grid grid-cols-2 gap-2 pt-2">
                  <Button variant="secondary" size="sm" onClick={() => navigate('/admin/users')}>
                    <Users className="w-4 h-4" aria-hidden="true" />
                    <span>Manage Users</span>
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => navigate('/admin/audit-logs')}>
                    <ScrollText className="w-4 h-4" aria-hidden="true" />
                    <span>All Audit Logs</span>
                  </Button>
                </div>
              </section>

              {/* Recent Platform Activity */}
              <section className="lg:col-span-7 hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Recent Platform Activity
                  </h2>
                  <Button size="sm" variant="ghost" onClick={() => navigate('/admin/audit-logs')}>
                    Inspect all
                  </Button>
                </div>

                <ul className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {data.recentLogs.slice(0, 8).map((log) => (
                    <li key={log.id} className="py-2.5 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {log.action}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {log.actor_name || 'System'} · {log.resource_type}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                        {new Date(log.created_at).toLocaleString()}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
