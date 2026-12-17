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

const openRegisterSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters long.')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must contain at least one letter.')
    .regex(/[0-9]/, 'Password must contain at least one number.'),
  role: z.enum(['student', 'teacher', 'admin']).optional().default('student'),
  department: z.string().trim().min(2).max(100).optional(),
  studentIdNumber: z.string().trim().max(40).optional(),
  invitationCode: z.string().trim().optional(),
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

  function registerWithRole(
    req: AuthenticatedRequest,
    res: any,
    forcedRole?: 'student' | 'teacher' | 'admin'
  ) {
    const parsed = openRegisterSchema.safeParse(req.body);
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

    const role = forcedRole || parsed.data.role || 'student';
    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    const instId = getDefaultInstitutionId();
    const passwordHash = hashPassword(parsed.data.password);
    const studentNumber =
      role === 'student'
        ? parsed.data.studentIdNumber?.trim() ||
          `ST-${new Date().getUTCFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`
        : null;

    const createTx = db.transaction(() => {
      db.prepare(
        `INSERT INTO users (id, institution_id, email, full_name, password_hash, role, is_active, email_verified, department, student_id_number, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?)`
      ).run(
        userId,
        instId,
        email,
        parsed.data.fullName,
        passwordHash,
        role,
        parsed.data.department || 'General Studies',
        studentNumber,
        now,
        now
      );

      db.prepare(`INSERT INTO accessibility_profiles (user_id, updated_at) VALUES (?, ?)`).run(
        userId,
        now
      );

      createNotification(db, {
        userId,
        title: `Welcome to AccessiQuiz AI (${role.toUpperCase()})`,
        body: 'Your account is active. You can customize accessibility settings or access your workspace tools immediately.',
        category: 'accessibility',
      });

      writeAuditLog(db, {
        actorId: userId,
        action: `auth.register_${role}`,
        resourceType: 'user',
        resourceId: userId,
        details: { email, role },
        ipAddress: req.ip,
      });
    });

    createTx();
    void syncUserProfileToSupabase(db, userId);

    const token = signJwt({ sub: userId, role, email, institutionId: instId });
    return res.status(201).json({
      accessToken: token,
      user: serializeUser(userId),
    });
  }

  // Open registration supporting student, teacher, or admin roles
  router.post('/register', authRateLimit, (req, res) => registerWithRole(req, res));
  router.post('/register/student', authRateLimit, (req, res) => registerWithRole(req, res));
  router.post('/register/teacher', authRateLimit, (req, res) =>
    registerWithRole(req, res, 'teacher')
  );
  router.post('/register/admin', authRateLimit, (req, res) =>
    registerWithRole(req, res, 'admin')
  );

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
