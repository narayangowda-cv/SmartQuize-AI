import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, Search, ArrowUpDown } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { useToast } from '../../context/ToastContext';
import { apiRequest, downloadAuthenticatedCsv } from '../../services/api';
import type { TeacherAnalyticsData, QuizSummary } from '../../types';
import {
  Button,
  EmptyState,
  inputClassName,
  LoadingBlock,
  MetricStrip,
} from '../../components/ui/Primitives';

const PAGE_SIZE = 8;

export function TeacherAnalyticsPage() {
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [data, setData] = useState<TeacherAnalyticsData | null>(null);
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [subject, setSubject] = useState('all');
  const [quizId, setQuizId] = useState('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'score' | 'trust'>('date');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (subject !== 'all') qs.set('subject', subject);
      if (quizId !== 'all') qs.set('quizId', quizId);
      if (search.trim()) qs.set('search', search.trim());

      const [aRes, qRes] = await Promise.all([
        apiRequest<TeacherAnalyticsData>(`/api/v1/analytics/teacher?${qs.toString()}`),
        apiRequest<{ quizzes: QuizSummary[] }>('/api/v1/quizzes'),
      ]);
      setData(aRes);
      setQuizzes(qRes.quizzes);
      setPage(1);
    } finally {
      setLoading(false);
    }
  }, [subject, quizId, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const subjects = useMemo(
    () => Array.from(new Set(quizzes.map((q) => q.subject))),
    [quizzes]
  );

  const sortedAttempts = useMemo(() => {
    const list = [...(data?.attempts ?? [])];
    if (sortBy === 'score') list.sort((a, b) => b.percentage - a.percentage);
    else if (sortBy === 'trust') list.sort((a, b) => a.trust_score - b.trust_score);
    else list.sort((a, b) => new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime());
    return list;
  }, [data, sortBy]);

  const totalPages = Math.max(1, Math.ceil(sortedAttempts.length / PAGE_SIZE));
  const pagedAttempts = sortedAttempts.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const handleExport = async () => {
    const qs = new URLSearchParams();
    if (subject !== 'all') qs.set('subject', subject);
    if (quizId !== 'all') qs.set('quizId', quizId);
    if (search.trim()) qs.set('search', search.trim());

    try {
      await downloadAuthenticatedCsv(
        `/api/v1/analytics/export/csv?${qs.toString()}`,
        `accessiquiz-analytics-${new Date().toISOString().slice(0, 10)}.csv`
      );
      showToast({ type: 'success', title: 'CSV report exported' });
    } catch {
      showToast({ type: 'error', title: 'Export failed' });
    }
  };

  return (
    <DashboardLayout
      title="Cohort Analytics"
      headerAction={
        <Button size="sm" variant="secondary" onClick={handleExport}>
          <Download className="w-4 h-4" aria-hidden="true" />
          <span>Export CSV</span>
        </Button>
      }
    >
      <div className="space-y-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Student Performance & Comparable Improvement Analytics
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            All metrics derive directly from server-graded database records. Improvement is calculated strictly within the same assessment chronologically.
          </p>
        </div>

        {/* Filter Bar */}
        <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search student or quiz"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Student name, email, quiz..."
              className={`${inputClassName} pl-10`}
            />
          </div>

          <select
            aria-label="Filter by subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className={inputClassName}
          >
            <option value="all">All Subjects</option>
            {subjects.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by assessment"
            value={quizId}
            onChange={(e) => setQuizId(e.target.value)}
            className={inputClassName}
          >
            <option value="all">All Assessments</option>
            {quizzes.map((q) => (
              <option key={q.id} value={q.id}>
                {q.title}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2">
            <ArrowUpDown className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
            <select
              aria-label="Sort attempts"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'date' | 'score' | 'trust')}
              className={inputClassName}
            >
              <option value="date">Newest Submitted</option>
              <option value="score">Highest Score</option>
              <option value="trust">Lowest Trust Score First</option>
            </select>
          </div>
        </section>

        {loading ? (
          <LoadingBlock rows={6} />
        ) : !data ? null : (
          <>
            <MetricStrip
              items={[
                { label: 'Total Students', value: data.summary.totalStudents },
                {
                  label: 'Average Marks',
                  value: `${data.summary.averageMarks}%`,
                  subtext: `Range ${data.summary.lowestScore}% – ${data.summary.highestScore}%`,
                },
                {
                  label: 'Completion Rate',
                  value: `${data.summary.completionRate}%`,
                  subtext: `${data.summary.totalSubmittedAttempts} graded attempts`,
                },
                {
                  label: 'Average Duration',
                  value: `${Math.max(1, Math.round(data.summary.averageDurationSeconds / 60))} min`,
                  subtext: `${data.summary.totalAssessments} total assessments`,
                },
              ]}
            />

            {/* Charts Row */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
                  Score Distribution
                </h2>
                <div className="h-56" role="img" aria-label="Score distribution bar chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.scoreDistribution}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="range" tick={{ fontSize: 12 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                      <Tooltip />
                      <Bar dataKey="count" name="Attempts" fill="#4338ca" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
                  Subject-Wise Average Performance
                </h2>
                <div className="h-56" role="img" aria-label="Subject average performance bar chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.subjectBreakdown}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="subject" tick={{ fontSize: 12 }} />
                      <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 12 }} />
                      <Tooltip formatter={(val) => [`${val ?? 0}%`, 'Average']} />
                      <Bar dataKey="averagePercentage" fill="#0f766e" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>
            </div>

            {/* Individual Student Comparable Improvement */}
            <section className="space-y-3">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Student Improvement Tracking (Same-Assessment Grouping)
              </h2>
              {data.studentProgress.length === 0 ? (
                <EmptyState
                  title="No student progress records"
                  description="Adjust your filters or wait for students to submit examinations."
                />
              ) : (
                <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                        <th className="py-3 px-4 font-medium">Student</th>
                        <th className="py-3 px-4 font-medium">Assessment (Comparable Group)</th>
                        <th className="py-3 px-4 font-medium text-right">Attempts</th>
                        <th className="py-3 px-4 font-medium text-right">First → Latest</th>
                        <th className="py-3 px-4 font-medium text-right">Step Change</th>
                        <th className="py-3 px-4 font-medium text-right">Overall %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {data.studentProgress.map((sp) => (
                        <tr key={`${sp.studentId}-${sp.quizId}`}>
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900 dark:text-slate-100">
                              {sp.studentName}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {sp.studentEmail}
                            </p>
                          </td>
                          <td className="py-3 px-4">
                            <p className="text-slate-800 dark:text-slate-200">{sp.quizTitle}</p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">{sp.subject}</p>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {sp.improvement.attemptCount}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {sp.improvement.firstPercentage}% → {sp.improvement.currentPercentage}%
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {sp.improvement.stepImprovement !== null
                              ? `${sp.improvement.stepImprovement >= 0 ? '+' : ''}${sp.improvement.stepImprovement} pts`
                              : 'Baseline'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                            {sp.improvement.overallImprovementPercent !== null
                              ? `${sp.improvement.overallImprovementPercent >= 0 ? '+' : ''}${sp.improvement.overallImprovementPercent}%`
                              : sp.improvement.overallDeltaPoints !== null
                              ? `+${sp.improvement.overallDeltaPoints} pts`
                              : 'Baseline'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Paginated Attempt Ledger */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  All Graded Attempts ({sortedAttempts.length})
                </h2>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  Page {page} of {totalPages}
                </span>
              </div>

              <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4 font-medium">Student</th>
                      <th className="py-3 px-4 font-medium">Assessment</th>
                      <th className="py-3 px-4 font-medium text-right">Attempt</th>
                      <th className="py-3 px-4 font-medium text-right">Marks</th>
                      <th className="py-3 px-4 font-medium text-right">Trust</th>
                      <th className="py-3 px-4 font-medium text-right">Extra Time</th>
                      <th className="py-3 px-4 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {pagedAttempts.map((a) => (
                      <tr key={a.attempt_id}>
                        <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                          {a.student_name}
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                          {a.quiz_title}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          #{a.attempt_number}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                          {a.percentage}% ({a.earned_points}/{a.total_points})
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {a.trust_score}/100
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-500">
                          {a.extra_time_minutes > 0 ? `+${a.extra_time_minutes}m` : '—'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => navigate(`/student/results/${a.attempt_id}`)}
                          >
                            Inspect
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="flex items-center justify-end gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
