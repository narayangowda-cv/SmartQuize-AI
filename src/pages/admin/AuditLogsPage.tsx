import React, { useCallback, useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { apiRequest } from '../../services/api';
import { inputClassName, LoadingBlock } from '../../components/ui/Primitives';

interface AuditRow {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  details: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
  actorName: string | null;
  actorEmail: string | null;
  actorRole: string | null;
}

export function AuditLogsPage() {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
      const res = await apiRequest<{ logs: AuditRow[] }>(`/api/v1/admin/audit-logs${qs}`);
      setLogs(res.logs);
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <DashboardLayout title="Audit Logs">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
              Security & Platform Audit Trail
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Timestamped ledger of authentication events, quiz publishing, examination submissions, CSV exports, and role modifications.
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              aria-label="Filter audit logs"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter action, resource, email..."
              className={`${inputClassName} pl-10`}
            />
          </div>
        </div>

        {loading ? (
          <LoadingBlock rows={6} />
        ) : (
          <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 font-medium">Timestamp (UTC)</th>
                  <th className="py-3 px-4 font-medium">Action</th>
                  <th className="py-3 px-4 font-medium">Actor</th>
                  <th className="py-3 px-4 font-medium">Resource</th>
                  <th className="py-3 px-4 font-medium">Metadata</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                      {new Date(l.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {l.action}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <p className="font-medium text-slate-900 dark:text-slate-100">
                        {l.actorName || 'System'}
                      </p>
                      <p className="text-slate-500">
                        {l.actorEmail || 'internal'} {l.actorRole ? `· ${l.actorRole}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400">
                      {l.resourceType}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-500 max-w-xs truncate">
                      {JSON.stringify(l.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
