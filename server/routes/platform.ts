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
import {
  buildAnalyticsCsv,
  getStudentAnalytics,
  getTeacherAnalytics,
  getTeacherStudentRoster,
} from '../services/analyticsService.ts';
import {
  checkSupabaseStatus,
  syncAllRecordsToSupabase,
  syncUserProfileToSupabase,
} from '../services/supabaseService.ts';

const accessibilityUpdateSchema = z.object({
  fontSize: z.enum(['sm', 'md', 'lg', 'xl']),
  dyslexiaFont: z.boolean(),
  highContrast: z.boolean(),
  reducedMotion: z.boolean(),
  ttsEnabled: z.boolean(),
  ttsRate: z.number().min(0.6).max(1.8),
  sttEnabled: z.boolean(),
  extraTimePercent: z.number().int().min(0).max(100),
  keyboardHints: z.boolean(),
  accommodationNote: z.string().max(600).default(''),
});

export function createAnalyticsRouter(db: Database.Database): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  router.use(requireAuth);

  router.get('/student', requireRole('student'), (req: AuthenticatedRequest, res) => {
    const data = getStudentAnalytics(db, req.auth!.sub);
    return res.json(data);
  });

  router.get('/teacher', requireRole('teacher', 'admin'), (req: AuthenticatedRequest, res) => {
    const subject = typeof req.query.subject === 'string' ? req.query.subject : undefined;
    const quizId = typeof req.query.quizId === 'string' ? req.query.quizId : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;

    const data = getTeacherAnalytics(
      db,
      req.auth!.sub,
      req.auth!.role as 'teacher' | 'admin',
      { subject, quizId, search }
    );
    return res.json(data);
  });

  router.get('/export/csv', requireRole('teacher', 'admin'), (req: AuthenticatedRequest, res) => {
    const subject = typeof req.query.subject === 'string' ? req.query.subject : undefined;
    const quizId = typeof req.query.quizId === 'string' ? req.query.quizId : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;

    const data = getTeacherAnalytics(
      db,
      req.auth!.sub,
      req.auth!.role as 'teacher' | 'admin',
      { subject, quizId, search }
    );
    const csv = buildAnalyticsCsv(data.attempts);

    writeAuditLog(db, {
      actorId: req.auth!.sub,
      action: 'analytics.csv_exported',
      resourceType: 'analytics',
      details: { rowCount: data.attempts.length, subject, quizId },
      ipAddress: req.ip,
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="accessiquiz-analytics-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    return res.send(csv);
  });

  router.get('/teacher/students', requireRole('teacher', 'admin'), (req: AuthenticatedRequest, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const department = typeof req.query.department === 'string' ? req.query.department : undefined;
    const data = getTeacherStudentRoster(db, { search, department });
    return res.json(data);
  });

  router.get('/teacher/supabase-status', requireRole('teacher', 'admin'), async (_req, res) => {
    const status = await checkSupabaseStatus();
    return res.json({ supabase: status });
  });

  router.post('/teacher/supabase-sync', requireRole('teacher', 'admin'), async (req: AuthenticatedRequest, res) => {
    const result = await syncAllRecordsToSupabase(db);
    writeAuditLog(db, {
      actorId: req.auth!.sub,
      action: 'supabase.manual_sync',
      resourceType: 'supabase',
      details: result,
      ipAddress: req.ip,
    });
    return res.status(result.ok ? 200 : 503).json(result);
  });

  return router;
}

export function createAccessibilityRouter(db: Database.Database): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  router.use(requireAuth);

  router.get('/preferences', (req: AuthenticatedRequest, res) => {
    const row = db
      .prepare('SELECT * FROM accessibility_profiles WHERE user_id = ?')
      .get(req.auth!.sub) as Record<string, unknown> | undefined;

    if (!row) {
      return res.json({
        preferences: {
          fontSize: 'md',
          dyslexiaFont: false,
          highContrast: false,
          reducedMotion: false,
          ttsEnabled: true,
          ttsRate: 1.0,
          sttEnabled: true,
          extraTimePercent: 0,
          keyboardHints: true,
          accommodationNote: '',
        },
      });
    }

    return res.json({
      preferences: {
        fontSize: row.font_size,
        dyslexiaFont: Boolean(row.dyslexia_font),
        highContrast: Boolean(row.high_contrast),
        reducedMotion: Boolean(row.reduced_motion),
        ttsEnabled: Boolean(row.tts_enabled),
        ttsRate: Number(row.tts_rate),
        sttEnabled: Boolean(row.stt_enabled),
        extraTimePercent: Number(row.extra_time_percent),
        keyboardHints: Boolean(row.keyboard_hints),
        accommodationNote: row.accommodation_note,
      },
    });
  });

  router.put('/preferences', (req: AuthenticatedRequest, res) => {
    const parsed = accessibilityUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid accessibility preference settings.' });
    }
    const p = parsed.data;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO accessibility_profiles
       (user_id, font_size, dyslexia_font, high_contrast, reduced_motion, tts_enabled, tts_rate, stt_enabled, extra_time_percent, keyboard_hints, accommodation_note, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         font_size = excluded.font_size,
         dyslexia_font = excluded.dyslexia_font,
         high_contrast = excluded.high_contrast,
         reduced_motion = excluded.reduced_motion,
         tts_enabled = excluded.tts_enabled,
         tts_rate = excluded.tts_rate,
         stt_enabled = excluded.stt_enabled,
         extra_time_percent = excluded.extra_time_percent,
         keyboard_hints = excluded.keyboard_hints,
         accommodation_note = excluded.accommodation_note,
         updated_at = excluded.updated_at`
    ).run(
      req.auth!.sub,
      p.fontSize,
      p.dyslexiaFont ? 1 : 0,
      p.highContrast ? 1 : 0,
      p.reducedMotion ? 1 : 0,
      p.ttsEnabled ? 1 : 0,
      p.ttsRate,
      p.sttEnabled ? 1 : 0,
      p.extraTimePercent,
      p.keyboardHints ? 1 : 0,
      p.accommodationNote,
      now
    );

    writeAuditLog(db, {
      actorId: req.auth!.sub,
      action: 'accessibility.preferences_updated',
      resourceType: 'accessibility_profile',
      resourceId: req.auth!.sub,
      details: {
        fontSize: p.fontSize,
        dyslexiaFont: p.dyslexiaFont,
        highContrast: p.highContrast,
        extraTimePercent: p.extraTimePercent,
      },
      ipAddress: req.ip,
    });

    void syncUserProfileToSupabase(db, req.auth!.sub);
    return res.json({ preferences: p });
  });

  return router;
}

export function createNotificationsRouter(db: Database.Database): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  router.use(requireAuth);

  router.get('/', (req: AuthenticatedRequest, res) => {
    const notifications = db
      .prepare(
        `SELECT id, title, body, category, is_read, created_at
         FROM notifications
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT 50`
      )
      .all(req.auth!.sub) as Array<Record<string, unknown>>;

    return res.json({
      notifications: notifications.map((n) => ({
        id: n.id,
        title: n.title,
        body: n.body,
        category: n.category,
        isRead: Boolean(n.is_read),
        createdAt: n.created_at,
      })),
    });
  });

  router.patch('/:id/read', (req: AuthenticatedRequest, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
      req.params.id,
      req.auth!.sub
    );
    return res.json({ read: true });
  });

  router.post('/read-all', (req: AuthenticatedRequest, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.auth!.sub);
    return res.json({ readAll: true });
  });

  return router;
}

export function createAdminRouter(db: Database.Database): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // Strictly enforce Administrator RBAC on every route in this router
  router.use(requireAuth, requireRole('admin'));

  router.get('/overview', (_req: AuthenticatedRequest, res) => {
    const counts = {
      totalStudents: (
        db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'student'").get() as { c: number }
      ).c,
      totalTeachers: (
        db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'teacher'").get() as { c: number }
      ).c,
      totalAdmins: (
        db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }
      ).c,
      activeUsers: (
        db.prepare('SELECT COUNT(*) as c FROM users WHERE is_active = 1').get() as { c: number }
      ).c,
      totalQuizzes: (db.prepare('SELECT COUNT(*) as c FROM quizzes').get() as { c: number }).c,
      publishedQuizzes: (
        db.prepare("SELECT COUNT(*) as c FROM quizzes WHERE status = 'published'").get() as {
          c: number;
        }
      ).c,
      totalAttempts: (db.prepare('SELECT COUNT(*) as c FROM exam_attempts').get() as { c: number })
        .c,
      submittedAttempts: (
        db.prepare("SELECT COUNT(*) as c FROM exam_attempts WHERE status = 'submitted'").get() as {
          c: number;
        }
      ).c,
      activeInvitations: (
        db
          .prepare(
            "SELECT COUNT(*) as c FROM teacher_invitations WHERE revoked = 0 AND used_at IS NULL AND expires_at > datetime('now')"
          )
          .get() as { c: number }
      ).c,
      accommodatedStudents: (
        db
          .prepare(
            `SELECT COUNT(*) as c FROM accessibility_profiles ap
             JOIN users u ON u.id = ap.user_id
             WHERE u.role = 'student' AND (ap.extra_time_percent > 0 OR ap.dyslexia_font = 1 OR ap.high_contrast = 1)`
          )
          .get() as { c: number }
      ).c,
    };

    const institution = db.prepare('SELECT id, name, domain, created_at FROM institutions LIMIT 1').get();
    const recentLogs = db
      .prepare(
        `SELECT l.id, l.action, l.resource_type, l.resource_id, l.details_json, l.created_at,
                u.full_name AS actor_name, u.email AS actor_email, u.role AS actor_role
         FROM audit_logs l
         LEFT JOIN users u ON u.id = l.actor_id
         ORDER BY l.created_at DESC
         LIMIT 15`
      )
      .all();

    return res.json({
      institution,
      counts,
      recentLogs,
      systemConfig: {
        aiConfigured: Boolean(
          process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
        ),
        aiModel: process.env.GEMINI_MODEL || 'gemini-4-hydrogen',
        databaseEngine: 'SQLite (WAL) / PostgreSQL-ready Schema',
        nodeVersion: process.version,
      },
    });
  });

  router.get('/users', (req: AuthenticatedRequest, res) => {
    const roleFilter = typeof req.query.role === 'string' ? req.query.role : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (roleFilter && ['student', 'teacher', 'admin'].includes(roleFilter)) {
      clauses.push('u.role = ?');
      params.push(roleFilter);
    }
    if (search) {
      clauses.push('(u.full_name LIKE ? OR u.email LIKE ? OR u.department LIKE ?)');
      const term = `%${search}%`;
      params.push(term, term, term);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

    const users = db
      .prepare(
        `SELECT u.id, u.email, u.full_name, u.role, u.is_active, u.department, u.student_id_number, u.created_at,
                ap.extra_time_percent, ap.dyslexia_font, ap.high_contrast
         FROM users u
         LEFT JOIN accessibility_profiles ap ON ap.user_id = u.id
         ${whereSql}
         ORDER BY u.created_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    return res.json({
      users: users.map((u) => ({
        id: u.id,
        email: u.email,
        fullName: u.full_name,
        role: u.role,
        isActive: Boolean(u.is_active),
        department: u.department,
        studentIdNumber: u.student_id_number,
        extraTimePercent: u.extra_time_percent ?? 0,
        dyslexiaFont: Boolean(u.dyslexia_font),
        highContrast: Boolean(u.high_contrast),
        createdAt: u.created_at,
      })),
    });
  });

  router.patch('/users/:userId', (req: AuthenticatedRequest, res) => {
    const { userId } = req.params;
    const schema = z.object({
      isActive: z.boolean().optional(),
      role: z.enum(['student', 'teacher', 'admin']).optional(),
      extraTimePercent: z.number().int().min(0).max(100).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid user management update.' });
    }

    if (userId === req.auth!.sub) {
      if (parsed.data.isActive === false || (parsed.data.role && parsed.data.role !== 'admin')) {
        return res
          .status(400)
          .json({ error: 'Administrators cannot deactivate or demote their own active session.' });
      }
    }

    const existing = db.prepare('SELECT id, email, role, is_active FROM users WHERE id = ?').get(userId) as
      | { id: string; email: string; role: string; is_active: number }
      | undefined;
    if (!existing) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      if (parsed.data.isActive !== undefined) {
        db.prepare('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?').run(
          parsed.data.isActive ? 1 : 0,
          now,
          userId
        );
      }
      if (parsed.data.role !== undefined) {
        db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(
          parsed.data.role,
          now,
          userId
        );
      }
      if (parsed.data.extraTimePercent !== undefined) {
        db.prepare(
          `INSERT INTO accessibility_profiles (user_id, extra_time_percent, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET extra_time_percent = excluded.extra_time_percent, updated_at = excluded.updated_at`
        ).run(userId, parsed.data.extraTimePercent, now);
      }

      writeAuditLog(db, {
        actorId: req.auth!.sub,
        action: 'admin.user_updated',
        resourceType: 'user',
        resourceId: userId,
        details: parsed.data,
        ipAddress: req.ip,
      });
    });
    tx();
    void syncUserProfileToSupabase(db, userId);

    return res.json({ updated: true });
  });

  // Teacher Invitations Management
  router.get('/invitations', (_req: AuthenticatedRequest, res) => {
    const invitations = db
      .prepare(
        `SELECT ti.*, creator.full_name AS created_by_name, recipient.full_name AS used_by_name
         FROM teacher_invitations ti
         LEFT JOIN users creator ON creator.id = ti.created_by
         LEFT JOIN users recipient ON recipient.id = ti.used_by
         ORDER BY ti.created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    return res.json({
      invitations: invitations.map((i) => ({
        id: i.id,
        code: i.code,
        email: i.email,
        department: i.department,
        createdByName: i.created_by_name,
        usedByName: i.used_by_name,
        expiresAt: i.expires_at,
        usedAt: i.used_at,
        revoked: Boolean(i.revoked),
        createdAt: i.created_at,
      })),
    });
  });

  router.post('/invitations', (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      email: z.string().trim().email().nullable().optional(),
      department: z.string().trim().min(2).max(100).default('Faculty'),
      expiresInDays: z.number().int().min(1).max(90).default(14),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid invitation parameters.' });
    }

    const code = `FAC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const id = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + parsed.data.expiresInDays * 86400_000
    ).toISOString();

    db.prepare(
      `INSERT INTO teacher_invitations (id, institution_id, code, email, department, created_by, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.auth!.institutionId,
      code,
      parsed.data.email ? parsed.data.email.toLowerCase() : null,
      parsed.data.department,
      req.auth!.sub,
      expiresAt,
      now.toISOString()
    );

    writeAuditLog(db, {
      actorId: req.auth!.sub,
      action: 'admin.invitation_created',
      resourceType: 'teacher_invitation',
      resourceId: id,
      details: { department: parsed.data.department, restrictedEmail: parsed.data.email ?? null },
      ipAddress: req.ip,
    });

    return res.status(201).json({
      invitation: {
        id,
        code,
        email: parsed.data.email ?? null,
        department: parsed.data.department,
        expiresAt,
        revoked: false,
      },
    });
  });

  router.patch('/invitations/:id/revoke', (req: AuthenticatedRequest, res) => {
    db.prepare('UPDATE teacher_invitations SET revoked = 1 WHERE id = ?').run(req.params.id);
    writeAuditLog(db, {
      actorId: req.auth!.sub,
      action: 'admin.invitation_revoked',
      resourceType: 'teacher_invitation',
      resourceId: req.params.id,
      ipAddress: req.ip,
    });
    return res.json({ revoked: true });
  });

  router.get('/audit-logs', (req: AuthenticatedRequest, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 100)));

    const where = search
      ? 'WHERE l.action LIKE ? OR l.resource_type LIKE ? OR u.email LIKE ? OR u.full_name LIKE ?'
      : '';
    const params = search ? [`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, limit] : [limit];

    const logs = db
      .prepare(
        `SELECT l.id, l.action, l.resource_type, l.resource_id, l.details_json, l.ip_address, l.created_at,
                u.full_name AS actor_name, u.email AS actor_email, u.role AS actor_role
         FROM audit_logs l
         LEFT JOIN users u ON u.id = l.actor_id
         ${where}
         ORDER BY l.created_at DESC
         LIMIT ?`
      )
      .all(...params) as Array<Record<string, unknown>>;

    return res.json({
      logs: logs.map((l) => ({
        id: l.id,
        action: l.action,
        resourceType: l.resource_type,
        resourceId: l.resource_id,
        details: JSON.parse(String(l.details_json || '{}')),
        ipAddress: l.ip_address,
        createdAt: l.created_at,
        actorName: l.actor_name,
        actorEmail: l.actor_email,
        actorRole: l.actor_role,
      })),
    });
  });

  return router;
}
