import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { apiRequest } from '../../services/api';
import type { StudentAnalyticsData } from '../../types';
import { Button, EmptyState, LoadingBlock, MetricStrip } from '../../components/ui/Primitives';

export function StudentAnalyticsPage() {
  const navigate = useNavigate();
  const [data, setData] = useState<StudentAnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<StudentAnalyticsData>('/api/v1/analytics/student')
      .then(setData)
      .finally(() => setLoading(false));
  }, []);

  return (
    <DashboardLayout title="Performance & Improvement">
      <div className="space-y-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Learning Progress & Improvement Analytics
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Improvement calculations compare chronologically sorted normalized percentages strictly within comparable assessments or subjects.
          </p>
        </div>

        {loading ? (
          <LoadingBlock rows={5} />
        ) : !data || data.timeline.length === 0 ? (
          <EmptyState
            title="No graded attempts yet"
            description="Complete at least one published examination to track your scores and chronological improvement."
            action={<Button onClick={() => navigate('/student')}>Browse Available Exams</Button>}
          />
        ) : (
          <>
            <MetricStrip
              items={[
                { label: 'Average Percentage', value: `${data.summary.averageScore}%` },
                { label: 'Highest Score', value: `${data.summary.highestScore}%`, tone: 'success' },
                { label: 'Lowest Score', value: `${data.summary.lowestScore}%` },
                {
                  label: 'Completed Attempts',
                  value: data.summary.totalCompleted,
                  subtext: `Avg Trust ${data.summary.avgTrustScore}/100`,
                },
              ]}
            />

            {/* Chronological Trend Chart */}
            <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Chronological Score Trajectory
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                Normalized percentage scores (0–100%) ordered by submission timestamp
              </p>
              <div className="h-64" role="img" aria-label="Line chart showing chronological examination percentages">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={data.timeline.map((t, i) => ({
                      label: `#${i + 1} ${t.quizTitle.slice(0, 18)}`,
                      percentage: t.percentage,
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 12 }} />
                    <Tooltip formatter={(val) => [`${val ?? 0}%`, 'Score']} />
                    <Line
                      type="monotone"
                      dataKey="percentage"
                      stroke="#4338ca"
                      strokeWidth={2.5}
                      dot={{ r: 4 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>

            {/* Comparable Improvement Table */}
            <section className="space-y-3">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Verified Comparable Improvement Breakdown
              </h2>
              <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4 font-medium">Comparable Group</th>
                      <th className="py-3 px-4 font-medium text-right">Attempts</th>
                      <th className="py-3 px-4 font-medium text-right">First</th>
                      <th className="py-3 px-4 font-medium text-right">Latest</th>
                      <th className="py-3 px-4 font-medium text-right">Step Change</th>
                      <th className="py-3 px-4 font-medium text-right">Overall % Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {[
                      ...data.quizProgression.map((q) => q.improvement),
                      ...data.subjectPerformance.map((s) => s.improvement),
                    ].map((imp) => (
                      <tr key={imp.groupingLabel}>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900 dark:text-slate-100">
                            {imp.groupingLabel}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">{imp.note}</p>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {imp.attemptCount}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {imp.firstPercentage !== null ? `${imp.firstPercentage}%` : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                          {imp.currentPercentage !== null ? `${imp.currentPercentage}%` : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {imp.stepImprovement !== null
                            ? `${imp.stepImprovement >= 0 ? '+' : ''}${imp.stepImprovement} pts`
                            : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                          {imp.overallImprovementPercent !== null
                            ? `${imp.overallImprovementPercent >= 0 ? '+' : ''}${imp.overallImprovementPercent}%`
                            : imp.overallDeltaPoints !== null
                            ? `+${imp.overallDeltaPoints} pts (0% base)`
                            : 'Baseline'}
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
