import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  TrendingUp,
  TrendingDown,
  Minus,
  Database,
  ExternalLink,
  Copy,
  Check,
  AlertTriangle,
  ShieldCheck,
} from 'lucide-react';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { useToast } from '../../context/ToastContext';
import { apiRequest, ApiError } from '../../services/api';
import {
  Button,
  EmptyState,
  inputClassName,
  LoadingBlock,
  MetricStrip,
} from '../../components/ui/Primitives';

interface ImprovementSummary {
  attemptCount: number;
  comparableBasis: string;
  baselineScore: number | null;
  latestScore: number | null;
  stepImprovement: number | null;
  overallDeltaPoints: number | null;
  overallImprovementPercent: number | null;
}

interface StudentAttemptRecord {
  id: string;
  quiz_id: string;
  quiz_title: string;
  subject: string;
  attempt_number: number;
  earned_points: number;
  total_points: number;
  percentage: number;
  trust_score: number;
  extra_time_minutes: number;
  duration_seconds: number | null;
  submitted_at: string;
}

interface StudentProctoringAlert {
  id: string;
  attemptId: string;
  quizTitle: string;
  eventType: string;
  category: string;
  severity: 'info' | 'low' | 'medium' | 'high';
  description: string;
  correlationFlags: string[];
  evidenceSummary: Record<string, unknown>;
  trustDelta: number;
  attemptTrustScore: number;
  reviewStatus: string;
  createdAt: string;
}

interface StudentRosterItem {
  id: string;
  fullName: string;
  collegeEmail: string;
  department: string;
  studentIdNumber: string | null;
  isActive: boolean;
  joinedAt: string;
  extraTimePercent: number;
  dyslexiaFont: boolean;
  highContrast: boolean;
  accommodationNote: string;
  totalAttempts: number;
  averagePercentage: number | null;
  latestScore: number | null;
  latestQuizTitle: string | null;
  latestSubmittedAt: string | null;
  improvement: ImprovementSummary;
  attempts: StudentAttemptRecord[];
  proctoringAlertsSummary?: {
    totalWarnings: number;
    unreviewedWarnings: number;
    highRiskCompoundCount: number;
    latestAlertAt: string | null;
    latestAlertType: string | null;
    latestAlertDescription: string | null;
  };
  proctoringAlerts?: StudentProctoringAlert[];
}

interface SupabaseStatus {
  configured: boolean;
  url: string | null;
  keyType: 'service_role' | 'publishable' | 'none';
  reachable: boolean;
  schemaReady: boolean;
  message: string;
}

const SUPABASE_SCHEMA_SQL = `CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.student_profiles (
  id TEXT PRIMARY KEY,
  college_email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'teacher', 'admin')),
  department TEXT NOT NULL DEFAULT 'General Studies',
  student_id_number TEXT,
  extra_time_percent INTEGER NOT NULL DEFAULT 0 CHECK (extra_time_percent >= 0 AND extra_time_percent <= 100),
  accommodation_note TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.quizzes (
  id TEXT PRIMARY KEY,
  teacher_id TEXT NOT NULL REFERENCES public.student_profiles(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  subject TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL,
  pass_percentage INTEGER NOT NULL DEFAULT 60,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.exam_attempts (
  id TEXT PRIMARY KEY,
  quiz_id TEXT NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  quiz_title TEXT NOT NULL,
  subject TEXT NOT NULL,
  student_id TEXT NOT NULL REFERENCES public.student_profiles(id) ON DELETE CASCADE,
  student_email TEXT NOT NULL,
  student_name TEXT NOT NULL,
  attempt_number INTEGER NOT NULL,
  earned_points INTEGER NOT NULL DEFAULT 0,
  total_points INTEGER NOT NULL DEFAULT 0,
  percentage NUMERIC(5,2) NOT NULL DEFAULT 0,
  trust_score INTEGER NOT NULL DEFAULT 100,
  extra_time_minutes INTEGER NOT NULL DEFAULT 0,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  step_improvement NUMERIC(6,2),
  overall_improvement_percent NUMERIC(7,2),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.proctoring_alerts (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL,
  quiz_id TEXT NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  quiz_title TEXT NOT NULL,
  student_id TEXT NOT NULL REFERENCES public.student_profiles(id) ON DELETE CASCADE,
  student_email TEXT NOT NULL,
  student_name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('info', 'low', 'medium', 'high')),
  description TEXT NOT NULL,
  correlation_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  evidence_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  trust_score INTEGER NOT NULL DEFAULT 100,
  trust_delta INTEGER NOT NULL DEFAULT 0,
  review_status TEXT NOT NULL DEFAULT 'unreviewed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.student_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proctoring_alerts ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_sp_email ON public.student_profiles(college_email);
CREATE INDEX IF NOT EXISTS idx_sp_role ON public.student_profiles(role);
CREATE INDEX IF NOT EXISTS idx_ea_student_email ON public.exam_attempts(student_email, submitted_at);
CREATE INDEX IF NOT EXISTS idx_ea_quiz ON public.exam_attempts(quiz_id);
CREATE INDEX IF NOT EXISTS idx_pa_student ON public.proctoring_alerts(student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pa_quiz ON public.proctoring_alerts(quiz_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pa_severity ON public.proctoring_alerts(severity, created_at DESC);

CREATE POLICY "Students view own profile" ON public.student_profiles
  FOR SELECT USING (
    auth.jwt() ->> 'email' = college_email
    OR EXISTS (
      SELECT 1 FROM public.student_profiles sp
      WHERE sp.college_email = auth.jwt() ->> 'email'
      AND sp.role IN ('teacher', 'admin')
    )
  );

CREATE POLICY "Teachers view student marks" ON public.exam_attempts
  FOR SELECT USING (
    auth.jwt() ->> 'email' = student_email
    OR EXISTS (
      SELECT 1 FROM public.student_profiles sp
      WHERE sp.college_email = auth.jwt() ->> 'email'
      AND sp.role IN ('teacher', 'admin')
    )
  );

CREATE POLICY "Teachers view proctoring alerts" ON public.proctoring_alerts
  FOR SELECT USING (
    auth.jwt() ->> 'email' = student_email
    OR EXISTS (
      SELECT 1 FROM public.student_profiles sp
      WHERE sp.college_email = auth.jwt() ->> 'email'
      AND sp.role IN ('teacher', 'admin')
    )
  );

CREATE POLICY "Authenticated read published quizzes" ON public.quizzes
  FOR SELECT USING (status = 'published' OR auth.role() = 'service_role');`;

export function TeacherStudentsPage() {
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [students, setStudents] = useState<StudentRosterItem[]>([]);
  const [supabaseStatus, setSupabaseStatus] = useState<SupabaseStatus | null>(null);
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (search.trim()) qs.set('search', search.trim());
        if (department !== 'all') qs.set('department', department);

        const [rosterRes, supaRes] = await Promise.all([
          apiRequest<{ students: StudentRosterItem[] }>(
            `/api/v1/analytics/teacher/students?${qs.toString()}`
          ),
          apiRequest<{ supabase: SupabaseStatus }>('/api/v1/analytics/teacher/supabase-status'),
        ]);
        setStudents(rosterRes.students);
        setSupabaseStatus(supaRes.supabase);
      } catch (err) {
        if (!silent) {
          showToast({
            type: 'error',
            title: 'Unable to load student roster',
            description: err instanceof ApiError ? err.message : undefined,
          });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [search, department, showToast]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadData(true);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [loadData]);

  const departments = useMemo(() => {
    const set = new Set(students.map((s) => s.department).filter(Boolean));
    return Array.from(set).sort();
  }, [students]);

  const metrics = useMemo(() => {
    const withAttempts = students.filter((s) => s.totalAttempts > 0);
    const avgCohort =
      withAttempts.length > 0
        ? (
            withAttempts.reduce((sum, s) => sum + (s.averagePercentage ?? 0), 0) /
            withAttempts.length
          ).toFixed(1)
        : '—';
    const improvingCount = students.filter(
      (s) => (s.improvement.overallDeltaPoints ?? 0) > 0
    ).length;

    const flaggedWarnings = students.reduce(
      (sum, s) => sum + (s.proctoringAlertsSummary?.unreviewedWarnings ?? 0),
      0
    );
    const highRiskAlerts = students.reduce(
      (sum, s) => sum + (s.proctoringAlertsSummary?.highRiskCompoundCount ?? 0),
      0
    );

    return [
      {
        label: 'Registered Students',
        value: students.length,
        subtext: `${withAttempts.length} with graded attempts`,
      },
      {
        label: 'Student Mean Score',
        value: avgCohort === '—' ? '—' : `${avgCohort}%`,
        subtext: 'Across graded submissions',
      },
      {
        label: 'Positive Improvement',
        value: improvingCount,
        subtext: 'Students gaining marks over time',
        tone: improvingCount > 0 ? ('success' as const) : ('default' as const),
      },
      {
        label: 'Live Integrity Flags',
        value: flaggedWarnings,
        subtext: `${highRiskAlerts} high-risk compound alert(s)`,
        tone: flaggedWarnings > 0 ? ('warning' as const) : ('success' as const),
      },
    ];
  }, [students]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleSyncSupabase = async () => {
    setSyncing(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        message: string;
        syncedUsers: number;
        syncedQuizzes: number;
        syncedAttempts: number;
      }>('/api/v1/analytics/teacher/supabase-sync', { method: 'POST' });

      showToast({
        type: 'success',
        title: 'Supabase sync complete',
        description: res.message,
      });
      await loadData();
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Supabase sync requires configuration',
        description:
          err instanceof ApiError
            ? err.message
            : 'Verify SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and supabase/schema.sql.',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SCHEMA_SQL);
      setCopiedSql(true);
      showToast({
        type: 'success',
        title: 'Supabase SQL schema copied',
        description: 'Paste and run it in your Supabase Dashboard -> SQL Editor.',
      });
      setTimeout(() => setCopiedSql(false), 3000);
    } catch {
      showToast({
        type: 'error',
        title: 'Unable to copy automatically',
        description: 'Open supabase/schema.sql from your workspace and run it in Supabase SQL Editor.',
      });
    }
  };

  const formatAccommodations = (st: StudentRosterItem) => {
    const items: string[] = [];
    if (st.extraTimePercent > 0) items.push(`+${st.extraTimePercent}% time`);
    if (st.dyslexiaFont) items.push('Dyslexia font');
    if (st.highContrast) items.push('High contrast');
    return items.length > 0 ? items.join(' · ') : 'Standard timing';
  };

  const renderImprovementCell = (imp: ImprovementSummary) => {
    if (imp.overallDeltaPoints === null || imp.attemptCount < 2) {
      return (
        <div>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400">
            <Minus className="w-3.5 h-3.5" aria-hidden="true" />
            Baseline pending
          </span>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Needs 2+ attempts
          </p>
        </div>
      );
    }

    const positive = imp.overallDeltaPoints > 0;
    const negative = imp.overallDeltaPoints < 0;
    const Icon = positive ? TrendingUp : negative ? TrendingDown : Minus;
    const toneClass = positive
      ? 'text-emerald-700 dark:text-emerald-400'
      : negative
      ? 'text-red-700 dark:text-red-400'
      : 'text-slate-600 dark:text-slate-400';

    const pctText =
      imp.overallImprovementPercent !== null
        ? ` (${imp.overallImprovementPercent >= 0 ? '+' : ''}${imp.overallImprovementPercent}%)`
        : '';

    return (
      <div>
        <span className={`inline-flex items-center gap-1 text-xs font-mono font-semibold tabular-nums ${toneClass}`}>
          <Icon className="w-3.5 h-3.5" aria-hidden="true" />
          {imp.overallDeltaPoints >= 0 ? '+' : ''}
          {imp.overallDeltaPoints} pts{pctText}
        </span>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[210px]">
          {imp.comparableBasis}
        </p>
      </div>
    );
  };

  return (
    <DashboardLayout
      title="Students & Marks"
      headerAction={
        <Button
          size="sm"
          variant="secondary"
          loading={syncing}
          onClick={handleSyncSupabase}
        >
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
          <span>Sync to Supabase</span>
        </Button>
      }
    >
      <div className="space-y-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Student Details, Marks & Improvement Tracker
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Review every student’s college email registration details, accessibility accommodations, graded exam marks, and chronological improvement.
          </p>
        </div>

        {/* Supabase Cloud Sync Banner */}
        {supabaseStatus && (
          <section
            aria-label="Supabase cloud sync status"
            className={`hc-surface rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
              supabaseStatus.schemaReady
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20'
                : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20'
            }`}
          >
            <div className="flex items-start gap-3">
              <Database
                className={`w-5 h-5 mt-0.5 shrink-0 ${
                  supabaseStatus.schemaReady
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
                aria-hidden="true"
              />
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {supabaseStatus.schemaReady
                    ? 'Supabase PostgreSQL Sync Active'
                    : 'Supabase Sync Setup Required'}
                  {supabaseStatus.url ? ` · ${supabaseStatus.url}` : ''}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                  {supabaseStatus.message}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {!supabaseStatus.schemaReady && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleCopySql}
                >
                  {copiedSql ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedSql ? 'SQL Copied' : 'Copy SQL Schema'}</span>
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                loading={syncing}
                onClick={handleSyncSupabase}
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sync Now</span>
              </Button>
            </div>
          </section>
        )}

        <MetricStrip items={metrics} />

        {/* Search & Department Filter */}
        <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2 relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by student name, college email, or student ID..."
              aria-label="Search students by name, college email, or student ID"
              className={`${inputClassName} pl-10`}
            />
          </div>

          <select
            aria-label="Filter by department"
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            className={inputClassName}
          >
            <option value="all">All departments</option>
            {departments.map((dept) => (
              <option key={dept} value={dept}>
                {dept}
              </option>
            ))}
          </select>
        </section>

        {loading ? (
          <LoadingBlock rows={5} />
        ) : students.length === 0 ? (
          <EmptyState
            title="No matching students found"
            description="When students register with their college email and complete examinations, their personal details and marks will appear here."
          />
        ) : (
          <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/50">
                    <th className="py-3.5 px-4">Student & College Email</th>
                    <th className="py-3.5 px-4">Department & Accommodations</th>
                    <th className="py-3.5 px-4">Attempts</th>
                    <th className="py-3.5 px-4">Average / Latest Marks</th>
                    <th className="py-3.5 px-4">Improvement</th>
                    <th className="py-3.5 px-4">Integrity Alerts</th>
                    <th className="py-3.5 px-4 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {students.map((st) => {
                    const isExpanded = Boolean(expandedIds[st.id]);
                    const alertSummary = st.proctoringAlertsSummary;
                    const alertList = st.proctoringAlerts ?? [];
                    return (
                      <React.Fragment key={st.id}>
                        <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="py-3.5 px-4 align-top">
                            <p className="font-semibold text-slate-900 dark:text-slate-100">
                              {st.fullName}
                            </p>
                            <p className="text-xs text-indigo-700 dark:text-indigo-400">
                              {st.collegeEmail}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                              ID: {st.studentIdNumber || 'Not assigned'} ·{' '}
                              {st.isActive ? 'Active' : 'Inactive'}
                            </p>
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            <p className="font-medium text-slate-800 dark:text-slate-200">
                              {st.department}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {formatAccommodations(st)}
                            </p>
                            {st.accommodationNote && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 italic">
                                {st.accommodationNote}
                              </p>
                            )}
                          </td>

                          <td className="py-3.5 px-4 align-top font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {st.totalAttempts}
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            {st.averagePercentage !== null ? (
                              <div>
                                <p className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                                  Avg {st.averagePercentage}% · Latest {st.latestScore}%
                                </p>
                                <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[210px]">
                                  {st.latestQuizTitle}
                                </p>
                              </div>
                            ) : (
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                No graded exams yet
                              </span>
                            )}
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            {renderImprovementCell(st.improvement)}
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            {alertSummary && alertSummary.totalWarnings > 0 ? (
                              <div>
                                <span
                                  className={`inline-flex items-center gap-1 text-xs font-mono font-semibold tabular-nums ${
                                    alertSummary.highRiskCompoundCount > 0
                                      ? 'text-red-700 dark:text-red-400'
                                      : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  {alertSummary.totalWarnings} warning{alertSummary.totalWarnings === 1 ? '' : 's'}
                                  {alertSummary.highRiskCompoundCount > 0
                                    ? ` · ${alertSummary.highRiskCompoundCount} high-risk`
                                    : ''}
                                </span>
                                {alertSummary.latestAlertType && (
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[190px]">
                                    Latest: {alertSummary.latestAlertType.replace(/_/g, ' ')}
                                  </p>
                                )}
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                Clean
                              </span>
                            )}
                          </td>

                          <td className="py-3.5 px-4 align-top text-right">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => toggleExpand(st.id)}
                              aria-expanded={isExpanded}
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-4 h-4" aria-hidden="true" />
                              ) : (
                                <ChevronRight className="w-4 h-4" aria-hidden="true" />
                              )}
                              <span>{isExpanded ? 'Hide Details' : 'View Details'}</span>
                            </Button>
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="bg-slate-50/80 dark:bg-slate-950/60">
                            <td colSpan={7} className="px-6 py-4 space-y-5">
                              {st.attempts.length === 0 ? (
                                <p className="text-xs text-slate-600 dark:text-slate-400">
                                  {st.fullName} ({st.collegeEmail}) has registered and has not submitted any graded examinations yet.
                                </p>
                              ) : (
                                <div className="space-y-3">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                      Chronological Marks History for {st.fullName}
                                    </p>
                                    {st.improvement.baselineScore !== null &&
                                      st.improvement.latestScore !== null && (
                                        <p className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                                          Baseline: {st.improvement.baselineScore}% → Latest:{' '}
                                          {st.improvement.latestScore}%
                                        </p>
                                      )}
                                  </div>

                                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                                    <table className="w-full text-left border-collapse text-xs">
                                      <thead>
                                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                                          <th className="py-2.5 px-3">Assessment</th>
                                          <th className="py-2.5 px-3">Attempt #</th>
                                          <th className="py-2.5 px-3">Marks</th>
                                          <th className="py-2.5 px-3">Integrity Trust</th>
                                          <th className="py-2.5 px-3">Submitted</th>
                                          <th className="py-2.5 px-3 text-right">Script</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                        {st.attempts.map((a) => (
                                          <tr key={a.id}>
                                            <td className="py-2.5 px-3">
                                              <p className="font-medium text-slate-900 dark:text-slate-100">
                                                {a.quiz_title}
                                              </p>
                                              <p className="text-slate-500 dark:text-slate-400">
                                                {a.subject}
                                              </p>
                                            </td>
                                            <td className="py-2.5 px-3 font-mono tabular-nums">
                                              #{a.attempt_number}
                                            </td>
                                            <td className="py-2.5 px-3 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                                              {a.earned_points}/{a.total_points} ({a.percentage}%)
                                            </td>
                                            <td className="py-2.5 px-3 font-mono tabular-nums">
                                              {a.trust_score}/100
                                            </td>
                                            <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                                              {new Date(a.submitted_at).toLocaleString()}
                                            </td>
                                            <td className="py-2.5 px-3 text-right">
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  navigate(`/student/results/${a.id}`)
                                                }
                                                className="inline-flex items-center gap-1 font-medium text-indigo-700 dark:text-indigo-400 hover:underline cursor-pointer"
                                              >
                                                <span>Review</span>
                                                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                              </button>
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              )}

                              {/* Real-Time Integrity & Proctoring Alerts (Synced to Supabase) */}
                              <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                    Live Integrity & Proctoring Warnings ({alertList.length})
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => navigate('/teacher/proctoring')}
                                    className="text-xs font-medium text-indigo-700 dark:text-indigo-400 hover:underline cursor-pointer"
                                  >
                                    Open Human-Review Console
                                  </button>
                                </div>
                                {alertList.length === 0 ? (
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    No proctoring warnings or compound integrity alerts recorded for this student.
                                  </p>
                                ) : (
                                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                                    <table className="w-full text-left border-collapse text-xs">
                                      <thead>
                                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                                          <th className="py-2 px-3">Assessment & Time</th>
                                          <th className="py-2 px-3">Alert & Signals</th>
                                          <th className="py-2 px-3">Evidence</th>
                                          <th className="py-2 px-3">Trust / Status</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                        {alertList.map((al) => (
                                          <tr key={al.id}>
                                            <td className="py-2 px-3 align-top">
                                              <p className="font-medium text-slate-900 dark:text-slate-100">
                                                {al.quizTitle}
                                              </p>
                                              <p className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                                {new Date(al.createdAt).toLocaleString()}
                                              </p>
                                            </td>
                                            <td className="py-2 px-3 align-top">
                                              <p
                                                className={`font-semibold ${
                                                  al.severity === 'high'
                                                    ? 'text-red-700 dark:text-red-400'
                                                    : al.severity === 'medium'
                                                    ? 'text-amber-700 dark:text-amber-400'
                                                    : 'text-slate-800 dark:text-slate-200'
                                                }`}
                                              >
                                                {al.severity === 'high' ? 'HIGH RISK · ' : ''}
                                                {al.eventType.replace(/_/g, ' ')}
                                              </p>
                                              <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                                                {al.description}
                                              </p>
                                              {al.correlationFlags.length > 0 && (
                                                <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                                                  Flags: {al.correlationFlags.join(' + ')}
                                                </p>
                                              )}
                                            </td>
                                            <td className="py-2 px-3 align-top font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                                              {Object.entries(al.evidenceSummary)
                                                .slice(0, 3)
                                                .map(([k, v]) => `${k}: ${String(v)}`)
                                                .join(' · ') || '—'}
                                            </td>
                                            <td className="py-2 px-3 align-top font-mono tabular-nums">
                                              <p className="font-semibold text-slate-900 dark:text-slate-100">
                                                Trust {al.attemptTrustScore}/100 ({al.trustDelta})
                                              </p>
                                              <p className="text-slate-500 dark:text-slate-400">
                                                {al.reviewStatus}
                                              </p>
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </DashboardLayout>
  );
}
