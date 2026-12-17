import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type Database from 'better-sqlite3';
import { initDatabase } from '../server/db.ts';
import { createApp } from '../server/app.ts';
import { hashPassword, verifyPassword, signJwt, verifyJwt } from '../server/security.ts';
import { calculateImprovementSeries } from '../server/services/analyticsService.ts';
import {
  ProctoringFusionEngine,
  smoothLandmarks,
  computeIrisGaze,
  computeHeadPose,
  computeExpressionMetrics,
} from '../src/services/proctoringFusionEngine.ts';
import {
  extractVoiceCommands,
  parseVoiceChoice,
} from '../src/hooks/useVoiceExamAssistant.ts';

let db: Database.Database;
let server: http.Server;
let baseUrl: string;

async function reqJson<T = Record<string, unknown>>(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; data: T; rawText: string }> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const rawText = await res.text();
  let data = {} as T;
  try {
    data = JSON.parse(rawText) as T;
  } catch {
    // Non-JSON response (e.g. CSV)
  }
  return { status: res.status, data, rawText };
}

beforeAll(async () => {
  process.env.SEED_DEMO_DATA = 'true';
  db = initDatabase(':memory:');
  const app = createApp(db);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
});

describe('Security Primitives & Improvement Math', () => {
  it('hashes and verifies passwords with unique random salts via scrypt', () => {
    const h1 = hashPassword('StrongPass!42');
    const h2 = hashPassword('StrongPass!42');
    expect(h1).not.toBe(h2);
    expect(verifyPassword('StrongPass!42', h1)).toBe(true);
    expect(verifyPassword('WrongPass!42', h1)).toBe(false);
  });

  it('signs, verifies, and rejects expired or tampered JWT tokens', () => {
    const valid = signJwt(
      { sub: 'u1', role: 'student', email: 'a@b.edu', institutionId: 'i1' },
      60
    );
    expect(verifyJwt(valid)?.sub).toBe('u1');
    expect(verifyJwt(`${valid}tampered`)).toBeNull();

    const expired = signJwt(
      { sub: 'u1', role: 'student', email: 'a@b.edu', institutionId: 'i1' },
      -10
    );
    expect(verifyJwt(expired)).toBeNull();
  });

  it('calculates chronological step and overall improvement including zero-baseline edge cases', () => {
    const single = calculateImprovementSeries([72], 'Quiz A');
    expect(single.stepImprovement).toBeNull();
    expect(single.overallImprovementPercent).toBeNull();

    const growth = calculateImprovementSeries([50, 75, 100], 'Quiz A');
    expect(growth.stepImprovement).toBe(25);
    expect(growth.overallImprovementPercent).toBe(100);

    const zeroBase = calculateImprovementSeries([0, 60], 'Quiz B');
    expect(zeroBase.overallImprovementPercent).toBeNull();
    expect(zeroBase.overallDeltaPoints).toBe(60);
    expect(zeroBase.stepImprovement).toBe(60);
  });
});

describe('End-to-End Authentication, RBAC, Exam Lifecycle, Proctoring & Analytics', () => {
  let studentToken = '';
  let teacherToken = '';
  let adminToken = '';
  let createdQuizId = '';
  let activeAttemptId = '';
  let firstQuestionId = '';
  let firstOptionId = '';

  it('registers a student and rejects invalid login credentials', async () => {
    const reg = await reqJson<{ accessToken: string; user: { role: string } }>(
      '/api/v1/auth/register/student',
      {
        method: 'POST',
        body: {
          fullName: 'Alex Kim',
          email: 'alex.kim@northbridge.edu',
          password: 'SecurePassword99',
          department: 'Computer Science',
        },
      }
    );
    expect(reg.status).toBe(201);
    expect(reg.data.user.role).toBe('student');
    studentToken = reg.data.accessToken;

    const badLogin = await reqJson('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'alex.kim@northbridge.edu', password: 'WrongPassword1' },
    });
    expect(badLogin.status).toBe(401);
  });

  it('rejects teacher registration without valid invitation and succeeds with valid invite', async () => {
    const rejected = await reqJson('/api/v1/auth/register/teacher', {
      method: 'POST',
      body: {
        fullName: 'Fake Faculty',
        email: 'fake@northbridge.edu',
        password: 'SecurePassword99',
        invitationCode: 'INVALID-CODE',
      },
    });
    expect(rejected.status).toBe(403);

    const accepted = await reqJson<{ accessToken: string; user: { role: string } }>(
      '/api/v1/auth/register/teacher',
      {
        method: 'POST',
        body: {
          fullName: 'Dr. Priya Nair',
          email: 'priya.nair@northbridge.edu',
          password: 'SecurePassword99',
          department: 'Software Engineering',
          invitationCode: 'NB-FACULTY-2026',
        },
      }
    );
    expect(accepted.status).toBe(201);
    expect(accepted.data.user.role).toBe('teacher');
    teacherToken = accepted.data.accessToken;
  });

  it('strictly enforces RBAC across Student, Teacher, and Admin routes', async () => {
    const adminLogin = await reqJson<{ accessToken: string }>('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'admin@northbridge.edu', password: 'AccessiQuiz!2026' },
    });
    expect(adminLogin.status).toBe(200);
    adminToken = adminLogin.data.accessToken;

    // Student blocked from teacher & admin routes
    expect((await reqJson('/api/v1/analytics/teacher', { token: studentToken })).status).toBe(403);
    expect((await reqJson('/api/v1/admin/overview', { token: studentToken })).status).toBe(403);

    // Teacher blocked from admin routes
    expect((await reqJson('/api/v1/admin/overview', { token: teacherToken })).status).toBe(403);

    // Admin allowed on admin routes
    expect((await reqJson('/api/v1/admin/overview', { token: adminToken })).status).toBe(200);
  });

  it('generates fallback questions transparently, creates and publishes a quiz', async () => {
    const gen = await reqJson<{
      questions: Array<{ prompt: string; options: string[]; correctIndex: number; explanation: string; difficulty: 'easy' | 'medium' | 'hard'; topic: string; points: number }>;
      source: string;
    }>('/api/v1/quizzes/generate', {
      method: 'POST',
      token: teacherToken,
      body: {
        title: 'Operating Systems Fundamentals',
        subject: 'Computer Science',
        sourceMaterial:
          'Virtual memory isolates process address spaces using page tables managed by the hardware memory management unit. Context switching saves CPU register state into the process control block so the scheduler can resume execution later. Deadlocks arise when mutual exclusion, hold and wait, no preemption, and circular wait occur simultaneously.',
        questionCount: 3,
        difficulty: 'medium',
        preferOfflineFallback: true,
      },
    });
    expect(gen.status).toBe(200);
    expect(gen.data.source).toBe('fallback');
    expect(gen.data.questions.length).toBe(3);

    const created = await reqJson<{ id: string }>('/api/v1/quizzes', {
      method: 'POST',
      token: teacherToken,
      body: {
        title: 'Operating Systems Verification Quiz',
        subject: 'Computer Science',
        description: 'Automated test quiz',
        instructions: 'Answer all items',
        durationMinutes: 20,
        maxAttempts: 3,
        passPercentage: 60,
        proctoringEnabled: true,
        allowAlternativePath: true,
        releaseResultsImmediately: true,
        status: 'published',
        sourceType: 'fallback',
        questions: gen.data.questions.map((q) => ({
          prompt: q.prompt,
          explanation: q.explanation,
          difficulty: q.difficulty,
          topic: q.topic,
          points: 2,
          options: q.options.map((text, idx) => ({
            text,
            isCorrect: idx === q.correctIndex,
          })),
        })),
      },
    });
    expect(created.status).toBe(201);
    createdQuizId = created.data.id;
  });

  it('strips answer keys before submission, applies extra time, autosaves, recovers, and grades atomically', async () => {
    // Configure +25% extra time accommodation for student
    const a11yRes = await reqJson('/api/v1/accessibility/preferences', {
      method: 'PUT',
      token: studentToken,
      body: {
        fontSize: 'lg',
        dyslexiaFont: true,
        highContrast: false,
        reducedMotion: false,
        ttsEnabled: true,
        ttsRate: 1.0,
        sttEnabled: true,
        extraTimePercent: 25,
        keyboardHints: true,
        accommodationNote: 'Approved +25% extended time',
      },
    });
    expect(a11yRes.status).toBe(200);

    // Start exam without consent should fail
    const noConsent = await reqJson(`/api/v1/exams/${createdQuizId}/start`, {
      method: 'POST',
      token: studentToken,
      body: { proctoringConsentGiven: false, alternativePathUsed: false },
    });
    expect(noConsent.status).toBe(400);

    // Start exam with consent
    const started = await reqJson<{
      attempt: { id: string; extraTimeMinutes: number };
      questions: Array<{ id: string; options: Array<{ id: string; isCorrect?: boolean }> }>;
    }>(`/api/v1/exams/${createdQuizId}/start`, {
      method: 'POST',
      token: studentToken,
      body: { proctoringConsentGiven: true, cameraStatus: 'active' },
    });
    expect(started.status).toBe(201);
    expect(started.data.attempt.extraTimeMinutes).toBe(5); // 25% of 20 min
    // Answer keys MUST NOT be leaked to student
    expect(started.data.questions[0].options[0].isCorrect).toBeUndefined();

    activeAttemptId = started.data.attempt.id;
    firstQuestionId = started.data.questions[0].id;
    firstOptionId = started.data.questions[0].options[0].id;

    // Autosave answer
    const save = await reqJson<{ savedCount: number }>(
      `/api/v1/exams/attempts/${activeAttemptId}/autosave`,
      {
        method: 'PUT',
        token: studentToken,
        body: {
          answers: [
            {
              questionId: firstQuestionId,
              selectedOptionId: firstOptionId,
              markedForReview: true,
              clientUpdatedAt: Date.now(),
            },
          ],
        },
      }
    );
    expect(save.status).toBe(200);
    expect(save.data.savedCount).toBe(1);

    // Simulate page refresh / crash recovery
    const recovered = await reqJson<{
      questions: Array<{ id: string; savedAnswer: { selectedOptionId: string; markedForReview: boolean } | null }>;
    }>(`/api/v1/exams/attempts/${activeAttemptId}`, { token: studentToken });
    expect(recovered.status).toBe(200);
    const recoveredQ = recovered.data.questions.find((q) => q.id === firstQuestionId);
    expect(recoveredQ?.savedAnswer?.selectedOptionId).toBe(firstOptionId);
    expect(recoveredQ?.savedAnswer?.markedForReview).toBe(true);

    // Log hardware failure proctoring event -> MUST NOT penalize trust score
    const hwEvent = await reqJson<{ trustScore: number; trustDelta: number }>(
      '/api/v1/proctoring/events',
      {
        method: 'POST',
        token: studentToken,
        body: { attemptId: activeAttemptId, eventType: 'camera_brief_disconnect' },
      }
    );
    expect(hwEvent.status).toBe(201);
    expect(hwEvent.data.trustDelta).toBe(0);
    expect(hwEvent.data.trustScore).toBe(100);

    // Submit atomically with idempotency key
    const idemKey = 'test-idem-submit-001';
    const sub1 = await reqJson<{ attempt: { status: string; percentage: number } }>(
      `/api/v1/exams/attempts/${activeAttemptId}/submit`,
      { method: 'POST', token: studentToken, body: { idempotencyKey: idemKey } }
    );
    expect(sub1.status).toBe(200);
    expect(sub1.data.attempt.status).toBe('submitted');

    // Duplicate submission with same idempotency key succeeds cleanly without double grading
    const subIdem = await reqJson(`/api/v1/exams/attempts/${activeAttemptId}/submit`, {
      method: 'POST',
      token: studentToken,
      body: { idempotencyKey: idemKey },
    });
    expect(subIdem.status).toBe(200);

    // Duplicate submission with different key is rejected with 409 Conflict
    const subDup = await reqJson(`/api/v1/exams/attempts/${activeAttemptId}/submit`, {
      method: 'POST',
      token: studentToken,
      body: { idempotencyKey: 'different-key-999' },
    });
    expect(subDup.status).toBe(409);
  });

  it('rejects late submissions past the server-calculated deadline', async () => {
    const started = await reqJson<{ attempt: { id: string } }>(
      `/api/v1/exams/${createdQuizId}/start`,
      {
        method: 'POST',
        token: studentToken,
        body: { proctoringConsentGiven: true },
      }
    );
    expect(started.status).toBe(201);
    const lateAttemptId = started.data.attempt.id;

    // Backdate deadline directly in DB to simulate expired server clock
    const past = new Date(Date.now() - 120_000).toISOString();
    db.prepare('UPDATE exam_attempts SET server_deadline_at = ? WHERE id = ?').run(
      past,
      lateAttemptId
    );

    const lateSubmit = await reqJson(`/api/v1/exams/attempts/${lateAttemptId}/submit`, {
      method: 'POST',
      token: studentToken,
      body: { idempotencyKey: 'late-submit-001' },
    });
    expect(lateSubmit.status).toBe(410);
  });

  it('serves accurate teacher analytics and sanitized CSV exports', async () => {
    const analytics = await reqJson<{ summary: { totalSubmittedAttempts: number } }>(
      '/api/v1/analytics/teacher',
      { token: teacherToken }
    );
    expect(analytics.status).toBe(200);
    expect(analytics.data.summary.totalSubmittedAttempts).toBeGreaterThanOrEqual(2);

    const csv = await reqJson('/api/v1/analytics/export/csv', { token: teacherToken });
    expect(csv.status).toBe(200);
    expect(csv.rawText).toContain('Attempt ID,Student Name,Student Email');
    expect(csv.rawText).toContain('Alex Kim');
  });

  it('serves teacher student roster with personal details, marks, improvement, and enforces RBAC on Supabase endpoints', async () => {
    // Student cannot access teacher roster or Supabase sync controls
    expect((await reqJson('/api/v1/analytics/teacher/students', { token: studentToken })).status).toBe(403);
    expect((await reqJson('/api/v1/analytics/teacher/supabase-status', { token: studentToken })).status).toBe(403);
    expect(
      (await reqJson('/api/v1/analytics/teacher/supabase-sync', { method: 'POST', token: studentToken })).status
    ).toBe(403);

    const roster = await reqJson<{
      students: Array<{
        fullName: string;
        collegeEmail: string;
        department: string;
        extraTimePercent: number;
        totalAttempts: number;
        averagePercentage: number | null;
        attempts: Array<{ id: string; percentage: number }>;
      }>;
    }>('/api/v1/analytics/teacher/students?search=alex.kim', { token: teacherToken });

    expect(roster.status).toBe(200);
    expect(roster.data.students.length).toBe(1);
    const alex = roster.data.students[0];
    expect(alex.fullName).toBe('Alex Kim');
    expect(alex.collegeEmail).toBe('alex.kim@northbridge.edu');
    expect(alex.department).toBe('Computer Science');
    expect(alex.extraTimePercent).toBe(25);
    expect(alex.totalAttempts).toBe(2);
    expect(alex.attempts.length).toBe(2);

    const supaStatus = await reqJson<{ supabase: { configured: boolean; message: string } }>(
      '/api/v1/analytics/teacher/supabase-status',
      { token: teacherToken }
    );
    expect(supaStatus.status).toBe(200);
    expect(typeof supaStatus.data.supabase.configured).toBe('boolean');
  });

  it('persists vision proctoring events, compound correlation alerts, and surfaces them in educator reports and student roster', async () => {
    const started = await reqJson<{ attempt: { id: string } }>(
      `/api/v1/exams/${createdQuizId}/start`,
      {
        method: 'POST',
        token: studentToken,
        body: { proctoringConsentGiven: true, cameraStatus: 'active' },
      }
    );
    expect(started.status).toBe(201);
    const attemptId = started.data.attempt.id;

    // 1. Rapid eye movement (medium severity -> -5 base, reduced because Alex has +25% accommodation)
    const eyeRes = await reqJson<{ eventId: string; category: string; severity: string; trustScore: number; trustDelta: number }>(
      '/api/v1/proctoring/events',
      {
        method: 'POST',
        token: studentToken,
        body: {
          attemptId,
          eventType: 'rapid_eye_movement',
          description: 'Off-screen gaze sustained for 2.7s.',
          correlationFlags: ['rapid_eye_movement'],
          evidenceSummary: {
            direction: 'Looking Left',
            offScreenDurationMs: 2700,
            accommodatedBaseline: true,
          },
        },
      }
    );
    expect(eyeRes.status).toBe(201);
    expect(eyeRes.data.eventId).toBeTruthy();
    expect(eyeRes.data.severity).toBe('low'); // downgraded from medium when accommodatedBaseline=true
    expect(eyeRes.data.trustDelta).toBe(-4);
    expect(eyeRes.data.trustScore).toBe(96);

    // 2. Suspicious expression while dictatingActive=true -> 0 penalty (assistive accommodation)
    const dictExpRes = await reqJson<{ trustScore: number; trustDelta: number }>(
      '/api/v1/proctoring/events',
      {
        method: 'POST',
        token: studentToken,
        body: {
          attemptId,
          eventType: 'suspicious_expression',
          description: 'Jaw motion during dictation.',
          correlationFlags: ['suspicious_expression'],
          evidenceSummary: { dictatingActive: true, anomalyScore: 0.48 },
        },
      }
    );
    expect(dictExpRes.status).toBe(201);
    expect(dictExpRes.data.trustDelta).toBe(0);
    expect(dictExpRes.data.trustScore).toBe(96);

    // 3. Compound correlation alert (high severity)
    const compoundRes = await reqJson<{ severity: string; trustScore: number; trustDelta: number }>(
      '/api/v1/proctoring/events',
      {
        method: 'POST',
        token: studentToken,
        body: {
          attemptId,
          eventType: 'compound_alert',
          description: 'Warning: Tab switch + rapid off-screen gaze detected within 15 seconds.',
          correlationFlags: ['rapid_eye_movement', 'tab_switch'],
          evidenceSummary: { correlatedWith: 'rapid_eye_movement', correlationDeltaMs: 4200 },
        },
      }
    );
    expect(compoundRes.status).toBe(201);
    expect(compoundRes.data.severity).toBe('high');
    expect(compoundRes.data.trustDelta).toBe(-10);
    expect(compoundRes.data.trustScore).toBe(86);

    // 4. Educator Proctoring Reports filters high risk alerts and exposes correlation metadata
    const highReports = await reqJson<{
      summary: { highRiskAlerts: number };
      events: Array<{
        eventType: string;
        severity: string;
        metadata: {
          correlationFlags?: string[];
          evidenceSummary?: Record<string, unknown>;
        };
      }>;
    }>('/api/v1/proctoring/reports?severity=high', { token: teacherToken });

    expect(highReports.status).toBe(200);
    expect(highReports.data.summary.highRiskAlerts).toBeGreaterThanOrEqual(1);
    const compoundRow = highReports.data.events.find((e) => e.eventType === 'compound_alert');
    expect(compoundRow).toBeDefined();
    expect(compoundRow?.metadata.correlationFlags).toEqual(['rapid_eye_movement', 'tab_switch']);
    expect(compoundRow?.metadata.evidenceSummary?.correlationDeltaMs).toBe(4200);

    // 5. Educator Students & Marks roster exposes live integrity alerts summary per student
    const roster = await reqJson<{
      students: Array<{
        fullName: string;
        proctoringAlertsSummary: {
          totalWarnings: number;
          unreviewedWarnings: number;
          highRiskCompoundCount: number;
          latestAlertType: string | null;
        };
        proctoringAlerts: Array<{
          eventType: string;
          correlationFlags: string[];
          attemptTrustScore: number;
        }>;
      }>;
    }>('/api/v1/analytics/teacher/students?search=alex.kim', { token: teacherToken });

    expect(roster.status).toBe(200);
    const alex = roster.data.students[0];
    expect(alex.proctoringAlertsSummary.highRiskCompoundCount).toBeGreaterThanOrEqual(1);
    expect(alex.proctoringAlertsSummary.totalWarnings).toBeGreaterThanOrEqual(3);
    expect(alex.proctoringAlertsSummary.latestAlertType).toBe('compound_alert');
    expect(alex.proctoringAlerts[0]?.attemptTrustScore).toBe(86);
    expect(alex.proctoringAlerts.some((a) => a.eventType === 'compound_alert')).toBe(true);
  });
});

describe('ProctoringFusionEngine Vision & Multi-Signal Correlation', () => {
  it('smooths landmarks with EMA and computes iris gaze & head pose metrics', () => {
    const prev = [{ x: 0.2, y: 0.2, z: 0 }];
    const next = [{ x: 0.6, y: 0.4, z: 0.1 }];
    const smoothed = smoothLandmarks(prev, next, 0.5);
    expect(smoothed[0].x).toBeCloseTo(0.4, 4);
    expect(smoothed[0].y).toBeCloseTo(0.3, 4);

    const gazeRight = computeIrisGaze(undefined, [
      { categoryName: 'eyeLookInLeft', score: 0.8 },
      { categoryName: 'eyeLookOutRight', score: 0.8 },
    ]);
    expect(gazeRight.offScreen).toBe(true);
    expect(gazeRight.directionLabel).toBe('Looking Right');

    // Synthetic rotation matrix rotated ~35 deg yaw
    const rad = (35 * Math.PI) / 180;
    const mat = [
      Math.cos(rad), 0, -Math.sin(rad), 0,
      0, 1, 0, 0,
      Math.sin(rad), 0, Math.cos(rad), 0,
      0, 0, 0, 1,
    ];
    const pose = computeHeadPose(mat, undefined, false);
    expect(Math.abs(pose.yawDeg)).toBeGreaterThan(24);
    expect(pose.turnedAway).toBe(true);
  });

  it('respects STT dictation and accommodation baselines when scoring facial expressions', () => {
    const whisperBlendshapes = [
      { categoryName: 'jawOpen', score: 0.85 },
      { categoryName: 'mouthPressLeft', score: 0.65 },
      { categoryName: 'mouthPressRight', score: 0.65 },
      { categoryName: 'browDownLeft', score: 0.5 },
      { categoryName: 'browDownRight', score: 0.5 },
    ];

    const unaccommodated = computeExpressionMetrics(whisperBlendshapes, { dictating: false });
    expect(unaccommodated.suspiciousShift).toBe(true);

    const whileDictating = computeExpressionMetrics(whisperBlendshapes, { dictating: true });
    expect(whileDictating.suspiciousShift).toBe(false);
  });

  it('flags sustained >2.5s off-screen gaze and escalates to compound_alert within 15s of tab switch', () => {
    const engine = new ProctoringFusionEngine();
    const offScreenBlendshapes = [
      { categoryName: 'eyeLookInLeft', score: 0.85 },
      { categoryName: 'eyeLookOutRight', score: 0.85 },
    ];

    // t = 1000ms: starts looking right
    const r1 = engine.ingestVisionFrame({
      timestampMs: 1000,
      faceCount: 1,
      blendshapes: offScreenBlendshapes,
    });
    expect(r1.alerts.length).toBe(0);

    // t = 3600ms (+2.6s): exceeds 2.5s off-screen threshold -> emits rapid_eye_movement
    const r2 = engine.ingestVisionFrame({
      timestampMs: 3600,
      faceCount: 1,
      blendshapes: offScreenBlendshapes,
    });
    expect(r2.alerts.some((a) => a.eventType === 'rapid_eye_movement')).toBe(true);

    // t = 7000ms (within 15s): tab switch -> escalates to compound_alert
    const sysAlerts = engine.ingestSystemTrigger(
      'tab_switch',
      'Browser tab hidden',
      7000
    );
    expect(sysAlerts.some((a) => a.eventType === 'tab_switch')).toBe(true);
    const compound = sysAlerts.find((a) => a.eventType === 'compound_alert');
    expect(compound).toBeDefined();
    expect(compound?.severity).toBe('high');
    expect(compound?.correlationFlags).toEqual(['rapid_eye_movement', 'tab_switch']);
    expect(engine.getBreakdown().compound_alert).toBe(1);
  });

  it('flags rapid saccades inside a rolling 5-second window', () => {
    const engine = new ProctoringFusionEngine();
    const left = [
      { categoryName: 'eyeLookOutLeft', score: 0.9 },
      { categoryName: 'eyeLookInRight', score: 0.9 },
    ];
    const right = [
      { categoryName: 'eyeLookInLeft', score: 0.9 },
      { categoryName: 'eyeLookOutRight', score: 0.9 },
    ];

    let rapidDetected = false;
    for (let i = 0; i < 6; i++) {
      const res = engine.ingestVisionFrame({
        timestampMs: 1000 + i * 400,
        faceCount: 1,
        blendshapes: i % 2 === 0 ? left : right,
      });
      if (res.alerts.some((a) => a.eventType === 'rapid_eye_movement')) {
        rapidDetected = true;
      }
    }
    expect(rapidDetected).toBe(true);
    expect(engine.getBreakdown().rapid_eye_movement).toBe(1);
  });
});

describe('Voice Exam Assistant Command Parsing', () => {
  it('parses spoken option choices, navigation, repeat, stop voice, submit, and unknown speech safely', () => {
    expect(parseVoiceChoice('Option A')).toBe('A');
    expect(parseVoiceChoice('select b')).toBe('B');
    expect(parseVoiceChoice('answer c please')).toBe('C');
    expect(parseVoiceChoice('fourth')).toBe('D');
    expect(parseVoiceChoice('d')).toBe('D');
    expect(parseVoiceChoice('next question')).toBe('NEXT');
    expect(parseVoiceChoice('save and next')).toBe('NEXT');
    expect(parseVoiceChoice('previous question')).toBe('PREVIOUS');
    expect(parseVoiceChoice('go back')).toBe('PREVIOUS');
    expect(parseVoiceChoice('Read again')).toBe('REPEAT');
    expect(parseVoiceChoice('say again')).toBe('REPEAT');
    expect(parseVoiceChoice('submit exam')).toBe('SUBMIT');
    expect(parseVoiceChoice('finish quiz')).toBe('SUBMIT');
    expect(parseVoiceChoice('turn off voice')).toBe('STOP_VOICE');
    expect(parseVoiceChoice('stop voice')).toBe('STOP_VOICE');
    expect(parseVoiceChoice('hello there')).toBeNull();
    expect(parseVoiceChoice('')).toBeNull();
  });

  it('extracts rapid back-to-back option shuffles and chained navigation commands with interim safety', () => {
    const shuffled = extractVoiceCommands('Option A no Option C Option B', false);
    expect(shuffled.map((c) => c.action)).toEqual(['A', 'C', 'B']);

    const chained = extractVoiceCommands('Go to previous question repeat', false);
    expect(chained.map((c) => c.action)).toEqual(['PREVIOUS', 'REPEAT']);

    // Standalone letter "a" should not misfire during interim speech (e.g. starting "again"), only on final
    expect(extractVoiceCommands('a', false)).toEqual([]);
    expect(extractVoiceCommands('a', true).map((c) => c.action)).toEqual(['A']);
    expect(extractVoiceCommands('option a', false).map((c) => c.action)).toEqual(['A']);
  });
});


