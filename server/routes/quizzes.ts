import crypto from 'node:crypto';
import { Router } from 'express';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  createAuthMiddleware,
  requireRole,
  writeAuditLog,
  type AuthenticatedRequest,
} from '../security.ts';
import { generateQuizQuestions } from '../services/aiQuizService.ts';
import { syncQuizToSupabase } from '../services/supabaseService.ts';

const questionInputSchema = z.object({
  prompt: z.string().trim().min(5).max(1500),
  explanation: z.string().trim().max(2000).default(''),
  difficulty: z.enum(['easy', 'medium', 'hard']).default('medium'),
  topic: z.string().trim().max(120).default('General'),
  points: z.number().int().min(1).max(100).default(2),
  options: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(600),
        isCorrect: z.boolean(),
      })
    )
    .length(4)
    .refine((opts) => opts.filter((o) => o.isCorrect).length === 1, {
      message: 'Each question must have exactly one correct option.',
    }),
});

const quizPayloadSchema = z.object({
  title: z.string().trim().min(3).max(200),
  subject: z.string().trim().min(2).max(100),
  description: z.string().trim().max(2000).default(''),
  instructions: z.string().trim().max(3000).default(''),
  durationMinutes: z.number().int().min(5).max(360).default(30),
  maxAttempts: z.number().int().min(1).max(10).default(1),
  passPercentage: z.number().int().min(0).max(100).default(60),
  randomizeQuestions: z.boolean().default(false),
  randomizeOptions: z.boolean().default(false),
  proctoringEnabled: z.boolean().default(true),
  allowAlternativePath: z.boolean().default(true),
  releaseResultsImmediately: z.boolean().default(true),
  status: z.enum(['draft', 'published', 'archived']).default('draft'),
  scheduledStartAt: z.string().nullable().optional(),
  scheduledEndAt: z.string().nullable().optional(),
  sourceType: z.enum(['manual', 'gemini', 'fallback']).default('manual'),
  questions: z.array(questionInputSchema).min(1).max(100),
});

const generateQuizSchema = z.object({
  title: z.string().trim().min(2).max(200),
  subject: z.string().trim().min(2).max(100),
  sourceMaterial: z.string().trim().min(40, 'Provide at least 40 characters of educational notes.').max(25000),
  questionCount: z.number().int().min(1).max(15).default(5),
  difficulty: z.enum(['mixed', 'easy', 'medium', 'hard']).default('mixed'),
  preferOfflineFallback: z.boolean().optional(),
});

export function createQuizzesRouter(db: Database.Database): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.use(requireAuth);

  // AI Quiz Generator (Teacher / Admin only)
  router.post('/generate', requireRole('teacher', 'admin'), async (req: AuthenticatedRequest, res) => {
    const parsed = generateQuizSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid quiz generation parameters.',
      });
    }

    const result = await generateQuizQuestions(parsed.data);

    writeAuditLog(db, {
      actorId: req.auth!.sub,
      action: 'quiz.ai_generated',
      resourceType: 'quiz_generator',
      details: {
        subject: parsed.data.subject,
        requestedCount: parsed.data.questionCount,
        generatedCount: result.questions.length,
        source: result.source,
        modelUsed: result.modelUsed,
      },
      ipAddress: req.ip,
    });

    return res.json(result);
  });

  // List quizzes — role-aware! Students only see published quizzes (never answer keys or drafts).
  router.get('/', (req: AuthenticatedRequest, res) => {
    const role = req.auth!.role;
    const userId = req.auth!.sub;
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : undefined;
    const subjectFilter = typeof req.query.subject === 'string' ? req.query.subject : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (role === 'student') {
      clauses.push("q.status = 'published'");
    } else if (role === 'teacher') {
      clauses.push('q.teacher_id = ?');
      params.push(userId);
      if (statusFilter && ['draft', 'published', 'archived'].includes(statusFilter)) {
        clauses.push('q.status = ?');
        params.push(statusFilter);
      }
    } else if (statusFilter && ['draft', 'published', 'archived'].includes(statusFilter)) {
      clauses.push('q.status = ?');
      params.push(statusFilter);
    }

    if (subjectFilter && subjectFilter !== 'all') {
      clauses.push('q.subject = ?');
      params.push(subjectFilter);
    }
    if (search) {
      clauses.push('(q.title LIKE ? OR q.subject LIKE ? OR q.description LIKE ?)');
      const term = `%${search}%`;
      params.push(term, term, term);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

    const rows = db
      .prepare(
        `SELECT
           q.*,
           u.full_name AS teacher_name,
           (SELECT COUNT(*) FROM questions qs WHERE qs.quiz_id = q.id) AS question_count,
           (SELECT COALESCE(SUM(qs.points), 0) FROM questions qs WHERE qs.quiz_id = q.id) AS total_points,
           (SELECT COUNT(*) FROM exam_attempts ea WHERE ea.quiz_id = q.id AND ea.status = 'submitted') AS submission_count
         FROM quizzes q
         JOIN users u ON u.id = q.teacher_id
         ${whereSql}
         ORDER BY q.updated_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const nowMs = Date.now();

    const quizzes = rows.map((row) => {
      const startMs = row.scheduled_start_at ? new Date(String(row.scheduled_start_at)).getTime() : null;
      const endMs = row.scheduled_end_at ? new Date(String(row.scheduled_end_at)).getTime() : null;
      let availability: 'available' | 'upcoming' | 'closed' = 'available';
      if (startMs && nowMs < startMs) availability = 'upcoming';
      else if (endMs && nowMs > endMs) availability = 'closed';

      let studentMeta: Record<string, unknown> | undefined;
      if (role === 'student') {
        const attempts = db
          .prepare(
            `SELECT id, status, attempt_number, percentage, submitted_at, server_deadline_at
             FROM exam_attempts
             WHERE quiz_id = ? AND student_id = ?
             ORDER BY attempt_number DESC`
          )
          .all(row.id, userId) as Array<{
          id: string;
          status: string;
          attempt_number: number;
          percentage: number | null;
          submitted_at: string | null;
          server_deadline_at: string;
        }>;

        const inProgress = attempts.find((a) => a.status === 'in_progress') || null;
        const completed = attempts.filter((a) => a.status === 'submitted');
        const bestScore =
          completed.length > 0
            ? Math.max(...completed.map((a) => a.percentage ?? 0))
            : null;

        studentMeta = {
          attemptsUsed: attempts.length,
          completedAttempts: completed.length,
          inProgressAttemptId: inProgress?.id ?? null,
          bestPercentage: bestScore,
          latestAttemptId: completed[0]?.id ?? null,
          availability,
        };
      }

      return {
        id: row.id,
        teacherId: row.teacher_id,
        teacherName: row.teacher_name,
        title: row.title,
        subject: row.subject,
        description: row.description,
        instructions: row.instructions,
        durationMinutes: row.duration_minutes,
        maxAttempts: row.max_attempts,
        passPercentage: row.pass_percentage,
        randomizeQuestions: Boolean(row.randomize_questions),
        randomizeOptions: Boolean(row.randomize_options),
        proctoringEnabled: Boolean(row.proctoring_enabled),
        allowAlternativePath: Boolean(row.allow_alternative_path),
        releaseResultsImmediately: Boolean(row.release_results_immediately),
        status: row.status,
        scheduledStartAt: row.scheduled_start_at,
        scheduledEndAt: row.scheduled_end_at,
        sourceType: row.source_type,
        questionCount: row.question_count,
        totalPoints: row.total_points,
        submissionCount: row.submission_count,
        availability,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        ...(studentMeta ? { studentMeta } : {}),
      };
    });

    return res.json({ quizzes });
  });

  // Get single quiz detail. CRITICAL SECURITY: Students NEVER receive questions/answer keys via this endpoint.
  router.get('/:quizId', (req: AuthenticatedRequest, res) => {
    const { quizId } = req.params;
    const quiz = db
      .prepare(
        `SELECT q.*, u.full_name AS teacher_name,
                (SELECT COUNT(*) FROM questions qs WHERE qs.quiz_id = q.id) AS question_count,
                (SELECT COALESCE(SUM(qs.points), 0) FROM questions qs WHERE qs.quiz_id = q.id) AS total_points
         FROM quizzes q
         JOIN users u ON u.id = q.teacher_id
         WHERE q.id = ?`
      )
      .get(quizId) as Record<string, unknown> | undefined;

    if (!quiz) {
      return res.status(404).json({ error: 'Examination not found.' });
    }

    if (req.auth!.role === 'student') {
      if (quiz.status !== 'published') {
        return res.status(403).json({ error: 'This examination is not currently available.' });
      }
      const attempts = db
        .prepare(
          `SELECT id, attempt_number, status, percentage, submitted_at, server_deadline_at
           FROM exam_attempts
           WHERE quiz_id = ? AND student_id = ?
           ORDER BY attempt_number DESC`
        )
        .all(quizId, req.auth!.sub);

      return res.json({
        quiz: {
          id: quiz.id,
          teacherName: quiz.teacher_name,
          title: quiz.title,
          subject: quiz.subject,
          description: quiz.description,
          instructions: quiz.instructions,
          durationMinutes: quiz.duration_minutes,
          maxAttempts: quiz.max_attempts,
          passPercentage: quiz.pass_percentage,
          proctoringEnabled: Boolean(quiz.proctoring_enabled),
          allowAlternativePath: Boolean(quiz.allow_alternative_path),
          releaseResultsImmediately: Boolean(quiz.release_results_immediately),
          scheduledStartAt: quiz.scheduled_start_at,
          scheduledEndAt: quiz.scheduled_end_at,
          questionCount: quiz.question_count,
          totalPoints: quiz.total_points,
        },
        studentAttempts: attempts,
      });
    }

    // Teacher ownership check
    if (req.auth!.role === 'teacher' && quiz.teacher_id !== req.auth!.sub) {
      return res.status(403).json({ error: 'You do not have access to another educator’s examination.' });
    }

    const questions = db
      .prepare('SELECT * FROM questions WHERE quiz_id = ? ORDER BY position ASC')
      .all(quizId) as Array<Record<string, unknown>>;

    const fullQuestions = questions.map((q) => {
      const opts = db
        .prepare('SELECT id, label, text, is_correct, position FROM answer_options WHERE question_id = ? ORDER BY position ASC')
        .all(q.id) as Array<Record<string, unknown>>;
      return {
        id: q.id,
        position: q.position,
        prompt: q.prompt,
        explanation: q.explanation,
        difficulty: q.difficulty,
        topic: q.topic,
        points: q.points,
        options: opts.map((o) => ({
          id: o.id,
          label: o.label,
          text: o.text,
          isCorrect: Boolean(o.is_correct),
          position: o.position,
        })),
      };
    });

    return res.json({
      quiz: {
        id: quiz.id,
        teacherId: quiz.teacher_id,
        teacherName: quiz.teacher_name,
        title: quiz.title,
        subject: quiz.subject,
        description: quiz.description,
        instructions: quiz.instructions,
        durationMinutes: quiz.duration_minutes,
        maxAttempts: quiz.max_attempts,
        passPercentage: quiz.pass_percentage,
        randomizeQuestions: Boolean(quiz.randomize_questions),
        randomizeOptions: Boolean(quiz.randomize_options),
        proctoringEnabled: Boolean(quiz.proctoring_enabled),
        allowAlternativePath: Boolean(quiz.allow_alternative_path),
        releaseResultsImmediately: Boolean(quiz.release_results_immediately),
        status: quiz.status,
        scheduledStartAt: quiz.scheduled_start_at,
        scheduledEndAt: quiz.scheduled_end_at,
        sourceType: quiz.source_type,
        questions: fullQuestions,
      },
    });
  });

  // Create quiz (Teacher / Admin)
  router.post('/', requireRole('teacher', 'admin'), (req: AuthenticatedRequest, res) => {
    const parsed = quizPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid quiz payload.',
        issues: parsed.error.issues,
      });
    }

    const d = parsed.data;
    const now = new Date().toISOString();
    const quizId = crypto.randomUUID();
    const labels = ['A', 'B', 'C', 'D'];

    const createTx = db.transaction(() => {
      db.prepare(
        `INSERT INTO quizzes
         (id, institution_id, teacher_id, title, subject, description, instructions, duration_minutes, max_attempts, pass_percentage, randomize_questions, randomize_options, proctoring_enabled, allow_alternative_path, release_results_immediately, status, scheduled_start_at, scheduled_end_at, source_type, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        quizId,
        req.auth!.institutionId,
        req.auth!.sub,
        d.title,
        d.subject,
        d.description,
        d.instructions,
        d.durationMinutes,
        d.maxAttempts,
        d.passPercentage,
        d.randomizeQuestions ? 1 : 0,
        d.randomizeOptions ? 1 : 0,
        d.proctoringEnabled ? 1 : 0,
        d.allowAlternativePath ? 1 : 0,
        d.releaseResultsImmediately ? 1 : 0,
        d.status,
        d.scheduledStartAt ?? null,
        d.scheduledEndAt ?? null,
        d.sourceType,
        now,
        now
      );

      const insertQ = db.prepare(
        `INSERT INTO questions (id, quiz_id, position, prompt, explanation, difficulty, topic, points, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const insertO = db.prepare(
        `INSERT INTO answer_options (id, question_id, label, text, is_correct, position)
         VALUES (?, ?, ?, ?, ?, ?)`
      );

      d.questions.forEach((q, qIdx) => {
        const qId = crypto.randomUUID();
        insertQ.run(qId, quizId, qIdx + 1, q.prompt, q.explanation, q.difficulty, q.topic, q.points, now);
        q.options.forEach((opt, oIdx) => {
          insertO.run(crypto.randomUUID(), qId, labels[oIdx], opt.text, opt.isCorrect ? 1 : 0, oIdx);
        });
      });

      writeAuditLog(db, {
        actorId: req.auth!.sub,
        action: `quiz.created_${d.status}`,
        resourceType: 'quiz',
        resourceId: quizId,
        details: { title: d.title, subject: d.subject, questionCount: d.questions.length },
        ipAddress: req.ip,
      });
    });

    createTx();
    void syncQuizToSupabase(db, quizId);
    return res.status(201).json({ id: quizId, status: d.status });
  });

  // Update quiz metadata & questions (Owner Teacher or Admin)
  router.put('/:quizId', requireRole('teacher', 'admin'), (req: AuthenticatedRequest, res) => {
    const { quizId } = req.params;
    const existing = db.prepare('SELECT id, teacher_id FROM quizzes WHERE id = ?').get(quizId) as
      | { id: string; teacher_id: string }
      | undefined;

    if (!existing) {
      return res.status(404).json({ error: 'Quiz not found.' });
    }
    if (req.auth!.role === 'teacher' && existing.teacher_id !== req.auth!.sub) {
      return res.status(403).json({ error: 'You can only edit your own examinations.' });
    }

    const parsed = quizPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid quiz update payload.',
      });
    }

    const d = parsed.data;
    const now = new Date().toISOString();
    const labels = ['A', 'B', 'C', 'D'];

    const hasAttempts = (
      db.prepare('SELECT COUNT(*) as c FROM exam_attempts WHERE quiz_id = ?').get(quizId) as {
        c: number;
      }
    ).c > 0;

    const updateTx = db.transaction(() => {
      db.prepare(
        `UPDATE quizzes
         SET title = ?, subject = ?, description = ?, instructions = ?, duration_minutes = ?,
             max_attempts = ?, pass_percentage = ?, randomize_questions = ?, randomize_options = ?,
             proctoring_enabled = ?, allow_alternative_path = ?, release_results_immediately = ?,
             status = ?, scheduled_start_at = ?, scheduled_end_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        d.title,
        d.subject,
        d.description,
        d.instructions,
        d.durationMinutes,
        d.maxAttempts,
        d.passPercentage,
        d.randomizeQuestions ? 1 : 0,
        d.randomizeOptions ? 1 : 0,
        d.proctoringEnabled ? 1 : 0,
        d.allowAlternativePath ? 1 : 0,
        d.releaseResultsImmediately ? 1 : 0,
        d.status,
        d.scheduledStartAt ?? null,
        d.scheduledEndAt ?? null,
        now,
        quizId
      );

      // Only replace questions cleanly if no historical student attempts reference them
      if (!hasAttempts) {
        db.prepare('DELETE FROM questions WHERE quiz_id = ?').run(quizId);
        const insertQ = db.prepare(
          `INSERT INTO questions (id, quiz_id, position, prompt, explanation, difficulty, topic, points, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const insertO = db.prepare(
          `INSERT INTO answer_options (id, question_id, label, text, is_correct, position)
           VALUES (?, ?, ?, ?, ?, ?)`
        );
        d.questions.forEach((q, qIdx) => {
          const qId = crypto.randomUUID();
          insertQ.run(qId, quizId, qIdx + 1, q.prompt, q.explanation, q.difficulty, q.topic, q.points, now);
          q.options.forEach((opt, oIdx) => {
            insertO.run(crypto.randomUUID(), qId, labels[oIdx], opt.text, opt.isCorrect ? 1 : 0, oIdx);
          });
        });
      }

      writeAuditLog(db, {
        actorId: req.auth!.sub,
        action: 'quiz.updated',
        resourceType: 'quiz',
        resourceId: quizId,
        details: { status: d.status, questionsReplaced: !hasAttempts },
        ipAddress: req.ip,
      });
    });

    updateTx();
    void syncQuizToSupabase(db, quizId);
    return res.json({
      id: quizId,
      status: d.status,
      notice: hasAttempts
        ? 'Quiz settings updated. Existing question items were preserved to protect historical attempt integrity.'
        : 'Quiz updated successfully.',
    });
  });

  // Quick status transition (publish / archive / draft)
  router.patch('/:quizId/status', requireRole('teacher', 'admin'), (req: AuthenticatedRequest, res) => {
    const { quizId } = req.params;
    const schema = z.object({ status: z.enum(['draft', 'published', 'archived']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid status value.' });
    }

    const existing = db.prepare('SELECT id, teacher_id, title FROM quizzes WHERE id = ?').get(quizId) as
      | { id: string; teacher_id: string; title: string }
      | undefined;
    if (!existing) {
      return res.status(404).json({ error: 'Quiz not found.' });
    }
    if (req.auth!.role === 'teacher' && existing.teacher_id !== req.auth!.sub) {
      return res.status(403).json({ error: 'You can only manage your own examinations.' });
    }

    db.prepare('UPDATE quizzes SET status = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.status,
      new Date().toISOString(),
      quizId
    );

    writeAuditLog(db, {
      actorId: req.auth!.sub,
      action: `quiz.status_${parsed.data.status}`,
      resourceType: 'quiz',
      resourceId: quizId,
      details: { title: existing.title },
      ipAddress: req.ip,
    });

    void syncQuizToSupabase(db, quizId);
    return res.json({ id: quizId, status: parsed.data.status });
  });

  // Delete draft quiz only
  router.delete('/:quizId', requireRole('teacher', 'admin'), (req: AuthenticatedRequest, res) => {
    const { quizId } = req.params;
    const existing = db
      .prepare('SELECT id, teacher_id, status, title FROM quizzes WHERE id = ?')
      .get(quizId) as { id: string; teacher_id: string; status: string; title: string } | undefined;

    if (!existing) {
      return res.status(404).json({ error: 'Quiz not found.' });
    }
    if (req.auth!.role === 'teacher' && existing.teacher_id !== req.auth!.sub) {
      return res.status(403).json({ error: 'You can only delete your own draft examinations.' });
    }
    if (existing.status !== 'draft') {
      return res.status(400).json({
        error: 'Only draft examinations can be permanently deleted. Archive published examinations instead.',
      });
    }

    db.prepare('DELETE FROM quizzes WHERE id = ?').run(quizId);
    writeAuditLog(db, {
      actorId: req.auth!.sub,
      action: 'quiz.deleted',
      resourceType: 'quiz',
      resourceId: quizId,
      details: { title: existing.title },
      ipAddress: req.ip,
    });

    return res.json({ deleted: true });
  });

  return router;
}
