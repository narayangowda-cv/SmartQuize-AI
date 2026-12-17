import type Database from 'better-sqlite3';
import { safeCsvCell } from '../security.ts';

export interface ImprovementMetrics {
  groupingLabel: string;
  attemptCount: number;
  firstPercentage: number | null;
  previousPercentage: number | null;
  currentPercentage: number | null;
  stepImprovement: number | null; // Current - Previous (percentage points)
  overallImprovementPercent: number | null; // ((Current - First) / First) * 100
  overallDeltaPoints: number | null; // Current - First (always defined when >=2 attempts)
  note: string;
}

/**
 * Computes step improvement and overall relative improvement on a chronological series
 * of comparable normalized percentage scores (0-100).
 */
export function calculateImprovementSeries(
  chronologicalPercentages: number[],
  groupingLabel: string
): ImprovementMetrics {
  const n = chronologicalPercentages.length;
  if (n === 0) {
    return {
      groupingLabel,
      attemptCount: 0,
      firstPercentage: null,
      previousPercentage: null,
      currentPercentage: null,
      stepImprovement: null,
      overallImprovementPercent: null,
      overallDeltaPoints: null,
      note: 'No completed attempts yet.',
    };
  }

  const first = Number(chronologicalPercentages[0].toFixed(2));
  const current = Number(chronologicalPercentages[n - 1].toFixed(2));

  if (n === 1) {
    return {
      groupingLabel,
      attemptCount: 1,
      firstPercentage: first,
      previousPercentage: null,
      currentPercentage: current,
      stepImprovement: null,
      overallImprovementPercent: null,
      overallDeltaPoints: null,
      note: 'Baseline attempt recorded; complete another attempt in this group to calculate improvement.',
    };
  }

  const previous = Number(chronologicalPercentages[n - 2].toFixed(2));
  const stepImprovement = Number((current - previous).toFixed(2));
  const overallDeltaPoints = Number((current - first).toFixed(2));

  if (first === 0) {
    return {
      groupingLabel,
      attemptCount: n,
      firstPercentage: 0,
      previousPercentage: previous,
      currentPercentage: current,
      stepImprovement,
      overallImprovementPercent: null,
      overallDeltaPoints,
      note: `Initial baseline was 0%; absolute gain is +${overallDeltaPoints.toFixed(1)} percentage points (relative percentage undefined for zero baseline).`,
    };
  }

  const overallImprovementPercent = Number((((current - first) / first) * 100).toFixed(2));
  return {
    groupingLabel,
    attemptCount: n,
    firstPercentage: first,
    previousPercentage: previous,
    currentPercentage: current,
    stepImprovement,
    overallImprovementPercent,
    overallDeltaPoints,
    note: `Calculated chronologically across ${n} comparable attempts (${groupingLabel}).`,
  };
}

export function getStudentAnalytics(db: Database.Database, studentId: string) {
  const attempts = db
    .prepare(
      `SELECT
         a.id,
         a.quiz_id,
         q.title AS quiz_title,
         q.subject,
         a.attempt_number,
         a.started_at,
         a.submitted_at,
         a.duration_seconds,
         a.total_points,
         a.earned_points,
         a.percentage,
         a.trust_score,
         a.extra_time_minutes,
         q.pass_percentage
       FROM exam_attempts a
       JOIN quizzes q ON q.id = a.quiz_id
       WHERE a.student_id = ? AND a.status = 'submitted' AND a.percentage IS NOT NULL
       ORDER BY a.submitted_at ASC`
    )
    .all(studentId) as Array<{
    id: string;
    quiz_id: string;
    quiz_title: string;
    subject: string;
    attempt_number: number;
    started_at: string;
    submitted_at: string;
    duration_seconds: number | null;
    total_points: number;
    earned_points: number;
    percentage: number;
    trust_score: number;
    extra_time_minutes: number;
    pass_percentage: number;
  }>;

  const totalCompleted = attempts.length;
  const averageScore =
    totalCompleted > 0
      ? Number((attempts.reduce((sum, a) => sum + a.percentage, 0) / totalCompleted).toFixed(1))
      : 0;
  const highestScore = totalCompleted > 0 ? Math.max(...attempts.map((a) => a.percentage)) : 0;
  const lowestScore = totalCompleted > 0 ? Math.min(...attempts.map((a) => a.percentage)) : 0;
  const avgTrustScore =
    totalCompleted > 0
      ? Number((attempts.reduce((sum, a) => sum + a.trust_score, 0) / totalCompleted).toFixed(1))
      : 100;

  // Subject-wise performance & improvement (comparable within same subject)
  const subjectMap = new Map<string, number[]>();
  const quizMap = new Map<string, { title: string; subject: string; scores: number[] }>();

  for (const att of attempts) {
    if (!subjectMap.has(att.subject)) subjectMap.set(att.subject, []);
    subjectMap.get(att.subject)!.push(att.percentage);

    if (!quizMap.has(att.quiz_id)) {
      quizMap.set(att.quiz_id, { title: att.quiz_title, subject: att.subject, scores: [] });
    }
    quizMap.get(att.quiz_id)!.scores.push(att.percentage);
  }

  const subjectPerformance = Array.from(subjectMap.entries()).map(([subject, scores]) => ({
    subject,
    attempts: scores.length,
    averagePercentage: Number((scores.reduce((s, v) => s + v, 0) / scores.length).toFixed(1)),
    highestPercentage: Math.max(...scores),
    improvement: calculateImprovementSeries(scores, `Subject: ${subject}`),
  }));

  const quizProgression = Array.from(quizMap.entries()).map(([quizId, entry]) => ({
    quizId,
    quizTitle: entry.title,
    subject: entry.subject,
    improvement: calculateImprovementSeries(entry.scores, `Same Assessment: ${entry.title}`),
  }));

  // Pick the best comparable progression for headline card (prefer same-assessment repeat if available, else primary subject)
  const comparableQuiz = quizProgression.find((q) => q.improvement.attemptCount >= 2);
  const comparableSubject = subjectPerformance.find((s) => s.improvement.attemptCount >= 2);
  const primaryImprovement =
    comparableQuiz?.improvement ??
    comparableSubject?.improvement ??
    calculateImprovementSeries(
      attempts.map((a) => a.percentage),
      'All Completed Assessments (Normalized %)'
    );

  return {
    summary: {
      totalCompleted,
      averageScore,
      highestScore,
      lowestScore,
      avgTrustScore,
      primaryImprovement,
    },
    subjectPerformance,
    quizProgression,
    timeline: attempts.map((a) => ({
      attemptId: a.id,
      quizId: a.quiz_id,
      quizTitle: a.quiz_title,
      subject: a.subject,
      attemptNumber: a.attempt_number,
      submittedAt: a.submitted_at,
      percentage: a.percentage,
      earnedPoints: a.earned_points,
      totalPoints: a.total_points,
      passed: a.percentage >= a.pass_percentage,
      trustScore: a.trust_score,
      durationSeconds: a.duration_seconds ?? 0,
    })),
  };
}

export function getTeacherAnalytics(
  db: Database.Database,
  teacherId: string,
  role: 'teacher' | 'admin',
  filters?: { subject?: string; quizId?: string; search?: string }
) {
  const whereClauses: string[] = ["a.status = 'submitted'", 'a.percentage IS NOT NULL'];
  const params: unknown[] = [];

  if (role === 'teacher') {
    whereClauses.push('q.teacher_id = ?');
    params.push(teacherId);
  }
  if (filters?.subject && filters.subject !== 'all') {
    whereClauses.push('q.subject = ?');
    params.push(filters.subject);
  }
  if (filters?.quizId && filters.quizId !== 'all') {
    whereClauses.push('q.id = ?');
    params.push(filters.quizId);
  }
  if (filters?.search?.trim()) {
    whereClauses.push('(u.full_name LIKE ? OR u.email LIKE ? OR q.title LIKE ?)');
    const term = `%${filters.search.trim()}%`;
    params.push(term, term, term);
  }

  const whereSql = whereClauses.join(' AND ');

  const rows = db
    .prepare(
      `SELECT
         a.id AS attempt_id,
         a.quiz_id,
         q.title AS quiz_title,
         q.subject,
         a.student_id,
         u.full_name AS student_name,
         u.email AS student_email,
         u.student_id_number,
         a.attempt_number,
         a.started_at,
         a.submitted_at,
         a.duration_seconds,
         a.total_points,
         a.earned_points,
         a.percentage,
         a.trust_score,
         a.extra_time_minutes,
         q.pass_percentage,
         (SELECT COUNT(*) FROM proctoring_events pe WHERE pe.attempt_id = a.id AND pe.category = 'potential_irregularity' AND pe.review_status = 'unreviewed') AS pending_flags
       FROM exam_attempts a
       JOIN quizzes q ON q.id = a.quiz_id
       JOIN users u ON u.id = a.student_id
       WHERE ${whereSql}
       ORDER BY a.submitted_at ASC`
    )
    .all(...params) as Array<{
    attempt_id: string;
    quiz_id: string;
    quiz_title: string;
    subject: string;
    student_id: string;
    student_name: string;
    student_email: string;
    student_id_number: string | null;
    attempt_number: number;
    started_at: string;
    submitted_at: string;
    duration_seconds: number | null;
    total_points: number;
    earned_points: number;
    percentage: number;
    trust_score: number;
    extra_time_minutes: number;
    pass_percentage: number;
    pending_flags: number;
  }>;

  const totalStartedRow = db
    .prepare(
      role === 'teacher'
        ? `SELECT COUNT(*) as c FROM exam_attempts a JOIN quizzes q ON q.id = a.quiz_id WHERE q.teacher_id = ?`
        : `SELECT COUNT(*) as c FROM exam_attempts`
    )
    .get(...(role === 'teacher' ? [teacherId] : [])) as { c: number };

  const totalAssessmentsRow = db
    .prepare(
      role === 'teacher'
        ? `SELECT COUNT(*) as c FROM quizzes WHERE teacher_id = ?`
        : `SELECT COUNT(*) as c FROM quizzes`
    )
    .get(...(role === 'teacher' ? [teacherId] : [])) as { c: number };

  const uniqueStudents = new Set(rows.map((r) => r.student_id));
  const avgMarks =
    rows.length > 0
      ? Number((rows.reduce((s, r) => s + r.percentage, 0) / rows.length).toFixed(1))
      : 0;
  const highestScore = rows.length > 0 ? Math.max(...rows.map((r) => r.percentage)) : 0;
  const lowestScore = rows.length > 0 ? Math.min(...rows.map((r) => r.percentage)) : 0;
  const avgDurationSec =
    rows.length > 0
      ? Math.round(rows.reduce((s, r) => s + (r.duration_seconds ?? 0), 0) / rows.length)
      : 0;
  const completionRate =
    totalStartedRow.c > 0 ? Number(((rows.length / totalStartedRow.c) * 100).toFixed(1)) : 100;

  // Score distribution buckets
  const buckets = [
    { range: '0-49%', count: 0 },
    { range: '50-64%', count: 0 },
    { range: '65-79%', count: 0 },
    { range: '80-89%', count: 0 },
    { range: '90-100%', count: 0 },
  ];
  for (const r of rows) {
    if (r.percentage < 50) buckets[0].count++;
    else if (r.percentage < 65) buckets[1].count++;
    else if (r.percentage < 80) buckets[2].count++;
    else if (r.percentage < 90) buckets[3].count++;
    else buckets[4].count++;
  }

  // Subject-wise aggregation
  const subjectStatsMap = new Map<string, { sum: number; count: number; trustSum: number }>();
  for (const r of rows) {
    const entry = subjectStatsMap.get(r.subject) ?? { sum: 0, count: 0, trustSum: 0 };
    entry.sum += r.percentage;
    entry.trustSum += r.trust_score;
    entry.count += 1;
    subjectStatsMap.set(r.subject, entry);
  }
  const subjectBreakdown = Array.from(subjectStatsMap.entries()).map(([subject, s]) => ({
    subject,
    attempts: s.count,
    averagePercentage: Number((s.sum / s.count).toFixed(1)),
    averageTrustScore: Number((s.trustSum / s.count).toFixed(1)),
  }));

  // Student-level comparable improvement tracking (grouped by student + quiz first, then student + subject)
  const studentGroupMap = new Map<
    string,
    {
      studentId: string;
      studentName: string;
      studentEmail: string;
      studentIdNumber: string | null;
      subject: string;
      quizTitle: string;
      quizId: string;
      scores: number[];
      latestSubmittedAt: string;
      latestTrustScore: number;
      pendingFlags: number;
    }
  >();

  for (const r of rows) {
    const key = `${r.student_id}::${r.quiz_id}`;
    const existing = studentGroupMap.get(key);
    if (!existing) {
      studentGroupMap.set(key, {
        studentId: r.student_id,
        studentName: r.student_name,
        studentEmail: r.student_email,
        studentIdNumber: r.student_id_number,
        subject: r.subject,
        quizTitle: r.quiz_title,
        quizId: r.quiz_id,
        scores: [r.percentage],
        latestSubmittedAt: r.submitted_at,
        latestTrustScore: r.trust_score,
        pendingFlags: r.pending_flags,
      });
    } else {
      existing.scores.push(r.percentage);
      existing.latestSubmittedAt = r.submitted_at;
      existing.latestTrustScore = r.trust_score;
      existing.pendingFlags += r.pending_flags;
    }
  }

  const studentProgress = Array.from(studentGroupMap.values()).map((entry) => ({
    ...entry,
    improvement: calculateImprovementSeries(entry.scores, `Same Assessment: ${entry.quizTitle}`),
  }));

  return {
    summary: {
      totalStudents: uniqueStudents.size,
      totalAssessments: totalAssessmentsRow.c,
      totalSubmittedAttempts: rows.length,
      averageMarks: avgMarks,
      highestScore,
      lowestScore,
      completionRate,
      averageDurationSeconds: avgDurationSec,
    },
    scoreDistribution: buckets,
    subjectBreakdown,
    studentProgress,
    attempts: rows.slice().reverse(),
  };
}

export function buildAnalyticsCsv(
  attempts: Array<{
    attempt_id: string;
    student_name: string;
    student_email: string;
    student_id_number: string | null;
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
  }>
): string {
  const headers = [
    'Attempt ID',
    'Student Name',
    'Student Email',
    'Student ID',
    'Quiz Title',
    'Subject',
    'Attempt #',
    'Earned Points',
    'Total Points',
    'Percentage (%)',
    'Integrity Trust Score',
    'Extra Time Accommodation (min)',
    'Duration (sec)',
    'Submitted At (UTC)',
  ];

  const lines = [headers.map(safeCsvCell).join(',')];
  for (const row of attempts) {
    lines.push(
      [
        row.attempt_id,
        row.student_name,
        row.student_email,
        row.student_id_number ?? '',
        row.quiz_title,
        row.subject,
        row.attempt_number,
        row.earned_points,
        row.total_points,
        row.percentage,
        row.trust_score,
        row.extra_time_minutes,
        row.duration_seconds ?? 0,
        row.submitted_at,
      ]
        .map(safeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}

export function getTeacherStudentRoster(
  db: Database.Database,
  filters?: { search?: string; department?: string }
) {
  const clauses: string[] = ["u.role = 'student'"];
  const params: unknown[] = [];

  if (filters?.search?.trim()) {
    const term = `%${filters.search.trim()}%`;
    clauses.push('(u.full_name LIKE ? OR u.email LIKE ? OR u.student_id_number LIKE ? OR u.department LIKE ?)');
    params.push(term, term, term, term);
  }
  if (filters?.department && filters.department !== 'all') {
    clauses.push('u.department = ?');
    params.push(filters.department);
  }

  const students = db
    .prepare(
      `SELECT u.id, u.full_name, u.email, u.department, u.student_id_number, u.is_active, u.created_at,
              COALESCE(ap.extra_time_percent, 0) AS extra_time_percent,
              COALESCE(ap.dyslexia_font, 0) AS dyslexia_font,
              COALESCE(ap.high_contrast, 0) AS high_contrast,
              COALESCE(ap.accommodation_note, '') AS accommodation_note
       FROM users u
       LEFT JOIN accessibility_profiles ap ON ap.user_id = u.id
       WHERE ${clauses.join(' AND ')}
       ORDER BY u.created_at DESC`
    )
    .all(...params) as Array<{
    id: string;
    full_name: string;
    email: string;
    department: string;
    student_id_number: string | null;
    is_active: number;
    created_at: string;
    extra_time_percent: number;
    dyslexia_font: number;
    high_contrast: number;
    accommodation_note: string;
  }>;

  const roster = students.map((st) => {
    const attempts = db
      .prepare(
        `SELECT a.id, a.quiz_id, q.title AS quiz_title, q.subject, a.attempt_number,
                a.earned_points, a.total_points, a.percentage, a.trust_score,
                a.extra_time_minutes, a.duration_seconds, a.submitted_at
         FROM exam_attempts a
         JOIN quizzes q ON q.id = a.quiz_id
         WHERE a.student_id = ? AND a.status = 'submitted' AND a.percentage IS NOT NULL
         ORDER BY a.submitted_at ASC`
      )
      .all(st.id) as Array<{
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
    }>;

    const totalAttempts = attempts.length;
    const averagePercentage =
      totalAttempts > 0
        ? Number((attempts.reduce((s, a) => s + a.percentage, 0) / totalAttempts).toFixed(1))
        : null;
    const latestAttempt = totalAttempts > 0 ? attempts[totalAttempts - 1] : null;

    // Group by quiz first for comparable improvement, fallback to all attempts normalized %
    const byQuiz = new Map<string, { title: string; scores: number[] }>();
    for (const a of attempts) {
      const entry = byQuiz.get(a.quiz_id) ?? { title: a.quiz_title, scores: [] };
      entry.scores.push(a.percentage);
      byQuiz.set(a.quiz_id, entry);
    }
    const repeatQuiz = Array.from(byQuiz.values()).find((q) => q.scores.length >= 2);
    const improvement = repeatQuiz
      ? calculateImprovementSeries(repeatQuiz.scores, `Same Assessment: ${repeatQuiz.title}`)
      : calculateImprovementSeries(
          attempts.map((a) => a.percentage),
          'Completed Assessments (Normalized %)'
        );

    const proctoringEvents = db
      .prepare(
        `SELECT pe.id, pe.attempt_id, pe.event_type, pe.category, pe.severity, pe.description,
                pe.trust_delta, pe.metadata_json, pe.review_status, pe.created_at,
                q.title AS quiz_title, a.trust_score AS attempt_trust_score
         FROM proctoring_events pe
         JOIN exam_attempts a ON a.id = pe.attempt_id
         JOIN quizzes q ON q.id = a.quiz_id
         WHERE a.student_id = ? AND pe.category != 'hardware_connectivity'
         ORDER BY pe.created_at DESC
         LIMIT 25`
      )
      .all(st.id) as Array<{
      id: string;
      attempt_id: string;
      event_type: string;
      category: string;
      severity: string;
      description: string;
      trust_delta: number;
      metadata_json: string;
      review_status: string;
      created_at: string;
      quiz_title: string;
      attempt_trust_score: number;
    }>;

    const parsedAlerts = proctoringEvents.map((ev) => {
      let meta: Record<string, unknown> = {};
      try {
        meta = JSON.parse(String(ev.metadata_json || '{}')) as Record<string, unknown>;
      } catch {
        meta = {};
      }
      const correlationFlags = Array.isArray(meta.correlationFlags)
        ? meta.correlationFlags.map(String)
        : [ev.event_type];
      const evidenceSummary =
        meta.evidenceSummary && typeof meta.evidenceSummary === 'object'
          ? (meta.evidenceSummary as Record<string, unknown>)
          : meta;

      return {
        id: ev.id,
        attemptId: ev.attempt_id,
        quizTitle: ev.quiz_title,
        eventType: ev.event_type,
        category: ev.category,
        severity: ev.severity,
        description: ev.description,
        correlationFlags,
        evidenceSummary,
        trustDelta: ev.trust_delta,
        attemptTrustScore: ev.attempt_trust_score,
        reviewStatus: ev.review_status,
        createdAt: ev.created_at,
      };
    });

    const unreviewedAlerts = parsedAlerts.filter((a) => a.reviewStatus === 'unreviewed');
    const highRiskCount = parsedAlerts.filter((a) => a.severity === 'high').length;

    return {
      id: st.id,
      fullName: st.full_name,
      collegeEmail: st.email,
      department: st.department,
      studentIdNumber: st.student_id_number,
      isActive: Boolean(st.is_active),
      joinedAt: st.created_at,
      extraTimePercent: st.extra_time_percent,
      dyslexiaFont: Boolean(st.dyslexia_font),
      highContrast: Boolean(st.high_contrast),
      accommodationNote: st.accommodation_note,
      totalAttempts,
      averagePercentage,
      latestScore: latestAttempt?.percentage ?? null,
      latestQuizTitle: latestAttempt?.quiz_title ?? null,
      latestSubmittedAt: latestAttempt?.submitted_at ?? null,
      improvement,
      attempts: attempts.slice().reverse(),
      proctoringAlertsSummary: {
        totalWarnings: parsedAlerts.length,
        unreviewedWarnings: unreviewedAlerts.length,
        highRiskCompoundCount: highRiskCount,
        latestAlertAt: parsedAlerts[0]?.createdAt ?? null,
        latestAlertType: parsedAlerts[0]?.eventType ?? null,
        latestAlertDescription: parsedAlerts[0]?.description ?? null,
      },
      proctoringAlerts: parsedAlerts,
    };
  });

  return { students: roster };
}

