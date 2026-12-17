import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, CheckCircle2, AlertTriangle, RefreshCw } from 'lucide-react';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { useToast } from '../../context/ToastContext';
import { apiRequest, ApiError } from '../../services/api';
import type { ProctoringReportData } from '../../types';
import {
  Button,
  EmptyState,
  inputClassName,
  LoadingBlock,
  MetricStrip,
} from '../../components/ui/Primitives';

export function ProctoringReportsPage() {
  const { showToast } = useToast();
  const [data, setData] = useState<ProctoringReportData | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
  const [loading, setLoading] = useState(true);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [savingReview, setSavingReview] = useState(false);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (categoryFilter !== 'all') qs.set('category', categoryFilter);
        if (severityFilter !== 'all') qs.set('severity', severityFilter);
        const res = await apiRequest<ProctoringReportData>(
          `/api/v1/proctoring/reports?${qs.toString()}`
        );
        setData(res);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [categoryFilter, severityFilter]
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void load(true);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, load]);

  const submitReview = async (
    eventId: string,
    reviewStatus: 'cleared' | 'accommodated' | 'confirmed'
  ) => {
    if (reviewNote.trim().length < 3) {
      showToast({
        type: 'error',
        title: 'Audit note required',
        description: 'Enter a concise explanation before finalizing your human review.',
      });
      return;
    }
    setSavingReview(true);
    try {
      const res = await apiRequest<{ trustScore: number }>(
        `/api/v1/proctoring/events/${eventId}/review`,
        {
          method: 'PATCH',
          body: { reviewStatus, reviewNote: reviewNote.trim() },
        }
      );
      showToast({
        type: 'success',
        title: `Event marked as ${reviewStatus}`,
        description: `Updated authoritative Integrity Trust Score: ${res.trustScore}/100.`,
      });
      setReviewingId(null);
      setReviewNote('');
      await load(false);
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Review failed',
        description: err instanceof ApiError ? err.message : 'Please try again.',
      });
    } finally {
      setSavingReview(false);
    }
  };

  return (
    <DashboardLayout
      title="Integrity Reports"
      headerAction={
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={autoRefresh ? 'primary' : 'secondary'}
            onClick={() => setAutoRefresh((v) => !v)}
          >
            <span>{autoRefresh ? 'Live Feed On (10s)' : 'Live Feed Paused'}</span>
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void load(false)}>
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        </div>
      }
    >
      <div className="space-y-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Examination Integrity & Human-Review Console
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Real-time eye-gaze, facial expression, head-pose, and tab-switch fusion alerts. Signals require human judgement and approved accommodations incur zero penalty.
          </p>
        </div>

        {loading ? (
          <LoadingBlock rows={5} />
        ) : !data ? null : (
          <>
            <MetricStrip
              items={[
                {
                  label: 'High-Risk Compound Alerts',
                  value: data.summary.highRiskAlerts ?? 0,
                  subtext: 'Correlated gaze/expression + tab events',
                  tone: (data.summary.highRiskAlerts ?? 0) > 0 ? 'warning' : 'default',
                },
                {
                  label: 'Potential Irregularities',
                  value: data.summary.potentialIrregularities,
                  subtext: `${data.summary.pendingReview} awaiting human review`,
                  tone: data.summary.pendingReview > 0 ? 'warning' : 'default',
                },
                {
                  label: 'Confirmed System Events',
                  value: data.summary.systemEvents,
                  subtext: 'Focus, fullscreen, clipboard',
                },
                {
                  label: 'Human-Reviewed Findings',
                  value: data.summary.humanReviewed,
                  subtext: `${data.pendingAppeals.length} student appeal(s) open`,
                  tone: 'success',
                },
              ]}
            />

            {/* Pending Student Appeals */}
            {data.pendingAppeals.length > 0 && (
              <section className="hc-surface rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-5 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                  <span>Open Student Appeals Requiring Human Review ({data.pendingAppeals.length})</span>
                </div>
                <ul className="space-y-2 text-sm">
                  {data.pendingAppeals.map((ap) => (
                    <li
                      key={ap.attempt_id}
                      className="rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900 p-4"
                    >
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {ap.student_name} · {ap.quiz_title} · Trust {ap.trust_score}/100
                      </p>
                      <p className="text-xs text-slate-700 dark:text-slate-300 mt-1">
                        Student statement: "{ap.student_appeal_note}"
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Category & Severity Filter Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                {[
                  { id: 'all', label: 'All Signals' },
                  { id: 'potential_irregularity', label: 'Potential Irregularities' },
                  { id: 'system_event', label: 'System Events' },
                  { id: 'hardware_connectivity', label: 'Hardware / Connectivity' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCategoryFilter(tab.id)}
                    className={`min-h-[38px] px-3.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                      categoryFilter === tab.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                {[
                  { id: 'all', label: 'All Severities' },
                  { id: 'high', label: 'High Risk Only' },
                  { id: 'medium', label: 'Medium' },
                ].map((sev) => (
                  <button
                    key={sev.id}
                    type="button"
                    onClick={() => setSeverityFilter(sev.id)}
                    className={`min-h-[38px] px-3.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                      severityFilter === sev.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {sev.label}
                  </button>
                ))}
              </div>
            </div>

            {data.events.length === 0 ? (
              <EmptyState
                title="No proctoring events match this filter"
                description="Live eye-movement, facial expression, head-pose, and tab-switch fusion alerts appear here as students take proctored assessments."
              />
            ) : (
              <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
                {data.events.map((ev) => {
                  const isOpen = reviewingId === ev.id;
                  const meta = ev.metadata || {};
                  const correlationFlags = Array.isArray(meta.correlationFlags)
                    ? (meta.correlationFlags as string[])
                    : [];
                  const evidence =
                    meta.evidenceSummary && typeof meta.evidenceSummary === 'object'
                      ? (meta.evidenceSummary as Record<string, unknown>)
                      : {};

                  return (
                    <article key={ev.id} className="p-5 sm:p-6 space-y-3">
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                        <div className="space-y-1.5">
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            <span
                              className={`font-semibold ${
                                ev.severity === 'high'
                                  ? 'text-red-700 dark:text-red-400'
                                  : ev.severity === 'medium'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {ev.severity === 'high' && 'HIGH RISK · '}
                              {ev.eventType.replace(/_/g, ' ')}
                            </span>{' '}
                            · {ev.category.replace(/_/g, ' ')} · Status:{' '}
                            <span
                              className={
                                ev.reviewStatus === 'unreviewed'
                                  ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                  : 'text-emerald-700 dark:text-emerald-400 font-semibold'
                              }
                            >
                              {ev.reviewStatus}
                            </span>{' '}
                            · {new Date(ev.createdAt).toLocaleString()}
                          </p>
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {ev.studentName} ({ev.studentEmail}) — {ev.quizTitle}
                          </h3>
                          <p className="text-sm text-slate-700 dark:text-slate-300">
                            {ev.description}
                          </p>
                          {(correlationFlags.length > 0 || Object.keys(evidence).length > 0) && (
                            <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {correlationFlags.length > 0 &&
                                `Signals: ${correlationFlags.join(' + ')}`}
                              {correlationFlags.length > 0 && Object.keys(evidence).length > 0 && ' · '}
                              {Object.entries(evidence)
                                .slice(0, 4)
                                .map(([k, v]) => `${k}: ${String(v)}`)
                                .join(' · ')}
                            </p>
                          )}
                          {ev.reviewNote && (
                            <p className="text-xs text-emerald-800 dark:text-emerald-300 inline-flex items-center gap-1.5 pt-1">
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>
                                Reviewed by {ev.reviewedByName || 'Faculty'}: "{ev.reviewNote}"
                              </span>
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right font-mono tabular-nums text-xs">
                            <p className="font-semibold text-slate-900 dark:text-slate-100">
                              Trust {ev.attemptTrustScore}/100
                            </p>
                            <p className="text-slate-500">
                              Delta: {ev.trustDelta === 0 ? '0' : ev.trustDelta}
                            </p>
                          </div>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setReviewingId(isOpen ? null : ev.id);
                              setReviewNote(ev.reviewNote || '');
                            }}
                          >
                            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{ev.reviewStatus === 'unreviewed' ? 'Review' : 'Update'}</span>
                          </Button>
                        </div>
                      </div>

                      {isOpen && (
                        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                          <input
                            type="text"
                            aria-label="Human review explanation note"
                            value={reviewNote}
                            onChange={(e) => setReviewNote(e.target.value)}
                            placeholder="Document review rationale (e.g., assistive tool verified, hardware drop, or confirmed irregularity)..."
                            className={inputClassName}
                          />
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              size="sm"
                              loading={savingReview}
                              onClick={() => void submitReview(ev.id, 'cleared')}
                            >
                              Clear Event (Restore Points)
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={savingReview}
                              onClick={() => void submitReview(ev.id, 'accommodated')}
                            >
                              Mark Accommodated (0 Penalty)
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              loading={savingReview}
                              onClick={() => void submitReview(ev.id, 'confirmed')}
                            >
                              Confirm Irregularity
                            </Button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
