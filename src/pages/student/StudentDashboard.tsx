import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Clock,
  CheckCircle2,
  CalendarClock,
  ArrowRight,
  RotateCcw,
  Accessibility,
  ShieldCheck,
  Keyboard,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { useAuth } from '../../context/AuthContext';
import { useAccessibility } from '../../context/AccessibilityContext';
import { apiRequest } from '../../services/api';
import type { QuizSummary, StudentAnalyticsData, NotificationItem } from '../../types';
import { Button, EmptyState, LoadingBlock, MetricStrip } from '../../components/ui/Primitives';

type ExamTab = 'available' | 'upcoming' | 'completed';

export function StudentDashboard() {
  const { user } = useAuth();
  const { prefs } = useAccessibility();
  const navigate = useNavigate();

  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [analytics, setAnalytics] = useState<StudentAnalyticsData | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<ExamTab>('available');

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      apiRequest<{ quizzes: QuizSummary[] }>('/api/v1/quizzes'),
      apiRequest<StudentAnalyticsData>('/api/v1/analytics/student'),
      apiRequest<{ notifications: NotificationItem[] }>('/api/v1/notifications'),
    ])
      .then(([qRes, aRes, nRes]) => {
        if (!active) return;
        setQuizzes(qRes.quizzes);
        setAnalytics(aRes);
        setNotifications(nRes.notifications.slice(0, 4));
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const availableQuizzes = useMemo(
    () => quizzes.filter((q) => q.availability === 'available'),
    [quizzes]
  );
  const upcomingQuizzes = useMemo(
    () => quizzes.filter((q) => q.availability === 'upcoming'),
    [quizzes]
  );

  const launchActiveQuiz = useCallback(() => {
    const inProgress = availableQuizzes.find((q) => Boolean(q.studentMeta?.inProgressAttemptId));
    if (inProgress?.studentMeta?.inProgressAttemptId) {
      navigate(`/exam/run/${inProgress.studentMeta.inProgressAttemptId}`);
      return;
    }
    const nextOpen = availableQuizzes.find(
      (q) => q.maxAttempts - (q.studentMeta?.attemptsUsed ?? 0) > 0
    );
    if (nextOpen) {
      navigate(`/exam/lobby/${nextOpen.id}`);
    }
  }, [availableQuizzes, navigate]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          (target.tagName === 'INPUT' &&
            !['radio', 'checkbox', 'button', 'submit', 'reset'].includes(
              (target as HTMLInputElement).type.toLowerCase()
            )))
      ) {
        return;
      }
      if (e.key.toLowerCase() === 's' && availableQuizzes.length > 0) {
        e.preventDefault();
        launchActiveQuiz();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [availableQuizzes.length, launchActiveQuiz]);

  const primaryImp = analytics?.summary.primaryImprovement;
  const improvementDisplay =
    primaryImp && primaryImp.overallImprovementPercent !== null
      ? `${primaryImp.overallImprovementPercent >= 0 ? '+' : ''}${primaryImp.overallImprovementPercent}%`
      : primaryImp && primaryImp.overallDeltaPoints !== null
      ? `${primaryImp.overallDeltaPoints >= 0 ? '+' : ''}${primaryImp.overallDeltaPoints} pts`
      : 'Baseline';

  return (
    <DashboardLayout
      title="Student Overview"
      headerAction={
        <Button
          size="sm"
          variant="secondary"
          onClick={() => navigate('/student/accessibility')}
        >
          <Accessibility className="w-4 h-4" aria-hidden="true" />
          <span>Accommodations</span>
        </Button>
      }
    >
      <div className="space-y-8">
        {/* Welcome Header */}
        <section className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Welcome back, {user?.fullName}
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              {user?.institutionName} · {user?.department}
              {user?.studentIdNumber ? ` · ID ${user.studentIdNumber}` : ''}
              {prefs.extraTimePercent > 0
                ? ` · +${prefs.extraTimePercent}% Extended Time Active`
                : ''}
            </p>
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-400">
            Active accommodations: {prefs.dyslexiaFont ? 'Dyslexia font · ' : ''}
            {prefs.highContrast ? 'High contrast · ' : ''}
            {prefs.ttsEnabled ? 'Text-to-Speech ready' : 'Standard display'}
          </div>
        </section>

        <div
          role="region"
          aria-label="Exam keyboard shortcuts"
          className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-900 text-white dark:bg-slate-900 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <span className="inline-flex items-center gap-2 font-mono font-semibold">
            <Keyboard className="w-4 h-4 text-indigo-300 shrink-0" aria-hidden="true" />
            <span>[S] Start Quiz · [V] Voice ON · [X] Voice OFF · [R] Repeat</span>
          </span>
          {availableQuizzes.length > 0 && (
            <button
              type="button"
              onClick={launchActiveQuiz}
              className="font-semibold text-indigo-200 hover:text-white underline cursor-pointer"
            >
              Press S to enter active quiz
            </button>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-4 text-sm text-red-800 dark:text-red-200"
          >
            {error}
          </div>
        )}

        {loading ? (
          <LoadingBlock rows={5} />
        ) : (
          <>
            {/* 4-Column KPI Strip */}
            <MetricStrip
              items={[
                {
                  label: 'Average Score',
                  value: `${analytics?.summary.averageScore ?? 0}%`,
                  subtext: `High ${analytics?.summary.highestScore ?? 0}% · Low ${analytics?.summary.lowestScore ?? 0}%`,
                },
                {
                  label: 'Comparable Improvement',
                  value: improvementDisplay,
                  subtext: primaryImp?.groupingLabel ?? 'Complete 2 attempts to measure growth',
                  tone:
                    primaryImp?.overallDeltaPoints && primaryImp.overallDeltaPoints > 0
                      ? 'success'
                      : 'default',
                },
                {
                  label: 'Completed Examinations',
                  value: analytics?.summary.totalCompleted ?? 0,
                  subtext: `${availableQuizzes.length} open now · ${upcomingQuizzes.length} upcoming`,
                },
                {
                  label: 'Average Integrity Score',
                  value: `${analytics?.summary.avgTrustScore ?? 100}/100`,
                  subtext: 'Privacy-conscious · Human-reviewed',
                  tone: (analytics?.summary.avgTrustScore ?? 100) >= 85 ? 'success' : 'warning',
                },
              ]}
            />

            {/* Examinations Section */}
            <section aria-labelledby="exams-heading" className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 id="exams-heading" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  Examinations
                </h2>
                <div
                  role="tablist"
                  aria-label="Filter examinations"
                  className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start"
                >
                  {(
                    [
                      { id: 'available', label: `Available (${availableQuizzes.length})` },
                      { id: 'upcoming', label: `Upcoming (${upcomingQuizzes.length})` },
                      {
                        id: 'completed',
                        label: `Completed (${analytics?.timeline.length ?? 0})`,
                      },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={tab === item.id}
                      onClick={() => setTab(item.id)}
                      className={`min-h-[38px] px-3.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        tab === item.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {tab === 'available' &&
                (availableQuizzes.length === 0 ? (
                  <EmptyState
                    title="No examinations are currently open"
                    description="Check the Upcoming tab for scheduled examinations or revisit after your educator publishes a new assessment."
                  />
                ) : (
                  <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
                    {availableQuizzes.map((quiz) => {
                      const meta = quiz.studentMeta;
                      const inProgressId = meta?.inProgressAttemptId;
                      const remainingAttempts = Math.max(
                        0,
                        quiz.maxAttempts - (meta?.attemptsUsed ?? 0)
                      );
                      const extraMin = Math.ceil(
                        (quiz.durationMinutes * prefs.extraTimePercent) / 100
                      );

                      return (
                        <div
                          key={quiz.id}
                          className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                        >
                          <div className="space-y-1.5 min-w-0">
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {quiz.subject} · {quiz.teacherName} · {quiz.questionCount} questions ·{' '}
                              {quiz.totalPoints} pts
                            </p>
                            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                              {quiz.title}
                            </h3>
                            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
                              {quiz.description}
                            </p>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-slate-600 dark:text-slate-400">
                              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                                <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                                {quiz.durationMinutes} min
                                {extraMin > 0 ? ` (+${extraMin} min accommodation)` : ''}
                              </span>
                              <span>
                                Attempts used: {meta?.attemptsUsed ?? 0}/{quiz.maxAttempts}
                              </span>
                              {quiz.proctoringEnabled && (
                                <span className="inline-flex items-center gap-1">
                                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                                  Consent proctoring{quiz.allowAlternativePath ? ' (alt path available)' : ''}
                                </span>
                              )}
                              {meta?.bestPercentage !== null && meta?.bestPercentage !== undefined && (
                                <span className="font-semibold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
                                  Best score: {meta.bestPercentage}%
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {meta?.latestAttemptId && (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => navigate(`/student/results/${meta.latestAttemptId}`)}
                              >
                                Last Result
                              </Button>
                            )}
                            {inProgressId ? (
                              <Button
                                size="md"
                                onClick={() => navigate(`/exam/run/${inProgressId}`)}
                              >
                                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                                <span>Resume Exam</span>
                              </Button>
                            ) : remainingAttempts > 0 ? (
                              <Button
                                size="md"
                                onClick={() => navigate(`/exam/lobby/${quiz.id}`)}
                              >
                                <span>{meta?.attemptsUsed ? 'Retake Exam' : 'Start Exam'}</span>
                                <ArrowRight className="w-4 h-4" aria-hidden="true" />
                              </Button>
                            ) : (
                              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 px-3">
                                Max attempts completed
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}

              {tab === 'upcoming' &&
                (upcomingQuizzes.length === 0 ? (
                  <EmptyState
                    title="No upcoming scheduled examinations"
                    description="All published examinations are currently open in the Available tab."
                  />
                ) : (
                  <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
                    {upcomingQuizzes.map((quiz) => (
                      <div key={quiz.id} className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="space-y-1">
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {quiz.subject} · {quiz.teacherName} · {quiz.durationMinutes} min
                          </p>
                          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                            {quiz.title}
                          </h3>
                          <p className="text-sm text-slate-600 dark:text-slate-400">
                            {quiz.description}
                          </p>
                        </div>
                        <div className="inline-flex items-center gap-2 text-xs font-mono tabular-nums text-amber-800 dark:text-amber-300 shrink-0">
                          <CalendarClock className="w-4 h-4" aria-hidden="true" />
                          <span>
                            Opens{' '}
                            {quiz.scheduledStartAt
                              ? new Date(quiz.scheduledStartAt).toLocaleString()
                              : 'Soon'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ))}

              {tab === 'completed' &&
                (!analytics || analytics.timeline.length === 0 ? (
                  <EmptyState
                    title="No completed examinations yet"
                    description="Your graded submissions, explanations, and chronological improvement metrics will appear here once you submit an exam."
                  />
                ) : (
                  <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                          <th className="py-3 px-4 font-medium">Examination</th>
                          <th className="py-3 px-4 font-medium">Subject</th>
                          <th className="py-3 px-4 font-medium text-right">Attempt</th>
                          <th className="py-3 px-4 font-medium text-right">Score</th>
                          <th className="py-3 px-4 font-medium text-right">Trust Score</th>
                          <th className="py-3 px-4 font-medium text-right">Submitted</th>
                          <th className="py-3 px-4 font-medium text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {analytics.timeline
                          .slice()
                          .reverse()
                          .map((row) => (
                            <tr
                              key={row.attemptId}
                              className="hover:bg-slate-50 dark:hover:bg-slate-800/50"
                            >
                              <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                                {row.quizTitle}
                              </td>
                              <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                                {row.subject}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums">
                                #{row.attemptNumber}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                                <span
                                  className={
                                    row.passed
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-amber-700 dark:text-amber-400'
                                  }
                                >
                                  {row.percentage}% ({row.earnedPoints}/{row.totalPoints})
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums">
                                {row.trustScore}/100
                              </td>
                              <td className="py-3 px-4 text-right text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                {new Date(row.submittedAt).toLocaleDateString()}
                              </td>
                              <td className="py-3 px-4 text-right">
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => navigate(`/student/results/${row.attemptId}`)}
                                >
                                  Review
                                </Button>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                ))}
            </section>

            {/* Bottom Two-Column: Subject Performance & Recent Notifications */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
                <div className="flex items-center justify-between gap-2 mb-4">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Subject Performance
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Normalized percentage average across completed assessments
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => navigate('/student/analytics')}
                  >
                    Full Analytics
                  </Button>
                </div>

                {analytics && analytics.subjectPerformance.length > 0 ? (
                  <div className="h-56" role="img" aria-label="Bar chart of average scores by subject">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analytics.subjectPerformance}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="subject" tick={{ fontSize: 12 }} />
                        <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 12 }} />
                        <Tooltip formatter={(val) => [`${val ?? 0}%`, 'Average Score']} />
                        <Bar dataKey="averagePercentage" fill="#4338ca" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center">
                    Complete your first assessment to see subject-wise analytics.
                  </p>
                )}
              </div>

              <div className="lg:col-span-5 hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Recent Alerts
                  </h2>
                  <Button size="sm" variant="ghost" onClick={() => navigate('/settings')}>
                    View all
                  </Button>
                </div>
                {notifications.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center">
                    No recent notifications.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                    {notifications.map((n) => (
                      <li key={n.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex items-start gap-2.5">
                          <CheckCircle2
                            className="w-4 h-4 text-indigo-700 dark:text-indigo-400 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                              {n.title}
                            </p>
                            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                              {n.body}
                            </p>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
