-- AccessiQuiz AI — Supabase PostgreSQL Schema & Row-Level Security
-- Run this script once in your Supabase Dashboard -> SQL Editor (Project: pjgnulxedwtmkqlujdfu).

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Student & Educator Directory Profiles (synced by college email)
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

CREATE INDEX IF NOT EXISTS idx_sp_email ON public.student_profiles(college_email);
CREATE INDEX IF NOT EXISTS idx_sp_role ON public.student_profiles(role);

-- 2. Quizzes Metadata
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

-- 3. Graded Examination Attempts & Marks (visible to educators for progress & improvement tracking)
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

CREATE INDEX IF NOT EXISTS idx_ea_student_email ON public.exam_attempts(student_email, submitted_at);
CREATE INDEX IF NOT EXISTS idx_ea_quiz ON public.exam_attempts(quiz_id);

-- 4. Real-Time Multi-Signal Proctoring Warnings & Compound Alerts (visible to lecturers)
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

CREATE INDEX IF NOT EXISTS idx_pa_student ON public.proctoring_alerts(student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pa_quiz ON public.proctoring_alerts(quiz_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pa_severity ON public.proctoring_alerts(severity, created_at DESC);

-- Enable Row-Level Security (RLS)
ALTER TABLE public.student_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proctoring_alerts ENABLE ROW LEVEL SECURITY;

-- Policies:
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
  FOR SELECT USING (status = 'published' OR auth.role() = 'service_role');
