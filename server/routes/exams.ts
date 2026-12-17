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
import { syncAttemptToSupabase } from '../services/supabaseService.ts';

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const startExamSchema = z.object({
  proctoringConsentGiven: z.boolean().default(false),
  alternativePathUsed: z.boolean().default(false),
  cameraStatus: z.string().max(40).default('not_requested'),
});

const autosaveSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().min(1),
        selectedOptionId: z.string().nullable(),
        dictationNote: z.string().max(1500).optional(),
        markedForReview: z.boolean().default(false),
        clientUpdatedAt: z.number().int().min(0),
      })
    )
    .default([]),
  cameraStatus: z.string().max(40).optional(),
});

const submitExamSchema = z.object({
  idempotencyKey: z.string().trim().min(6).max(120).optional(),
  answers: z
    .array(
      z.object({
        questionId: z.string().min(1),
        selectedOptionId: z.string().nullable(),
        dictationNote: z.string().max(1500).optional(),
        markedForReview: z.boolean().default(false),
        clientUpdatedAt: z.number().int().min(0).default(0),
      })
    )
    .optional(),
});

const appealSchema = z.object({
  note: z.string().trim().min(10, 'Please explain your appeal or accommodation concern in at least 10 characters.').max(2000),
});

export function createExamsRouter(db: Database.Database): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.use(requireAuth);

  /**
   * Builds the student-safe examination payload (NEVER includes is_correct or explanation while in_progress).
   */
  function hydrateActiveAttempt(attemptId: string) {
    const attempt = db
      .prepare(
        `SELECT a.*, q.title, q.subject, q.instructions, q.duration_minutes,
                q.proctoring_enabled, q.allow_alternative_path, q.release_results_immediately,
                q.pass_percentage
         FROM exam_attempts a
         JOIN quizzes q ON q.id = a.quiz_id
         WHERE a.id = ?`
      )
      .get(attemptId) as Record<string, unknown> | undefined;

    if (!attempt) return null;

    const questionOrder: string[] = JSON.parse(String(attempt.question_order_json || '[]'));
    const optionOrderMap: Record<string, string[]> = JSON.parse(
      String(attempt.option_order_json || '{}')
    );

    const rawQuestions = db
      .prepare('SELECT id, position, prompt, difficulty, topic, points FROM questions WHERE quiz_id = ?')
      .all(attempt.quiz_id) as Array<Record<string, unknown>>;

    const questionMap = new Map(rawQuestions.map((q) => [String(q.id), q]));
    const orderedIds =
      questionOrder.length > 0 ? questionOrder : rawQuestions.map((q) => String(q.id));

    const savedAnswers = db
      .prepare(
        `SELECT question_id, selected_option_id, dictation_note, marked_for_review, client_updated_at, server_updated_at
         FROM student_answers WHERE attempt_id = ?`
      )
      .all(attemptId) as Array<Record<string, unknown>>;

    const answerMap = new Map(savedAnswers.map((a) => [String(a.question_id), a]));

    const questions = orderedIds
      .map((qId, idx) => {
        const q = questionMap.get(qId);
        if (!q) return null;
        // CRITICAL SECURITY: SELECT explicitly excludes is_correct!
        const rawOpts = db
          .prepare('SELECT id, label, text, position FROM answer_options WHERE question_id = ? ORDER BY position ASC')
          .all(qId) as Array<{ id: string; label: string; text: string; position: number }>;

        const optOrder = optionOrderMap[qId];
        const orderedOpts =
          optOrder && optOrder.length === rawOpts.length
            ? optOrder
                .map((oid) => rawOpts.find((o) => o.id === oid))
                .filter((o): o is { id: string; label: string; text: string; position: number } => Boolean(o))
            : rawOpts;

        const labels = ['A', 'B', 'C', 'D'];
        const ans = answerMap.get(qId);

        return {
          id: q.id,
          displayNumber: idx + 1,
          prompt: q.prompt,
          difficulty: q.difficulty,
          topic: q.topic,
          points: q.points,
          options: orderedOpts.map((o, oIdx) => ({
            id: o.id,
            displayLabel: labels[oIdx] || o.label,
            text: o.text,
          })),
          savedAnswer: ans
            ? {
                selectedOptionId: ans.selected_option_id,
                dictationNote: ans.dictation_note,
                markedForReview: Boolean(ans.marked_for_review),
                clientUpdatedAt: ans.client_updated_at,
                serverUpdatedAt: ans.server_updated_at,
              }
            : null,
        };
      })
      .filter(Boolean);

    const remainingSeconds = Math.max(
      0,
      Math.floor((new Date(String(attempt.server_deadline_at)).getTime() - Date.now()) / 1000)
    );

    return {
      attempt: {
        id: attempt.id,
        quizId: attempt.quiz_id,
        title: attempt.title,
        subject: attempt.subject,
        instructions: attempt.instructions,
        attemptNumber: attempt.attempt_number,
        status: attempt.status,
        startedAt: attempt.started_at,
        serverDeadlineAt: attempt.server_deadline_at,
        serverTimeNow: new Date().toISOString(),
        remainingSeconds,
        baseDurationMinutes: attempt.duration_minutes,
        extraTimeMinutes: attempt.extra_time_minutes,
        proctoringEnabled: Boolean(attempt.proctoring_enabled),
        proctoringConsentGiven: Boolean(attempt.proctoring_consent_given),
        alternativePathUsed: Boolean(attempt.alternative_path_used),
        cameraStatus: attempt.camera_status,
        lastHeartbeatAt: attempt.last_heartbeat_at,
        trustScore: attempt.trust_score,
      },
      questions,
    };
  }

  // Start or resume an examination attempt (Student only)
  router.post('/:quizId/start', requireRole('student'), (req: AuthenticatedRequest, res) => {
    const { quizId } = req.params;
    const parsed = startExamSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid exam launch parameters.' });
    }

    const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId) as
      | Record<string, unknown>
      | undefined;

    if (!quiz || quiz.status !== 'published') {
      return res.status(404).json({ error: 'This examination is not available.' });
    }

    const nowMs = Date.now();
    if (quiz.scheduled_start_at && nowMs < new Date(String(quiz.scheduled_start_at)).getTime()) {
      return res.status(403).json({
        error: `This examination has not opened yet. Scheduled start: ${quiz.scheduled_start_at}.`,
      });
    }
    if (quiz.scheduled_end_at && nowMs > new Date(String(quiz.scheduled_end_at)).getTime()) {
      return res.status(403).json({ error: 'The scheduled window for this examination has closed.' });
    }

    // Resume existing in-progress attempt if not expired
    const existingActive = db
      .prepare(
        `SELECT id, server_deadline_at FROM exam_attempts
         WHERE quiz_id = ? AND student_id = ? AND status = 'in_progress'
         ORDER BY started_at DESC LIMIT 1`
      )
      .get(quizId, req.auth!.sub) as { id: string; server_deadline_at: string } | undefined;

    if (existingActive) {
      if (new Date(existingActive.server_deadline_at).getTime() > nowMs) {
        return res.json(hydrateActiveAttempt(existingActive.id));
      }
      // Auto-grade expired attempt cleanly before checking max_attempts
      gradeAndFinalizeAttempt(db, existingActive.id, 'expired', req.ip);
    }

    // Check max_attempts
    const countRow = db
      .prepare('SELECT COUNT(*) as c FROM exam_attempts WHERE quiz_id = ? AND student_id = ?')
      .get(quizId, req.auth!.sub) as { c: number };

    if (countRow.c >= Number(quiz.max_attempts)) {
      return res.status(403).json({
        error: `You have reached the maximum allowed attempts (${quiz.max_attempts}) for this examination.`,
      });
    }

    // Enforce explicit proctoring consent or documented alternative path when proctoring is enabled
    if (Boolean(quiz.proctoring_enabled)) {
      if (!parsed.data.proctoringConsentGiven && !parsed.data.alternativePathUsed) {
        return res.status(400).json({
          error:
            'Explicit proctoring consent or selection of the documented alternative assessment path is required before starting.',
        });
      }
      if (parsed.data.alternativePathUsed && !Boolean(quiz.allow_alternative_path)) {
        return res.status(403).json({
          error: 'An alternative non-camera assessment path requires faculty enablement for this exam.',
        });
      }
    }

    // Apply approved server-side accessibility extra time accommodation
    const a11y = db
      .prepare('SELECT extra_time_percent FROM accessibility_profiles WHERE user_id = ?')
      .get(req.auth!.sub) as { extra_time_percent: number } | undefined;

    const baseMinutes = Number(quiz.duration_minutes);
    const extraPercent = a11y?.extra_time_percent ?? 0;
    const extraMinutes = Math.ceil((baseMinutes * extraPercent) / 100);
    const totalMinutes = baseMinutes + extraMinutes;

    const startedAt = new Date(nowMs).toISOString();
    const serverDeadlineAt = new Date(nowMs + totalMinutes * 60_000).toISOString();

    const questions = db
      .prepare('SELECT id, points FROM questions WHERE quiz_id = ? ORDER BY position ASC')
      .all(quizId) as Array<{ id: string; points: number }>;

    if (questions.length === 0) {
      return res.status(400).json({ error: 'This examination currently has no questions.' });
    }

    const orderedQuestions = Boolean(quiz.randomize_questions)
      ? shuffleArray(questions.map((q) => q.id))
      : questions.map((q) => q.id);

    const optionOrder: Record<string, string[]> = {};
    for (const q of questions) {
      const opts = db
        .prepare('SELECT id FROM answer_options WHERE question_id = ? ORDER BY position ASC')
        .all(q.id) as Array<{ id: string }>;
      optionOrder[q.id] = Boolean(quiz.randomize_options)
        ? shuffleArray(opts.map((o) => o.id))
        : opts.map((o) => o.id);
    }

    const totalPoints = questions.reduce((sum, q) => sum + q.points, 0);
    const attemptId = crypto.randomUUID();

    const startTx = db.transaction(() => {
      db.prepare(
        `INSERT INTO exam_attempts
         (id, quiz_id, student_id, attempt_number, status, started_at, server_deadline_at, extra_time_minutes, total_points, earned_points, trust_score, proctoring_consent_given, alternative_path_used, camera_status, last_heartbeat_at, question_order_json, option_order_json)
         VALUES (?, ?, ?, ?, 'in_progress', ?, ?, ?, ?, 0, 100, ?, ?, ?, ?, ?, ?)`
      ).run(
        attemptId,
        quizId,
        req.auth!.sub,
        countRow.c + 1,
        startedAt,
        serverDeadlineAt,
        extraMinutes,
        totalPoints,
        parsed.data.proctoringConsentGiven ? 1 : 0,
        parsed.data.alternativePathUsed ? 1 : 0,
        parsed.data.cameraStatus,
        startedAt,
        JSON.stringify(orderedQuestions),
        JSON.stringify(optionOrder)
      );

      if (Boolean(quiz.proctoring_enabled)) {
        db.prepare(
          `INSERT INTO proctoring_events
           (id, attempt_id, event_type, category, severity, description, trust_delta, metadata_json, review_status, created_at)
           VALUES (?, ?, ?, 'hardware_connectivity', 'info', ?, 0, ?, 'cleared', ?)`
        ).run(
          crypto.randomUUID(),
          attemptId,
          parsed.data.alternativePathUsed ? 'alternative_path_selected' : 'consent_recorded',
          parsed.data.alternativePathUsed
            ? 'Student selected the documented alternative non-camera assessment path (zero penalty).'
            : 'Student gave explicit informed consent for privacy-conscious proctoring.',
          JSON.stringify({ cameraStatus: parsed.data.cameraStatus }),
          startedAt
        );
      }

      writeAuditLog(db, {
        actorId: req.auth!.sub,
        action: 'exam.attempt_started',
        resourceType: 'exam_attempt',
        resourceId: attemptId,
        details: {
          quizId,
          attemptNumber: countRow.c + 1,
          extraMinutes,
          alternativePathUsed: parsed.data.alternativePathUsed,
        },
        ipAddress: req.ip,
      });
    });

    startTx();
    return res.status(201).json(hydrateActiveAttempt(attemptId));
  });

  // Crash recovery / resume active attempt (Owner Student only)
  router.get('/attempts/:attemptId', (req: AuthenticatedRequest, res) => {
    const { attemptId } = req.params;
    const row = db
      .prepare('SELECT id, student_id, status, server_deadline_at, quiz_id FROM exam_attempts WHERE id = ?')
      .get(attemptId) as
      | { id: string; student_id: string; status: string; server_deadline_at: string; quiz_id: string }
      | undefined;

    if (!row) {
      return res.status(404).json({ error: 'Examination attempt not found.' });
    }

    if (req.auth!.role === 'student' && row.student_id !== req.auth!.sub) {
      return res.status(403).json({ error: 'You cannot access another student’s examination attempt.' });
    }

    if (row.status === 'in_progress') {
      if (new Date(row.server_deadline_at).getTime() < Date.now()) {
        gradeAndFinalizeAttempt(db, row.id, 'expired', req.ip);
        return res.json(buildAttemptResultPayload(db, row.id, req.auth!.role));
      }
      return res.json(hydrateActiveAttempt(row.id));
    }

    return res.json(buildAttemptResultPayload(db, row.id, req.auth!.role));
  });

  // Heartbeat + Autosave answers (conflict-safe: newer clientUpdatedAt wins, never overwrites newer state)
  router.put('/attempts/:attemptId/autosave', requireRole('student'), (req: AuthenticatedRequest, res) => {
    const { attemptId } = req.params;
    const parsed = autosaveSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid autosave payload.' });
    }

    const attempt = db
      .prepare('SELECT id, student_id, quiz_id, status, server_deadline_at FROM exam_attempts WHERE id = ?')
      .get(attemptId) as
      | { id: string; student_id: string; quiz_id: string; status: string; server_deadline_at: string }
      | undefined;

    if (!attempt) {
      return res.status(404).json({ error: 'Attempt not found.' });
    }
    if (attempt.student_id !== req.auth!.sub) {
      return res.status(403).json({ error: 'Ownership validation failed.' });
    }
    if (attempt.status !== 'in_progress') {
      return res.status(409).json({ error: 'This examination has already been submitted.' });
    }

    const nowMs = Date.now();
    const deadlineMs = new Date(attempt.server_deadline_at).getTime();
    if (nowMs > deadlineMs + 15_000) {
      gradeAndFinalizeAttempt(db, attemptId, 'expired', req.ip);
      return res.status(410).json({
        error: 'Examination time has expired on the server. Your saved answers were automatically finalized.',
        expired: true,
      });
    }

    const nowIso = new Date(nowMs).toISOString();
    let savedCount = 0;

    const saveTx = db.transaction(() => {
      for (const ans of parsed.data.answers) {
        // Verify question belongs to this quiz
        const qValid = db
          .prepare('SELECT id FROM questions WHERE id = ? AND quiz_id = ?')
          .get(ans.questionId, attempt.quiz_id);
        if (!qValid) continue;

        // Verify selected option belongs to this question
        if (ans.selectedOptionId) {
          const oValid = db
            .prepare('SELECT id FROM answer_options WHERE id = ? AND question_id = ?')
            .get(ans.selectedOptionId, ans.questionId);
          if (!oValid) continue;
        }

        const existing = db
          .prepare('SELECT id, client_updated_at FROM student_answers WHERE attempt_id = ? AND question_id = ?')
          .get(attemptId, ans.questionId) as { id: string; client_updated_at: number } | undefined;

        if (!existing) {
          db.prepare(
            `INSERT INTO student_answers
             (id, attempt_id, question_id, selected_option_id, dictation_note, marked_for_review, client_updated_at, server_updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            crypto.randomUUID(),
            attemptId,
            ans.questionId,
            ans.selectedOptionId,
            ans.dictationNote ?? '',
            ans.markedForReview ? 1 : 0,
            ans.clientUpdatedAt,
            nowIso
          );
          savedCount++;
        } else if (ans.clientUpdatedAt >= existing.client_updated_at) {
          db.prepare(
            `UPDATE student_answers
             SET selected_option_id = ?, dictation_note = ?, marked_for_review = ?, client_updated_at = ?, server_updated_at = ?
             WHERE id = ?`
          ).run(
            ans.selectedOptionId,
            ans.dictationNote ?? '',
            ans.markedForReview ? 1 : 0,
            ans.clientUpdatedAt,
            nowIso,
            existing.id
          );
          savedCount++;
        }
      }

      db.prepare(
        'UPDATE exam_attempts SET last_heartbeat_at = ?, camera_status = COALESCE(?, camera_status) WHERE id = ?'
      ).run(nowIso, parsed.data.cameraStatus ?? null, attemptId);
    });

    saveTx();

    return res.json({
      syncedAt: nowIso,
      savedCount,
      remainingSeconds: Math.max(0, Math.floor((deadlineMs - Date.now()) / 1000)),
    });
  });

  // Submit examination (Atomic, Idempotent, Server-side deadline & grading)
  router.post('/attempts/:attemptId/submit', requireRole('student'), (req: AuthenticatedRequest, res) => {
    const { attemptId } = req.params;
    const parsed = submitExamSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid submission payload.' });
    }

    const attempt = db
      .prepare('SELECT id, student_id, quiz_id, status, server_deadline_at, submission_idempotency_key FROM exam_attempts WHERE id = ?')
      .get(attemptId) as
      | {
          id: string;
          student_id: string;
          quiz_id: string;
          status: string;
          server_deadline_at: string;
          submission_idempotency_key: string | null;
        }
      | undefined;

    if (!attempt) {
      return res.status(404).json({ error: 'Attempt not found.' });
    }
    if (attempt.student_id !== req.auth!.sub) {
      return res.status(403).json({ error: 'You cannot submit another student’s examination.' });
    }

    // Idempotent duplicate submission handling
    if (attempt.status !== 'in_progress') {
      if (
        parsed.data.idempotencyKey &&
        attempt.submission_idempotency_key === parsed.data.idempotencyKey
      ) {
        return res.json(buildAttemptResultPayload(db, attemptId, 'student'));
      }
      return res.status(409).json({
        error: 'This examination attempt has already been submitted.',
        result: buildAttemptResultPayload(db, attemptId, 'student'),
      });
    }

    // Server-side deadline verification (15s network grace window)
    const nowMs = Date.now();
    const deadlineMs = new Date(attempt.server_deadline_at).getTime();
    const isLate = nowMs > deadlineMs + 15_000;

    // Persist any final answers bundled in the submit call if within grace period
    if (!isLate && parsed.data.answers && parsed.data.answers.length > 0) {
      const nowIso = new Date(nowMs).toISOString();
      const upsertTx = db.transaction(() => {
        for (const ans of parsed.data.answers!) {
          const qValid = db
            .prepare('SELECT id FROM questions WHERE id = ? AND quiz_id = ?')
            .get(ans.questionId, attempt.quiz_id);
          if (!qValid) continue;
          if (ans.selectedOptionId) {
            const oValid = db
              .prepare('SELECT id FROM answer_options WHERE id = ? AND question_id = ?')
              .get(ans.selectedOptionId, ans.questionId);
            if (!oValid) continue;
          }
          const existing = db
            .prepare('SELECT id FROM student_answers WHERE attempt_id = ? AND question_id = ?')
            .get(attemptId, ans.questionId) as { id: string } | undefined;
          if (!existing) {
            db.prepare(
              `INSERT INTO student_answers
               (id, attempt_id, question_id, selected_option_id, dictation_note, marked_for_review, client_updated_at, server_updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              crypto.randomUUID(),
              attemptId,
              ans.questionId,
              ans.selectedOptionId,
              ans.dictationNote ?? '',
              ans.markedForReview ? 1 : 0,
              ans.clientUpdatedAt,
              nowIso
            );
          } else {
            db.prepare(
              `UPDATE student_answers
               SET selected_option_id = ?, dictation_note = ?, marked_for_review = ?, server_updated_at = ?
               WHERE id = ?`
            ).run(
              ans.selectedOptionId,
              ans.dictationNote ?? '',
              ans.markedForReview ? 1 : 0,
              nowIso,
              existing.id
            );
          }
        }
      });
      upsertTx();
    }

    if (isLate) {
      gradeAndFinalizeAttempt(db, attemptId, 'expired', req.ip, parsed.data.idempotencyKey);
      return res.status(410).json({
        error:
          'Server deadline exceeded. Late changes were rejected and your previously autosaved answers were graded.',
        result: buildAttemptResultPayload(db, attemptId, 'student'),
      });
    }

    gradeAndFinalizeAttempt(db, attemptId, 'submitted', req.ip, parsed.data.idempotencyKey);
    return res.json(buildAttemptResultPayload(db, attemptId, 'student'));
  });

  // Student integrity/proctoring appeal submission
  router.post('/attempts/:attemptId/appeal', requireRole('student'), (req: AuthenticatedRequest, res) => {
    const { attemptId } = req.params;
    const parsed = appealSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid appeal.' });
    }

    const attempt = db
      .prepare(
        `SELECT a.id, a.student_id, q.teacher_id, q.title
         FROM exam_attempts a
         JOIN quizzes q ON q.id = a.quiz_id
         WHERE a.id = ?`
      )
      .get(attemptId) as
      | { id: string; student_id: string; teacher_id: string; title: string }
      | undefined;

    if (!attempt || attempt.student_id !== req.auth!.sub) {
      return res.status(404).json({ error: 'Examination attempt not found.' });
    }

    db.prepare(
      `UPDATE exam_attempts SET student_appeal_note = ?, student_appeal_status = 'pending' WHERE id = ?`
    ).run(parsed.data.note, attemptId);

    createNotification(db, {
      userId: attempt.teacher_id,
      title: 'Student Integrity Appeal Submitted',
      body: `A student submitted a human-review appeal for "${attempt.title}".`,
      category: 'proctoring',
    });

    writeAuditLog(db, {
      actorId: req.auth!.sub,
      action: 'exam.appeal_submitted',
      resourceType: 'exam_attempt',
      resourceId: attemptId,
      ipAddress: req.ip,
    });

    return res.json({ status: 'pending', message: 'Your appeal has been routed for human faculty review.' });
  });

  return router;
}

/**
 * Atomic server-side grading transaction. Never trusts client marks.
 */
export function gradeAndFinalizeAttempt(
  db: Database.Database,
  attemptId: string,
  finalStatus: 'submitted' | 'expired',
  ipAddress?: string,
  idempotencyKey?: string
): void {
  const tx = db.transaction(() => {
    const attempt = db
      .prepare(
        `SELECT a.*, q.title AS quiz_title, q.pass_percentage
         FROM exam_attempts a
         JOIN quizzes q ON q.id = a.quiz_id
         WHERE a.id = ?`
      )
      .get(attemptId) as Record<string, unknown> | undefined;

    if (!attempt || attempt.status !== 'in_progress') return;

    const questions = db
      .prepare('SELECT id, points FROM questions WHERE quiz_id = ?')
      .all(attempt.quiz_id) as Array<{ id: string; points: number }>;

    const correctOptions = db
      .prepare(
        `SELECT ao.question_id, ao.id AS option_id
         FROM answer_options ao
         JOIN questions q ON q.id = ao.question_id
         WHERE q.quiz_id = ? AND ao.is_correct = 1`
      )
      .all(attempt.quiz_id) as Array<{ question_id: string; option_id: string }>;

    const correctMap = new Map(correctOptions.map((c) => [c.question_id, c.option_id]));

    let totalPoints = 0;
    let earnedPoints = 0;

    for (const q of questions) {
      totalPoints += q.points;
      const ans = db
        .prepare('SELECT id, selected_option_id FROM student_answers WHERE attempt_id = ? AND question_id = ?')
        .get(attemptId, q.id) as { id: string; selected_option_id: string | null } | undefined;

      if (ans) {
        const isCorrect = ans.selected_option_id !== null && ans.selected_option_id === correctMap.get(q.id);
        const awarded = isCorrect ? q.points : 0;
        earnedPoints += awarded;
        db.prepare('UPDATE student_answers SET is_correct = ?, points_awarded = ? WHERE id = ?').run(
          isCorrect ? 1 : 0,
          awarded,
          ans.id
        );
      }
    }

    const percentage = totalPoints > 0 ? Number(((earnedPoints / totalPoints) * 100).toFixed(2)) : 0;
    const nowIso = new Date().toISOString();
    const durationSeconds = Math.max(
      1,
      Math.floor((Date.now() - new Date(String(attempt.started_at)).getTime()) / 1000)
    );

    // Submitted and expired both count as graded/completed records in status='submitted' or 'expired'
    db.prepare(
      `UPDATE exam_attempts
       SET status = ?, submitted_at = ?, duration_seconds = ?, total_points = ?, earned_points = ?,
           percentage = ?, submission_idempotency_key = COALESCE(?, submission_idempotency_key)
       WHERE id = ?`
    ).run(
      finalStatus === 'expired' ? 'submitted' : 'submitted',
      nowIso,
      durationSeconds,
      totalPoints,
      earnedPoints,
      percentage,
      idempotencyKey ?? null,
      attemptId
    );

    createNotification(db, {
      userId: String(attempt.student_id),
      title: `Examination Graded: ${attempt.quiz_title}`,
      body: `You scored ${earnedPoints}/${totalPoints} (${percentage}%). Review feedback and integrity details in your dashboard.`,
      category: 'result',
    });

    writeAuditLog(db, {
      actorId: String(attempt.student_id),
      action: finalStatus === 'expired' ? 'exam.auto_submitted_expired' : 'exam.submitted',
      resourceType: 'exam_attempt',
      resourceId: attemptId,
      details: { earnedPoints, totalPoints, percentage },
      ipAddress,
    });
  });

  tx();
  void syncAttemptToSupabase(db, attemptId);
}

function buildAttemptResultPayload(
  db: Database.Database,
  attemptId: string,
  viewerRole: 'student' | 'teacher' | 'admin'
) {
  const attempt = db
    .prepare(
      `SELECT a.*, q.title, q.subject, q.pass_percentage, q.release_results_immediately,
              u.full_name AS student_name, u.email AS student_email
       FROM exam_attempts a
       JOIN quizzes q ON q.id = a.quiz_id
       JOIN users u ON u.id = a.student_id
       WHERE a.id = ?`
    )
    .get(attemptId) as Record<string, unknown>;

  const showDetailedAnswers = viewerRole !== 'student' || Boolean(attempt.release_results_immediately);

  const proctoringEvents = db
    .prepare(
      `SELECT id, event_type, category, severity, description, trust_delta, review_status, review_note, created_at
       FROM proctoring_events
       WHERE attempt_id = ?
       ORDER BY created_at ASC`
    )
    .all(attemptId);

  let questionReview: Array<Record<string, unknown>> = [];
  if (showDetailedAnswers) {
    const questions = db
      .prepare('SELECT id, position, prompt, explanation, difficulty, topic, points FROM questions WHERE quiz_id = ? ORDER BY position ASC')
      .all(attempt.quiz_id) as Array<Record<string, unknown>>;

    questionReview = questions.map((q) => {
      const options = db
        .prepare('SELECT id, label, text, is_correct FROM answer_options WHERE question_id = ? ORDER BY position ASC')
        .all(q.id) as Array<Record<string, unknown>>;

      const studentAns = db
        .prepare('SELECT selected_option_id, dictation_note, is_correct, points_awarded FROM student_answers WHERE attempt_id = ? AND question_id = ?')
        .get(attemptId, q.id) as Record<string, unknown> | undefined;

      return {
        id: q.id,
        position: q.position,
        prompt: q.prompt,
        explanation: q.explanation,
        difficulty: q.difficulty,
        topic: q.topic,
        points: q.points,
        selectedOptionId: studentAns?.selected_option_id ?? null,
        dictationNote: studentAns?.dictation_note ?? '',
        isCorrect: Boolean(studentAns?.is_correct),
        pointsAwarded: studentAns?.points_awarded ?? 0,
        options: options.map((o) => ({
          id: o.id,
          label: o.label,
          text: o.text,
          isCorrect: Boolean(o.is_correct),
        })),
      };
    });
  }

  return {
    attempt: {
      id: attempt.id,
      quizId: attempt.quiz_id,
      title: attempt.title,
      subject: attempt.subject,
      studentName: attempt.student_name,
      studentEmail: attempt.student_email,
      attemptNumber: attempt.attempt_number,
      status: attempt.status,
      startedAt: attempt.started_at,
      submittedAt: attempt.submitted_at,
      durationSeconds: attempt.duration_seconds,
      extraTimeMinutes: attempt.extra_time_minutes,
      totalPoints: attempt.total_points,
      earnedPoints: showDetailedAnswers ? attempt.earned_points : null,
      percentage: showDetailedAnswers ? attempt.percentage : null,
      passPercentage: attempt.pass_percentage,
      passed: showDetailedAnswers
        ? Number(attempt.percentage ?? 0) >= Number(attempt.pass_percentage)
        : null,
      resultsReleased: showDetailedAnswers,
      trustScore: attempt.trust_score,
      alternativePathUsed: Boolean(attempt.alternative_path_used),
      studentAppealNote: attempt.student_appeal_note,
      studentAppealStatus: attempt.student_appeal_status,
    },
    proctoringEvents,
    questionReview,
  };
}
