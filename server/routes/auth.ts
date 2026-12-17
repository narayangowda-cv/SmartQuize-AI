import crypto from 'node:crypto';
import { Router } from 'express';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  createAuthMiddleware,
  createNotification,
  createRateLimiter,
  hashPassword,
  signJwt,
  verifyPassword,
  writeAuditLog,
  type AuthenticatedRequest,
} from '../security.ts';
import { syncUserProfileToSupabase } from '../services/supabaseService.ts';

const loginSchema = z.object({
  email: z.string().email().max(180),
  password: z.string().min(1).max(128),
});

const studentRegisterSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters long.')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must contain at least one letter.')
    .regex(/[0-9]/, 'Password must contain at least one number.'),
  department: z.string().trim().min(2).max(100).optional(),
  studentIdNumber: z.string().trim().max(40).optional(),
});

const teacherRegisterSchema = studentRegisterSchema.extend({
  invitationCode: z.string().trim().min(4).max(64),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z
    .string()
    .min(8)
    .max(128)
    .regex(/[A-Za-z]/)
    .regex(/[0-9]/),
});

const resetRequestSchema = z.object({
  email: z.string().trim().email().max(180),
});

const resetConfirmSchema = z.object({
  token: z.string().trim().min(16).max(128),
  newPassword: z
    .string()
    .min(8)
    .max(128)
    .regex(/[A-Za-z]/)
    .regex(/[0-9]/),
});

export function createAuthRouter(db: Database.Database): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  const authRateLimit = createRateLimiter(25, 60_000);

  function getDefaultInstitutionId(): string {
    const row = db.prepare('SELECT id FROM institutions LIMIT 1').get() as { id: string } | undefined;
    if (row) return row.id;
    const id = 'inst-default-001';
    db.prepare('INSERT INTO institutions (id, name, domain, created_at) VALUES (?, ?, ?, ?)').run(
      id,
      'AccessiQuiz Institution',
      'institution.edu',
      new Date().toISOString()
    );
    return id;
  }

  function serializeUser(userId: string) {
    const user = db
      .prepare(
        `SELECT u.id, u.institution_id, u.email, u.full_name, u.role, u.is_active, u.email_verified,
                u.department, u.student_id_number, u.created_at, i.name AS institution_name
         FROM users u
         JOIN institutions i ON i.id = u.institution_id
         WHERE u.id = ?`
      )
      .get(userId) as Record<string, unknown> | undefined;

    if (!user) return null;

    const accessibility = db
      .prepare('SELECT * FROM accessibility_profiles WHERE user_id = ?')
      .get(userId) as Record<string, unknown> | undefined;

    const unreadRow = db
      .prepare('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0')
      .get(userId) as { c: number };

    return {
      id: user.id,
      institutionId: user.institution_id,
      institutionName: user.institution_name,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
      isActive: Boolean(user.is_active),
      emailVerified: Boolean(user.email_verified),
      department: user.department,
      studentIdNumber: user.student_id_number,
      createdAt: user.created_at,
      unreadNotifications: unreadRow.c,
      accessibility: accessibility
        ? {
            fontSize: accessibility.font_size,
            dyslexiaFont: Boolean(accessibility.dyslexia_font),
            highContrast: Boolean(accessibility.high_contrast),
            reducedMotion: Boolean(accessibility.reduced_motion),
            ttsEnabled: Boolean(accessibility.tts_enabled),
            ttsRate: Number(accessibility.tts_rate),
            sttEnabled: Boolean(accessibility.stt_enabled),
            extraTimePercent: Number(accessibility.extra_time_percent),
            keyboardHints: Boolean(accessibility.keyboard_hints),
            accommodationNote: accessibility.accommodation_note,
          }
        : null,
    };
  }

  router.post('/register/student', authRateLimit, (req, res) => {
    const parsed = studentRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid registration payload.',
        issues: parsed.error.issues,
      });
    }

    const email = parsed.data.email.toLowerCase();
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    const instId = getDefaultInstitutionId();
    const passwordHash = hashPassword(parsed.data.password);
    const studentNumber =
      parsed.data.studentIdNumber?.trim() ||
      `ST-${new Date().getUTCFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

    const createTx = db.transaction(() => {
      db.prepare(
        `INSERT INTO users (id, institution_id, email, full_name, password_hash, role, is_active, email_verified, department, student_id_number, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'student', 1, 1, ?, ?, ?, ?)`
      ).run(
        userId,
        instId,
        email,
        parsed.data.fullName,
        passwordHash,
        parsed.data.department || 'General Studies',
        studentNumber,
        now,
        now
      );

      db.prepare(
        `INSERT INTO accessibility_profiles (user_id, updated_at) VALUES (?, ?)`
      ).run(userId, now);

      createNotification(db, {
        userId,
        title: 'Welcome to AccessiQuiz AI',
        body: 'Configure your accessibility preferences (text size, dyslexia-friendly typography, Text-to-Speech, and accommodations) at any time before starting an examination.',
        category: 'accessibility',
      });

      writeAuditLog(db, {
        actorId: userId,
        action: 'auth.register_student',
        resourceType: 'user',
        resourceId: userId,
        details: { email },
        ipAddress: req.ip,
      });
    });

    createTx();
    void syncUserProfileToSupabase(db, userId);

    const token = signJwt({ sub: userId, role: 'student', email, institutionId: instId });
    return res.status(201).json({
      accessToken: token,
      user: serializeUser(userId),
    });
  });

  router.post('/register/teacher', authRateLimit, (req, res) => {
    const parsed = teacherRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid teacher registration payload.',
        issues: parsed.error.issues,
      });
    }

    const email = parsed.data.email.toLowerCase();
    const code = parsed.data.invitationCode.trim().toUpperCase();

    const invitation = db
      .prepare(
        `SELECT id, institution_id, email, department, expires_at, used_at, revoked
         FROM teacher_invitations
         WHERE UPPER(code) = ?`
      )
      .get(code) as
      | {
          id: string;
          institution_id: string;
          email: string | null;
          department: string;
          expires_at: string;
          used_at: string | null;
          revoked: number;
        }
      | undefined;

    if (!invitation || invitation.revoked === 1 || invitation.used_at) {
      return res.status(403).json({
        error: 'Invalid, revoked, or already-used institutional teacher invitation code.',
      });
    }
    if (new Date(invitation.expires_at).getTime() < Date.now()) {
      return res.status(403).json({ error: 'This institutional invitation code has expired.' });
    }
    if (invitation.email && invitation.email.toLowerCase() !== email) {
      return res.status(403).json({
        error: 'This invitation code is restricted to a different institutional email address.',
      });
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    const passwordHash = hashPassword(parsed.data.password);

    const createTx = db.transaction(() => {
      db.prepare(
        `INSERT INTO users (id, institution_id, email, full_name, password_hash, role, is_active, email_verified, department, student_id_number, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'teacher', 1, 1, ?, NULL, ?, ?)`
      ).run(
        userId,
        invitation.institution_id,
        email,
        parsed.data.fullName,
        passwordHash,
        parsed.data.department || invitation.department,
        now,
        now
      );

      db.prepare('INSERT INTO accessibility_profiles (user_id, updated_at) VALUES (?, ?)').run(
        userId,
        now
      );

      db.prepare('UPDATE teacher_invitations SET used_by = ?, used_at = ? WHERE id = ?').run(
        userId,
        now,
        invitation.id
      );

      writeAuditLog(db, {
        actorId: userId,
        action: 'auth.register_teacher',
        resourceType: 'user',
        resourceId: userId,
        details: { email, invitationId: invitation.id },
        ipAddress: req.ip,
      });
    });

    createTx();
    void syncUserProfileToSupabase(db, userId);

    const token = signJwt({
      sub: userId,
      role: 'teacher',
      email,
      institutionId: invitation.institution_id,
    });
    return res.status(201).json({
      accessToken: token,
      user: serializeUser(userId),
    });
  });

  router.post('/login', authRateLimit, (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please provide a valid email and password.' });
    }

    const email = parsed.data.email.toLowerCase();
    const user = db
      .prepare(
        'SELECT id, institution_id, email, password_hash, role, is_active FROM users WHERE email = ?'
      )
      .get(email) as
      | {
          id: string;
          institution_id: string;
          email: string;
          password_hash: string;
          role: 'student' | 'teacher' | 'admin';
          is_active: number;
        }
      | undefined;

    if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
      writeAuditLog(db, {
        actorId: user?.id ?? null,
        action: 'auth.login_failed',
        resourceType: 'user',
        resourceId: user?.id ?? null,
        details: { email },
        ipAddress: req.ip,
      });
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (user.is_active !== 1) {
      return res
        .status(403)
        .json({ error: 'This account has been deactivated by an institution administrator.' });
    }

    const token = signJwt({
      sub: user.id,
      role: user.role,
      email: user.email,
      institutionId: user.institution_id,
    });

    writeAuditLog(db, {
      actorId: user.id,
      action: 'auth.login_success',
      resourceType: 'user',
      resourceId: user.id,
      details: { role: user.role },
      ipAddress: req.ip,
    });

    return res.json({
      accessToken: token,
      user: serializeUser(user.id),
    });
  });

  router.post('/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    writeAuditLog(db, {
      actorId: req.auth!.sub,
      action: 'auth.logout',
      resourceType: 'user',
      resourceId: req.auth!.sub,
      ipAddress: req.ip,
    });
    return res.json({ message: 'Signed out cleanly.' });
  });

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = serializeUser(req.auth!.sub);
    if (!user) {
      return res.status(404).json({ error: 'User profile not found.' });
    }
    return res.json({ user });
  });

  router.put('/profile', requireAuth, (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      fullName: z.string().trim().min(2).max(120),
      department: z.string().trim().min(2).max(100),
      studentIdNumber: z.string().trim().max(40).nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please provide a valid full name and department.' });
    }
    if (parsed.data.studentIdNumber !== undefined) {
      db.prepare(
        'UPDATE users SET full_name = ?, department = ?, student_id_number = ?, updated_at = ? WHERE id = ?'
      ).run(
        parsed.data.fullName,
        parsed.data.department,
        parsed.data.studentIdNumber || null,
        new Date().toISOString(),
        req.auth!.sub
      );
    } else {
      db.prepare('UPDATE users SET full_name = ?, department = ?, updated_at = ? WHERE id = ?').run(
        parsed.data.fullName,
        parsed.data.department,
        new Date().toISOString(),
        req.auth!.sub
      );
    }
    void syncUserProfileToSupabase(db, req.auth!.sub);
    return res.json({ user: serializeUser(req.auth!.sub) });
  });

  router.post('/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ error: 'New password must be at least 8 characters and include letters and numbers.' });
    }

    const row = db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(req.auth!.sub) as { password_hash: string } | undefined;
    if (!row || !verifyPassword(parsed.data.currentPassword, row.password_hash)) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }

    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(parsed.data.newPassword),
      new Date().toISOString(),
      req.auth!.sub
    );

    writeAuditLog(db, {
      actorId: req.auth!.sub,
      action: 'auth.password_changed',
      resourceType: 'user',
      resourceId: req.auth!.sub,
      ipAddress: req.ip,
    });

    return res.json({ message: 'Password updated successfully.' });
  });

  router.post('/password-reset/request', authRateLimit, (req, res) => {
    const parsed = resetRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide a valid email address.' });
    }
    const email = parsed.data.email.toLowerCase();
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as
      | { id: string }
      | undefined;

    let devPreviewToken: string | undefined;
    if (user) {
      const rawToken = crypto.randomBytes(24).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 30 * 60_000).toISOString();

      db.prepare(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), user.id, tokenHash, expiresAt, now.toISOString());

      writeAuditLog(db, {
        actorId: user.id,
        action: 'auth.password_reset_requested',
        resourceType: 'user',
        resourceId: user.id,
        ipAddress: req.ip,
      });

      if (process.env.NODE_ENV !== 'production') {
        devPreviewToken = rawToken;
      }
    }

    return res.json({
      message:
        'If an account exists for that email, a time-limited password reset token has been issued.',
      ...(devPreviewToken ? { devResetToken: devPreviewToken } : {}),
    });
  });

  router.post('/password-reset/confirm', authRateLimit, (req, res) => {
    const parsed = resetConfirmSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Provide a valid reset token and a strong new password (8+ chars, letters & numbers).',
      });
    }

    const tokenHash = crypto.createHash('sha256').update(parsed.data.token).digest('hex');
    const record = db
      .prepare(
        'SELECT id, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ?'
      )
      .get(tokenHash) as
      | { id: string; user_id: string; expires_at: string; used_at: string | null }
      | undefined;

    if (!record || record.used_at || new Date(record.expires_at).getTime() < Date.now()) {
      return res.status(400).json({ error: 'Reset token is invalid or has expired.' });
    }

    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
        hashPassword(parsed.data.newPassword),
        now,
        record.user_id
      );
      db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?').run(now, record.id);
      writeAuditLog(db, {
        actorId: record.user_id,
        action: 'auth.password_reset_completed',
        resourceType: 'user',
        resourceId: record.user_id,
        ipAddress: req.ip,
      });
    });
    tx();

    return res.json({ message: 'Password reset successfully. You may now sign in.' });
  });

  return router;
}
