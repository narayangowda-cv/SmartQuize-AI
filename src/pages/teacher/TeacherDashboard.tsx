import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, Download, ShieldCheck, ArrowRight } from 'lucide-react';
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
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest, downloadAuthenticatedCsv } from '../../services/api';
import type { TeacherAnalyticsData, ProctoringReportData, QuizSummary } from '../../types';
import { Button, LoadingBlock, MetricStrip } from '../../components/ui/Primitives';

export function TeacherDashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [analytics, setAnalytics] = useState<TeacherAnalyticsData | null>(null);
  const [proctoring, setProctoring] = useState<ProctoringReportData | null>(null);
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<TeacherAnalyticsData>('/api/v1/analytics/teacher'),
      apiRequest<ProctoringReportData>('/api/v1/proctoring/reports'),
      apiRequest<{ quizzes: QuizSummary[] }>('/api/v1/quizzes'),
    ])
      .then(([aRes, pRes, qRes]) => {
        if (!active) return;
        setAnalytics(aRes);
        setProctoring(pRes);
        setQuizzes(qRes.quizzes);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleExport = async () => {
    try {
      await downloadAuthenticatedCsv(
        '/api/v1/analytics/export/csv',
        `accessiquiz-cohort-${new Date().toISOString().slice(0, 10)}.csv`
      );
      showToast({ type: 'success', title: 'CSV analytics report downloaded' });
    } catch {
      showToast({ type: 'error', title: 'Failed to export CSV' });
    }
  };

  return (
    <DashboardLayout
      title="Educator Overview"
      headerAction={
        <Button size="sm" onClick={() => navigate('/teacher/generate')}>
          <Sparkles className="w-4 h-4" aria-hidden="true" />
          <span>New AI Quiz</span>
        </Button>
      }
    >
      <div className="space-y-8">
        <section className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Welcome, {user?.fullName}
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              {user?.institutionName} · {user?.department} ·{' '}
              {quizzes.filter((q) => q.status === 'published').length} published ·{' '}
              {quizzes.filter((q) => q.status === 'draft').length} draft assessments
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={handleExport}>
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>Export CSV</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={() => navigate('/teacher/proctoring')}>
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              <span>
                Integrity Queue ({proctoring?.summary.pendingReview ?? 0})
              </span>
            </Button>
          </div>
        </section>

        {loading ? (
          <LoadingBlock rows={5} />
        ) : (
          <>
            <MetricStrip
              items={[
                {
                  label: 'Assessed Students',
                  value: analytics?.summary.totalStudents ?? 0,
                  subtext: `${analytics?.summary.totalSubmittedAttempts ?? 0} total submissions`,
                },
                {
                  label: 'Cohort Average',
                  value: `${analytics?.summary.averageMarks ?? 0}%`,
                  subtext: `High ${analytics?.summary.highestScore ?? 0}% · Low ${analytics?.summary.lowestScore ?? 0}%`,
                  tone: (analytics?.summary.averageMarks ?? 0) >= 70 ? 'success' : 'default',
                },
                {
                  label: 'Completion Rate',
                  value: `${analytics?.summary.completionRate ?? 100}%`,
                  subtext: `Avg duration ${Math.max(1, Math.round((analytics?.summary.averageDurationSeconds ?? 0) / 60))} min`,
                },
                {
                  label: 'Pending Human Reviews',
                  value: proctoring?.summary.pendingReview ?? 0,
                  subtext: `${proctoring?.pendingAppeals.length ?? 0} student appeal(s) open`,
                  tone: (proctoring?.summary.pendingReview ?? 0) > 0 ? 'warning' : 'success',
                },
              ]}
            />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Score Distribution */}
              <section className="lg:col-span-7 hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Cohort Score Distribution
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Submitted examination attempts grouped by percentage band
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => navigate('/teacher/analytics')}
                  >
                    Full Analytics
                  </Button>
                </div>
                <div className="h-60" role="img" aria-label="Score distribution bar chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={analytics?.scoreDistribution ?? []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="range" tick={{ fontSize: 12 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                      <Tooltip />
                      <Bar dataKey="count" name="Attempts" fill="#4338ca" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>

              {/* Recent Quizzes Snapshot */}
              <section className="lg:col-span-5 hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Your Assessments
                    </h2>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => navigate('/teacher/quizzes')}
                    >
                      Manage all
                    </Button>
                  </div>

                  <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                    {quizzes.slice(0, 5).map((q) => (
                      <li key={q.id} className="py-3 first:pt-0 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {q.title}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {q.status} · {q.questionCount} Qs · {q.submissionCount} submissions
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => navigate(`/teacher/quizzes/${q.id}/edit`)}
                        >
                          Edit
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="pt-4 mt-4 border-t border-slate-200 dark:border-slate-800">
                  <Button
                    variant="secondary"
                    className="w-full"
                    onClick={() => navigate('/teacher/generate')}
                  >
                    <span>Open AI Quiz Studio</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </Button>
                </div>
              </section>
            </div>

            {/* Recent Submissions */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Recent Student Submissions
                </h2>
                <Button size="sm" variant="ghost" onClick={() => navigate('/teacher/analytics')}>
                  View all attempts
                </Button>
              </div>
              <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4 font-medium">Student</th>
                      <th className="py-3 px-4 font-medium">Assessment</th>
                      <th className="py-3 px-4 font-medium text-right">Score</th>
                      <th className="py-3 px-4 font-medium text-right">Trust Score</th>
                      <th className="py-3 px-4 font-medium text-right">Submitted</th>
                      <th className="py-3 px-4 font-medium text-right">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {(analytics?.attempts ?? []).slice(0, 6).map((a) => (
                      <tr key={a.attempt_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900 dark:text-slate-100">
                            {a.student_name}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {a.student_email}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                          {a.quiz_title}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                          {a.percentage}% ({a.earned_points}/{a.total_points})
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {a.trust_score}/100
                        </td>
                        <td className="py-3 px-4 text-right text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {new Date(a.submitted_at).toLocaleDateString()}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => navigate(`/student/results/${a.attempt_id}`)}
                          >
                            Review
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
