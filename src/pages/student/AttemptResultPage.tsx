import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, XCircle, ShieldCheck, MessageSquareWarning } from 'lucide-react';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest, ApiError } from '../../services/api';
import type { AttemptResultPayload } from '../../types';
import { Button, LoadingBlock, MetricStrip } from '../../components/ui/Primitives';

export function AttemptResultPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { showToast } = useToast();

  const [data, setData] = useState<AttemptResultPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [appealNote, setAppealNote] = useState('');
  const [submittingAppeal, setSubmittingAppeal] = useState(false);

  useEffect(() => {
    if (!attemptId) return;
    apiRequest<AttemptResultPayload>(`/api/v1/exams/attempts/${attemptId}`)
      .then((res) => setData(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load result.'))
      .finally(() => setLoading(false));
  }, [attemptId]);

  const submitAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attemptId || !appealNote.trim()) return;
    setSubmittingAppeal(true);
    try {
      await apiRequest(`/api/v1/exams/attempts/${attemptId}/appeal`, {
        method: 'POST',
        body: { note: appealNote.trim() },
      });
      showToast({
        type: 'success',
        title: 'Appeal submitted for human review',
        description: 'Your educator has been notified to review your integrity events.',
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              attempt: {
                ...prev.attempt,
                studentAppealNote: appealNote.trim(),
                studentAppealStatus: 'pending',
              },
            }
          : prev
      );
      setAppealNote('');
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Unable to submit appeal',
        description: err instanceof ApiError ? err.message : 'Please try again.',
      });
    } finally {
      setSubmittingAppeal(false);
    }
  };

  return (
    <DashboardLayout title="Examination Result">
      <div className="max-w-5xl mx-auto space-y-8">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => navigate(user?.role === 'student' ? '/student' : '/teacher/analytics')}
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back</span>
        </Button>

        {loading ? (
          <LoadingBlock rows={6} />
        ) : !data ? (
          <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-6 text-sm text-red-800">
            {error || 'Result not found.'}
          </div>
        ) : (
          <>
            <header className="space-y-1">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {data.attempt.subject} · Attempt #{data.attempt.attemptNumber} · Submitted{' '}
                {data.attempt.submittedAt
                  ? new Date(data.attempt.submittedAt).toLocaleString()
                  : 'Pending'}
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100">
                {data.attempt.title}
              </h1>
            </header>

            <MetricStrip
              items={[
                {
                  label: 'Final Score',
                  value: data.attempt.resultsReleased ? `${data.attempt.percentage}%` : 'Pending',
                  subtext: data.attempt.resultsReleased
                    ? `${data.attempt.earnedPoints}/${data.attempt.totalPoints} points`
                    : 'Instructor releases scores after review',
                  tone:
                    data.attempt.passed === true
                      ? 'success'
                      : data.attempt.passed === false
                      ? 'warning'
                      : 'default',
                },
                {
                  label: 'Outcome',
                  value: !data.attempt.resultsReleased
                    ? 'Under Review'
                    : data.attempt.passed
                    ? 'Passed'
                    : 'Needs Review',
                  subtext: `Pass threshold: ${data.attempt.passPercentage}%`,
                  tone: data.attempt.passed ? 'success' : 'default',
                },
                {
                  label: 'Time Taken',
                  value: `${Math.max(1, Math.round((data.attempt.durationSeconds ?? 0) / 60))} min`,
                  subtext:
                    data.attempt.extraTimeMinutes > 0
                      ? `Included +${data.attempt.extraTimeMinutes} min accommodation`
                      : 'Standard duration',
                },
                {
                  label: 'Integrity Trust Score',
                  value: `${data.attempt.trustScore}/100`,
                  subtext: data.attempt.alternativePathUsed
                    ? 'Alternative path used (0 penalty)'
                    : `${data.proctoringEvents.length} logged event(s)`,
                  tone: data.attempt.trustScore >= 85 ? 'success' : 'warning',
                },
              ]}
            />

            {/* Detailed Question Breakdown */}
            {data.attempt.resultsReleased ? (
              <section className="space-y-4">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  Question-by-Question Review
                </h2>
                <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
                  {data.questionReview.map((q) => (
                    <article key={q.id} className="p-6 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-500 dark:text-slate-400">
                          Question {q.position} · {q.topic} · {q.difficulty}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 font-semibold font-mono tabular-nums ${
                            q.isCorrect
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {q.isCorrect ? (
                            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                          ) : (
                            <XCircle className="w-4 h-4" aria-hidden="true" />
                          )}
                          {q.isCorrect ? 'Correct' : 'Incorrect'} · {q.pointsAwarded}/{q.points} pts
                        </span>
                      </div>
                      <h3 className="text-base font-medium text-slate-900 dark:text-slate-100">
                        {q.prompt}
                      </h3>
                      <ul className="space-y-1.5 text-sm">
                        {q.options.map((o) => {
                          const isSelected = o.id === q.selectedOptionId;
                          return (
                            <li
                              key={o.id}
                              className={`px-3.5 py-2 rounded-lg border ${
                                o.isCorrect
                                  ? 'border-emerald-500/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-slate-900 dark:text-slate-100'
                                  : isSelected
                                  ? 'border-red-400 bg-red-50/60 dark:bg-red-950/30 text-slate-900 dark:text-slate-100'
                                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              <span className="font-mono font-semibold mr-2">{o.label}.</span>
                              <span>{o.text}</span>
                              {o.isCorrect && (
                                <span className="ml-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                  (Correct answer)
                                </span>
                              )}
                              {isSelected && !o.isCorrect && (
                                <span className="ml-2 text-xs font-semibold text-red-700 dark:text-red-400">
                                  (Your selection)
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                      {q.explanation && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 pt-1 leading-relaxed">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            Explanation:{' '}
                          </span>
                          {q.explanation}
                        </p>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            ) : (
              <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Results Held Pending Instructor Release
                </h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                  Your submission was recorded securely on the server. Detailed scores and explanations will become visible once your instructor releases results for this assessment.
                </p>
              </div>
            )}

            {/* Integrity Events & Student Human-Review Appeal */}
            <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Transparent Proctoring Summary & Appeal Process
                </h2>
              </div>

              {data.proctoringEvents.length === 0 ? (
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  No integrity irregularities recorded during this session.
                </p>
              ) : (
                <ul className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {data.proctoringEvents.map((ev) => (
                    <li key={ev.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {ev.description}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {ev.category.replace('_', ' ')} · Status: {ev.review_status} ·{' '}
                          {new Date(ev.created_at).toLocaleTimeString()}
                          {ev.review_note ? ` · Faculty note: ${ev.review_note}` : ''}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums text-xs font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                        {ev.trust_delta === 0 ? '0 pts' : `${ev.trust_delta} pts`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              {user?.role === 'student' && (
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                  {data.attempt.studentAppealStatus !== 'none' ? (
                    <div className="text-sm space-y-1">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        Human-Review Appeal Status: {data.attempt.studentAppealStatus}
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">
                        Submitted note: {data.attempt.studentAppealNote}
                      </p>
                    </div>
                  ) : (
                    <form onSubmit={submitAppeal} className="space-y-3">
                      <label
                        htmlFor="appeal-note"
                        className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200"
                      >
                        <MessageSquareWarning className="w-4 h-4 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
                        <span>Request human review or report an accessibility/hardware interruption</span>
                      </label>
                      <textarea
                        id="appeal-note"
                        rows={2}
                        value={appealNote}
                        onChange={(e) => setAppealNote(e.target.value)}
                        placeholder="Describe any assistive software popup, connection drop, or environment context for your educator..."
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100"
                      />
                      <Button size="sm" variant="secondary" type="submit" loading={submittingAppeal}>
                        Submit Appeal for Faculty Review
                      </Button>
                    </form>
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
