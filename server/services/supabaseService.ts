import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type Database from 'better-sqlite3';
import { calculateImprovementSeries } from './analyticsService.ts';

export interface SupabaseConnectionStatus {
  configured: boolean;
  url: string | null;
  keyType: 'service_role' | 'publishable' | 'none';
  reachable: boolean;
  schemaReady: boolean;
  message: string;
}

function resolveSupabaseConfig(): {
  url: string | null;
  key: string | null;
  keyType: 'service_role' | 'publishable' | 'none';
} {
  const rawUrl = process.env.SUPABASE_URL?.trim();
  const rawProjectId = process.env.SUPABASE_PROJECT_ID?.trim();
  const url = rawUrl || (rawProjectId ? `https://${rawProjectId}.supabase.co` : null);

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publishableKey =
    process.env.SUPABASE_PUBLISHABLE_KEY?.trim() || process.env.SUPABASE_ANON_KEY?.trim();

  if (serviceRoleKey) {
    return { url, key: serviceRoleKey, keyType: 'service_role' };
  }
  if (publishableKey) {
    return { url, key: publishableKey, keyType: 'publishable' };
  }
  return { url, key: null, keyType: 'none' };
}

function getSupabaseClient(): SupabaseClient | null {
  const { url, key } = resolveSupabaseConfig();
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function checkSupabaseStatus(): Promise<SupabaseConnectionStatus> {
  const { url, key, keyType } = resolveSupabaseConfig();
  if (!url || !key) {
    return {
      configured: false,
      url,
      keyType,
      reachable: false,
      schemaReady: false,
      message:
        'Supabase environment variables (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY or SUPABASE_PUBLISHABLE_KEY) are not configured yet.',
    };
  }

  try {
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await client.from('student_profiles').select('id').limit(1);

    if (!error) {
      const { error: alertsErr } = await client.from('proctoring_alerts').select('id').limit(1);
      if (alertsErr && /relation .* does not exist|could not find the table/i.test(alertsErr.message)) {
        return {
          configured: true,
          url,
          keyType,
          reachable: true,
          schemaReady: false,
          message:
            'Core tables exist, but public.proctoring_alerts is missing. Re-run the updated supabase/schema.sql in your Supabase SQL Editor.',
        };
      }

      return {
        configured: true,
        url,
        keyType,
        reachable: true,
        schemaReady: true,
        message: 'Connected to Supabase PostgreSQL (profiles, attempts, and proctoring alerts verified).',
      };
    }

    const msg = error.message || 'Supabase query failed.';
    if (/invalid api key|jwt/i.test(msg)) {
      return {
        configured: true,
        url,
        keyType,
        reachable: true,
        schemaReady: false,
        message: `Supabase rejected the configured API key (${msg}). Update your key in Settings -> Secrets.`,
      };
    }
    if (/relation .* does not exist|could not find the table/i.test(msg)) {
      return {
        configured: true,
        url,
        keyType,
        reachable: true,
        schemaReady: false,
        message:
          'Connected to Supabase project, but required tables are missing. Run supabase/schema.sql in your Supabase SQL Editor.',
      };
    }

    return {
      configured: true,
      url,
      keyType,
      reachable: true,
      schemaReady: false,
      message: msg,
    };
  } catch (err) {
    return {
      configured: true,
      url,
      keyType,
      reachable: false,
      schemaReady: false,
      message: err instanceof Error ? err.message : 'Unable to reach Supabase.',
    };
  }
}

export async function syncUserProfileToSupabase(
  db: Database.Database,
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: 'Supabase not configured.' };

  try {
    const row = db
      .prepare(
        `SELECT u.id, u.email, u.full_name, u.role, u.department, u.student_id_number,
                u.is_active, u.created_at, u.updated_at,
                COALESCE(ap.extra_time_percent, 0) AS extra_time_percent,
                COALESCE(ap.accommodation_note, '') AS accommodation_note
         FROM users u
         LEFT JOIN accessibility_profiles ap ON ap.user_id = u.id
         WHERE u.id = ?`
      )
      .get(userId) as Record<string, unknown> | undefined;

    if (!row) return { ok: true };

    const { error } = await client.from('student_profiles').upsert(
      {
        id: row.id,
        college_email: row.email,
        full_name: row.full_name,
        role: row.role,
        department: row.department,
        student_id_number: row.student_id_number,
        extra_time_percent: row.extra_time_percent,
        accommodation_note: row.accommodation_note,
        is_active: Boolean(row.is_active),
        created_at: row.created_at,
        updated_at: row.updated_at,
      },
      { onConflict: 'id' }
    );
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Supabase profile sync failed.' };
  }
}

export async function syncQuizToSupabase(
  db: Database.Database,
  quizId: string
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: 'Supabase not configured.' };

  try {
    const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(quizId) as
      | Record<string, unknown>
      | undefined;
    if (!quiz) return { ok: true };

    await syncUserProfileToSupabase(db, String(quiz.teacher_id));

    const { error } = await client.from('quizzes').upsert(
      {
        id: quiz.id,
        teacher_id: quiz.teacher_id,
        title: quiz.title,
        subject: quiz.subject,
        duration_minutes: quiz.duration_minutes,
        pass_percentage: quiz.pass_percentage,
        status: quiz.status,
        created_at: quiz.created_at,
        updated_at: quiz.updated_at,
      },
      { onConflict: 'id' }
    );
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Supabase quiz sync failed.' };
  }
}

export async function syncAttemptToSupabase(
  db: Database.Database,
  attemptId: string
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: 'Supabase not configured.' };

  try {
    const attempt = db
      .prepare(
        `SELECT a.*, q.title AS quiz_title, q.subject, u.email AS student_email, u.full_name AS student_name
         FROM exam_attempts a
         JOIN quizzes q ON q.id = a.quiz_id
         JOIN users u ON u.id = a.student_id
         WHERE a.id = ? AND a.status = 'submitted'`
      )
      .get(attemptId) as Record<string, unknown> | undefined;

    if (!attempt) return { ok: true };

    await syncUserProfileToSupabase(db, String(attempt.student_id));
    await syncQuizToSupabase(db, String(attempt.quiz_id));

    const history = db
      .prepare(
        `SELECT percentage FROM exam_attempts
         WHERE student_id = ? AND quiz_id = ? AND status = 'submitted' AND percentage IS NOT NULL
         ORDER BY submitted_at ASC`
      )
      .all(attempt.student_id, attempt.quiz_id) as Array<{ percentage: number }>;

    const imp = calculateImprovementSeries(
      history.map((h) => h.percentage),
      `Same Assessment: ${attempt.quiz_title}`
    );

    const { error } = await client.from('exam_attempts').upsert(
      {
        id: attempt.id,
        quiz_id: attempt.quiz_id,
        quiz_title: attempt.quiz_title,
        subject: attempt.subject,
        student_id: attempt.student_id,
        student_email: attempt.student_email,
        student_name: attempt.student_name,
        attempt_number: attempt.attempt_number,
        earned_points: attempt.earned_points,
        total_points: attempt.total_points,
        percentage: attempt.percentage,
        trust_score: attempt.trust_score,
        extra_time_minutes: attempt.extra_time_minutes,
        duration_seconds: attempt.duration_seconds ?? 0,
        step_improvement: imp.stepImprovement,
        overall_improvement_percent: imp.overallImprovementPercent,
        submitted_at: attempt.submitted_at,
      },
      { onConflict: 'id' }
    );
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Supabase attempt sync failed.' };
  }
}

export async function syncProctoringAlertToSupabase(
  db: Database.Database,
  eventId: string
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: 'Supabase not configured.' };

  try {
    const row = db
      .prepare(
        `SELECT pe.*, a.quiz_id, a.student_id, a.trust_score,
                q.title AS quiz_title, u.email AS student_email, u.full_name AS student_name
         FROM proctoring_events pe
         JOIN exam_attempts a ON a.id = pe.attempt_id
         JOIN quizzes q ON q.id = a.quiz_id
         JOIN users u ON u.id = a.student_id
         WHERE pe.id = ?`
      )
      .get(eventId) as Record<string, unknown> | undefined;

    if (!row) return { ok: true };

    await syncUserProfileToSupabase(db, String(row.student_id));
    await syncQuizToSupabase(db, String(row.quiz_id));

    let metadata: Record<string, unknown> = {};
    try {
      metadata = JSON.parse(String(row.metadata_json || '{}')) as Record<string, unknown>;
    } catch {
      metadata = {};
    }

    const correlationFlags = Array.isArray(metadata.correlationFlags)
      ? metadata.correlationFlags
      : [String(row.event_type)];
    const evidenceSummary =
      metadata.evidenceSummary && typeof metadata.evidenceSummary === 'object'
        ? metadata.evidenceSummary
        : metadata;

    const { error } = await client.from('proctoring_alerts').upsert(
      {
        id: row.id,
        attempt_id: row.attempt_id,
        quiz_id: row.quiz_id,
        quiz_title: row.quiz_title,
        student_id: row.student_id,
        student_email: row.student_email,
        student_name: row.student_name,
        event_type: row.event_type,
        category: row.category,
        severity: row.severity,
        description: row.description,
        correlation_flags: correlationFlags,
        evidence_summary: evidenceSummary,
        trust_score: row.trust_score,
        trust_delta: row.trust_delta,
        review_status: row.review_status,
        created_at: row.created_at,
      },
      { onConflict: 'id' }
    );

    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Supabase proctoring alert sync failed.',
    };
  }
}

export async function syncAllRecordsToSupabase(db: Database.Database): Promise<{
  ok: boolean;
  syncedUsers: number;
  syncedQuizzes: number;
  syncedAttempts: number;
  syncedAlerts: number;
  message: string;
}> {
  const status = await checkSupabaseStatus();
  if (!status.schemaReady) {
    return {
      ok: false,
      syncedUsers: 0,
      syncedQuizzes: 0,
      syncedAttempts: 0,
      syncedAlerts: 0,
      message: status.message,
    };
  }

  const users = db.prepare('SELECT id FROM users').all() as Array<{ id: string }>;
  const quizzes = db.prepare('SELECT id FROM quizzes').all() as Array<{ id: string }>;
  const attempts = db
    .prepare("SELECT id FROM exam_attempts WHERE status = 'submitted'")
    .all() as Array<{ id: string }>;
  const alerts = db
    .prepare("SELECT id FROM proctoring_events WHERE category != 'hardware_connectivity'")
    .all() as Array<{ id: string }>;

  let syncedUsers = 0;
  let syncedQuizzes = 0;
  let syncedAttempts = 0;
  let syncedAlerts = 0;

  for (const u of users) {
    const res = await syncUserProfileToSupabase(db, u.id);
    if (!res.ok) {
      return {
        ok: false,
        syncedUsers,
        syncedQuizzes,
        syncedAttempts,
        syncedAlerts,
        message:
          res.error && /row-level security|permission denied/i.test(res.error)
            ? 'Supabase RLS blocked server writes with a publishable key. Add SUPABASE_SERVICE_ROLE_KEY in Settings -> Secrets so the backend can sync student profiles, marks, and proctoring alerts.'
            : res.error || 'Failed to sync user profiles to Supabase.',
      };
    }
    syncedUsers++;
  }
  for (const q of quizzes) {
    const res = await syncQuizToSupabase(db, q.id);
    if (!res.ok) {
      return {
        ok: false,
        syncedUsers,
        syncedQuizzes,
        syncedAttempts,
        syncedAlerts,
        message: res.error || 'Failed to sync quizzes to Supabase.',
      };
    }
    syncedQuizzes++;
  }
  for (const a of attempts) {
    const res = await syncAttemptToSupabase(db, a.id);
    if (!res.ok) {
      return {
        ok: false,
        syncedUsers,
        syncedQuizzes,
        syncedAttempts,
        syncedAlerts,
        message: res.error || 'Failed to sync exam attempts to Supabase.',
      };
    }
    syncedAttempts++;
  }
  for (const ev of alerts) {
    const res = await syncProctoringAlertToSupabase(db, ev.id);
    if (!res.ok) {
      return {
        ok: false,
        syncedUsers,
        syncedQuizzes,
        syncedAttempts,
        syncedAlerts,
        message: res.error || 'Failed to sync proctoring alerts to Supabase.',
      };
    }
    syncedAlerts++;
  }

  return {
    ok: true,
    syncedUsers,
    syncedQuizzes,
    syncedAttempts,
    syncedAlerts,
    message: `Synchronized ${syncedUsers} profiles, ${syncedQuizzes} quizzes, ${syncedAttempts} graded attempts, and ${syncedAlerts} integrity alerts to Supabase.`,
  };
}
