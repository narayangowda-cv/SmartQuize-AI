import crypto from 'node:crypto';
import { Router } from 'express';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  createAuthMiddleware,
  createNotification,
  requireRole,
  writeAuditLog,
  type AuthenticatedRequest,
} from '../security.ts';
import {
  evaluateProctoringRule,
  recalculateAttemptTrustScore,
} from '../services/proctoringService.ts';
import { syncProctoringAlertToSupabase } from '../services/supabaseService.ts';

const logEventSchema = z.object({
  attemptId: z.string().min(1),
  eventType: z.enum([
    'tab_switch',
    'window_blur',
    'fullscreen_exit',
    'copy_paste_attempt',
    'rapid_eye_movement',
    'suspicious_expression',
    'head_turn',
    'compound_alert',
    'face_absent_extended',
    'multiple_faces_detected',
    'camera_brief_disconnect',
    'camera_unavailable',
    'camera_permission_denied',
    'network_reconnect',
    'alternative_path_selected',
  ]),
  description: z.string().trim().max(400).optional(),
  correlationFlags: z.array(z.string().trim().max(64)).max(10).optional(),
  evidenceSummary: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
    .optional(),
  metadata: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
    .optional(),
});

const reviewEventSchema = z.object({
  reviewStatus: z.enum(['cleared', 'accommodated', 'confirmed']),
  reviewNote: z.string().trim().min(3).max(1000),
});

export function createProctoringRouter(db: Database.Database): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.use(requireAuth);

  // Student logs a privacy-conscious event (metadata only — never raw webcam frames or biometrics)
  router.post('/events', requireRole('student'), (req: AuthenticatedRequest, res) => {
    const parsed = logEventSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid proctoring event payload.' });
    }

    const attempt = db
      .prepare(
        `SELECT a.id, a.student_id, a.status, q.teacher_id, q.title, u.full_name AS student_name
         FROM exam_attempts a
         JOIN quizzes q ON q.id = a.quiz_id
         JOIN users u ON u.id = a.student_id
         WHERE a.id = ?`
      )
      .get(parsed.data.attemptId) as
      | {
          id: string;
          student_id: string;
          status: string;
          teacher_id: string;
          title: string;
          student_name: string;
        }
      | undefined;

    if (!attempt || attempt.student_id !== req.auth!.sub) {
      return res.status(404).json({ error: 'Examination attempt not found.' });
    }
    if (attempt.status !== 'in_progress') {
      return res.status(409).json({ error: 'Cannot log proctoring events on a closed attempt.' });
    }

    const a11yRow = db
      .prepare(
        `SELECT extra_time_percent, reduced_motion, accommodation_note
         FROM accessibility_profiles
         WHERE user_id = ?`
      )
      .get(req.auth!.sub) as
      | {
          extra_time_percent: number;
          reduced_motion: number;
          accommodation_note: string | null;
        }
      | undefined;

    const serverAccommodated = Boolean(
      a11yRow &&
        (a11yRow.extra_time_percent > 0 ||
          a11yRow.reduced_motion === 1 ||
          Boolean(a11yRow.accommodation_note && a11yRow.accommodation_note.trim().length > 0))
    );

    // Never allow client to supply trust_delta or spoof accommodation status; evaluate authoritatively on backend!
    const safeMetadata: Record<string, unknown> = {
      ...(parsed.data.metadata ?? {}),
      ...(parsed.data.evidenceSummary
        ? {
            evidenceSummary: {
              ...parsed.data.evidenceSummary,
              accommodatedBaseline: serverAccommodated,
            },
          }
        : {}),
      ...(parsed.data.correlationFlags ? { correlationFlags: parsed.data.correlationFlags } : {}),
      accommodatedBaseline: serverAccommodated,
    };

    const rule = evaluateProctoringRule(parsed.data.eventType, safeMetadata);
    const eventId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const finalDescription = parsed.data.description || rule.defaultDescription;

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO proctoring_events
         (id, attempt_id, event_type, category, severity, description, trust_delta, metadata_json, review_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        eventId,
        attempt.id,
        parsed.data.eventType,
        rule.category,
        rule.severity,
        finalDescription,
        rule.trustDelta,
        JSON.stringify(safeMetadata),
        rule.category === 'hardware_connectivity' ? 'accommodated' : 'unreviewed',
        nowIso
      );

      if (rule.severity === 'high') {
        createNotification(db, {
          userId: attempt.teacher_id,
          title: `High-Risk Integrity Alert: ${attempt.student_name}`,
          body: `${attempt.title} — ${finalDescription}`,
          category: 'proctoring',
        });
      }
    });
    tx();

    const updatedTrustScore = recalculateAttemptTrustScore(db, attempt.id);

    // Sync alert non-blocking to Supabase for real-time lecturer visibility
    if (rule.category !== 'hardware_connectivity') {
      void syncProctoringAlertToSupabase(db, eventId);
    }

    return res.status(201).json({
      eventId,
      category: rule.category,
      severity: rule.severity,
      trustDelta: rule.trustDelta,
      trustScore: updatedTrustScore,
    });
  });

  // Teacher / Admin Integrity Reports view
  router.get('/reports', requireRole('teacher', 'admin'), (req: AuthenticatedRequest, res) => {
    const role = req.auth!.role;
    const categoryFilter = typeof req.query.category === 'string' ? req.query.category : undefined;
    const statusFilter = typeof req.query.reviewStatus === 'string' ? req.query.reviewStatus : undefined;
    const severityFilter = typeof req.query.severity === 'string' ? req.query.severity : undefined;

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (role === 'teacher') {
      clauses.push('q.teacher_id = ?');
      params.push(req.auth!.sub);
    }
    if (
      categoryFilter &&
      ['system_event', 'potential_irregularity', 'hardware_connectivity', 'human_review'].includes(
        categoryFilter
      )
    ) {
      clauses.push('pe.category = ?');
      params.push(categoryFilter);
    }
    if (
      statusFilter &&
      ['unreviewed', 'cleared', 'confirmed', 'accommodated'].includes(statusFilter)
    ) {
      clauses.push('pe.review_status = ?');
      params.push(statusFilter);
    }
    if (severityFilter && ['info', 'low', 'medium', 'high'].includes(severityFilter)) {
      clauses.push('pe.severity = ?');
      params.push(severityFilter);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

    const events = db
      .prepare(
        `SELECT
           pe.id,
           pe.attempt_id,
           pe.event_type,
           pe.category,
           pe.severity,
           pe.description,
           pe.trust_delta,
           pe.metadata_json,
           pe.review_status,
           pe.review_note,
           pe.created_at,
           reviewer.full_name AS reviewed_by_name,
           a.trust_score,
           a.percentage,
           a.attempt_number,
           a.alternative_path_used,
           a.student_appeal_note,
           a.student_appeal_status,
           q.id AS quiz_id,
           q.title AS quiz_title,
           q.subject,
           s.id AS student_id,
           s.full_name AS student_name,
           s.email AS student_email
         FROM proctoring_events pe
         JOIN exam_attempts a ON a.id = pe.attempt_id
         JOIN quizzes q ON q.id = a.quiz_id
         JOIN users s ON s.id = a.student_id
         LEFT JOIN users reviewer ON reviewer.id = pe.reviewed_by
         ${whereSql}
         ORDER BY pe.created_at DESC
         LIMIT 200`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const summary = {
      totalEvents: events.length,
      systemEvents: events.filter((e) => e.category === 'system_event').length,
      potentialIrregularities: events.filter((e) => e.category === 'potential_irregularity').length,
      highRiskAlerts: events.filter((e) => e.severity === 'high').length,
      hardwareConnectivity: events.filter((e) => e.category === 'hardware_connectivity').length,
      humanReviewed: events.filter((e) => e.review_status !== 'unreviewed').length,
      pendingReview: events.filter((e) => e.review_status === 'unreviewed').length,
    };

    const pendingAppeals = db
      .prepare(
        `SELECT a.id AS attempt_id, a.student_appeal_note, a.student_appeal_status, a.trust_score,
                a.percentage, q.title AS quiz_title, s.full_name AS student_name, s.email AS student_email
         FROM exam_attempts a
         JOIN quizzes q ON q.id = a.quiz_id
         JOIN users s ON s.id = a.student_id
         WHERE a.student_appeal_status = 'pending' ${role === 'teacher' ? 'AND q.teacher_id = ?' : ''}
         ORDER BY a.submitted_at DESC`
      )
      .all(...(role === 'teacher' ? [req.auth!.sub] : []));

    return res.json({
      summary,
      events: events.map((e) => ({
        id: e.id,
        attemptId: e.attempt_id,
        eventType: e.event_type,
        category: e.category,
        severity: e.severity,
        description: e.description,
        trustDelta: e.trust_delta,
        metadata: JSON.parse(String(e.metadata_json || '{}')),
        reviewStatus: e.review_status,
        reviewNote: e.review_note,
        reviewedByName: e.reviewed_by_name,
        createdAt: e.created_at,
        attemptTrustScore: e.trust_score,
        attemptPercentage: e.percentage,
        attemptNumber: e.attempt_number,
        alternativePathUsed: Boolean(e.alternative_path_used),
        quizId: e.quiz_id,
        quizTitle: e.quiz_title,
        subject: e.subject,
        studentId: e.student_id,
        studentName: e.student_name,
        studentEmail: e.student_email,
      })),
      pendingAppeals,
    });
  });

  // Human review resolution for a proctoring event (Teacher / Admin)
  router.patch(
    '/events/:eventId/review',
    requireRole('teacher', 'admin'),
    (req: AuthenticatedRequest, res) => {
      const { eventId } = req.params;
      const parsed = reviewEventSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Provide a valid review status and explanation note.' });
      }

      const row = db
        .prepare(
          `SELECT pe.id, pe.attempt_id, q.teacher_id, q.title, a.student_id
           FROM proctoring_events pe
           JOIN exam_attempts a ON a.id = pe.attempt_id
           JOIN quizzes q ON q.id = a.quiz_id
           WHERE pe.id = ?`
        )
        .get(eventId) as
        | { id: string; attempt_id: string; teacher_id: string; title: string; student_id: string }
        | undefined;

      if (!row) {
        return res.status(404).json({ error: 'Proctoring event not found.' });
      }
      if (req.auth!.role === 'teacher' && row.teacher_id !== req.auth!.sub) {
        return res.status(403).json({ error: 'You can only review events for your own examinations.' });
      }

      db.prepare(
        `UPDATE proctoring_events
         SET review_status = ?, review_note = ?, reviewed_by = ?
         WHERE id = ?`
      ).run(parsed.data.reviewStatus, parsed.data.reviewNote, req.auth!.sub, eventId);

      const newTrustScore = recalculateAttemptTrustScore(db, row.attempt_id);

      if (parsed.data.reviewStatus === 'cleared' || parsed.data.reviewStatus === 'accommodated') {
        db.prepare(
          `UPDATE exam_attempts SET student_appeal_status = 'approved' WHERE id = ? AND student_appeal_status = 'pending'`
        ).run(row.attempt_id);
      }

      createNotification(db, {
        userId: row.student_id,
        title: `Integrity Review Updated: ${row.title}`,
        body: `An educator reviewed a proctoring signal (${parsed.data.reviewStatus}). Updated Integrity Trust Score: ${newTrustScore}/100.`,
        category: 'proctoring',
      });

      writeAuditLog(db, {
        actorId: req.auth!.sub,
        action: 'proctoring.human_reviewed',
        resourceType: 'proctoring_event',
        resourceId: eventId,
        details: {
          reviewStatus: parsed.data.reviewStatus,
          newTrustScore,
        },
        ipAddress: req.ip,
      });

      void syncProctoringAlertToSupabase(db, eventId);

      return res.json({
        eventId,
        reviewStatus: parsed.data.reviewStatus,
        trustScore: newTrustScore,
      });
    }
  );

  return router;
}
