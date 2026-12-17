import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, Sun, Moon, ShieldCheck, BookOpen, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAccessibility } from '../context/AccessibilityContext';
import { useToast } from '../context/ToastContext';
import { apiRequest, ApiError } from '../services/api';
import { Button, FormField, inputClassName } from '../components/ui/Primitives';

type AuthMode = 'login' | 'student' | 'teacher' | 'reset';

const HERO_IMAGE = '/src/assets/images/hero_inclusive_campus_1797265729983.jpg';

const DEV_PREVIEW_ACCOUNTS = [
  {
    label: 'Student (Maya Rivera)',
    detail: '+25% extra time · Dyslexia font',
    email: 'maya.rivera@northbridge.edu',
  },
  {
    label: 'Educator (Prof. Arjun Patel)',
    detail: 'AI Quiz Studio · Analytics · Reports',
    email: 'prof.patel@northbridge.edu',
  },
  {
    label: 'Administrator (Dr. Hannah Lindqvist)',
    detail: 'Directory · Faculty Invites · Audits',
    email: 'admin@northbridge.edu',
  },
];

export function LandingAuthPage() {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [department, setDepartment] = useState('Computer Science');
  const [studentIdNumber, setStudentIdNumber] = useState('');
  const [invitationCode, setInvitationCode] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetStage, setResetStage] = useState<'request' | 'confirm'>('request');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [imgError, setImgError] = useState(false);

  const { login, registerStudent, registerTeacher } = useAuth();
  const { prefs, updatePrefs, darkMode, setDarkMode } = useAccessibility();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const routeForRole = (role: 'student' | 'teacher' | 'admin') => {
    if (role === 'student') navigate('/student');
    else if (role === 'teacher') navigate('/teacher');
    else navigate('/admin');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const user = await login(email.trim(), password);
        showToast({ type: 'success', title: `Welcome back, ${user.fullName}` });
        routeForRole(user.role);
      } else if (mode === 'student') {
        const user = await registerStudent({
          fullName,
          email: email.trim(),
          password,
          department,
          studentIdNumber: studentIdNumber || undefined,
        });
        showToast({ type: 'success', title: 'Student account created' });
        routeForRole(user.role);
      } else if (mode === 'teacher') {
        const user = await registerTeacher({
          fullName,
          email: email.trim(),
          password,
          department,
          invitationCode: invitationCode.trim(),
        });
        showToast({ type: 'success', title: 'Educator account verified and created' });
        routeForRole(user.role);
      } else if (mode === 'reset') {
        if (resetStage === 'request') {
          const res = await apiRequest<{ message: string; devResetToken?: string }>(
            '/api/v1/auth/password-reset/request',
            { method: 'POST', body: { email: email.trim() } }
          );
          if (res.devResetToken) {
            setResetToken(res.devResetToken);
          }
          setResetStage('confirm');
          showToast({ type: 'info', title: 'Reset token issued', description: res.message });
        } else {
          await apiRequest('/api/v1/auth/password-reset/confirm', {
            method: 'POST',
            body: { token: resetToken.trim(), newPassword },
          });
          showToast({
            type: 'success',
            title: 'Password updated',
            description: 'You may now sign in with your new password.',
          });
          setMode('login');
          setResetStage('request');
          setPassword('');
        }
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to complete request.';
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const fillDevAccount = (demoEmail: string) => {
    setMode('login');
    setEmail(demoEmail);
    setPassword('AccessiQuiz!2026');
    setError('');
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <a href="#auth-panel" className="skip-link">
        Skip to sign in form
      </a>

      {/* Clean 3-Zone Top Bar Contract */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            AccessiQuiz AI
          </a>

          <nav
            aria-label="Platform highlights"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            <a href="#accessibility" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Accessibility
            </a>
            <a href="#ai-studio" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              AI Studio
            </a>
            <a href="#integrity" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Fair Proctoring
            </a>
            <a href="#analytics" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Analytics
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void updatePrefs({ highContrast: !prefs.highContrast }, false)}
              aria-pressed={prefs.highContrast}
              aria-label="Toggle high contrast borders"
              className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Eye className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">{prefs.highContrast ? 'Contrast On' : 'Contrast'}</span>
            </button>
            <button
              type="button"
              onClick={() => setDarkMode(!darkMode)}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              className="min-h-[40px] w-10 rounded-lg border border-slate-200 dark:border-slate-700 inline-flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Hero + Authentication Split */}
      <main id="top" className="flex-1 max-w-7xl w-full mx-auto px-6 py-10 lg:py-14 space-y-14">
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Editorial Visual & Mission */}
          <div className="lg:col-span-7 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <p className="text-xs font-medium text-indigo-700 dark:text-indigo-400">
                Inclusive Examination Infrastructure · WCAG 2.2 AA Target · Server-Authoritative Grading
              </p>
              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 dark:text-slate-100 leading-[1.12] max-w-2xl">
                Accessible online examinations built for every learner and educator.
              </h1>
              <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
                AccessiQuiz AI unites Gemini-assisted assessment authoring, WCAG-first accommodations, crash-resilient autosave, and transparent human-reviewed integrity reporting in one institutional platform.
              </p>
            </div>

            <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900 min-h-[280px] flex-1">
              {!imgError ? (
                <img
                  src={HERO_IMAGE}
                  alt="University student taking an accessible digital assessment in a sunlit timber and glass study pavilion"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="w-full h-full object-cover min-h-[280px] max-h-[380px]"
                />
              ) : (
                <div className="w-full h-full min-h-[280px] flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-slate-800 to-indigo-950 text-white">
                  <BookOpen className="w-10 h-10 mb-3 text-indigo-300" aria-hidden="true" />
                  <p className="font-display text-lg font-semibold">Northbridge Inclusive University</p>
                  <p className="text-sm text-slate-300 mt-1">Accessible Examination & Learning Analytics</p>
                </div>
              )}
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/85 via-slate-950/45 to-transparent p-6 text-white">
                <p className="text-sm font-semibold">
                  Built-in accommodations, never bolted on
                </p>
                <p className="text-xs text-slate-200 mt-1">
                  Server-enforced extended time · Text-to-Speech & dictation · Privacy-first consent proctoring
                </p>
              </div>
            </div>
          </div>

          {/* Right Authentication Panel */}
          <div
            id="auth-panel"
            className="lg:col-span-5 hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 flex flex-col justify-between"
          >
            <div>
              <div
                role="tablist"
                aria-label="Authentication options"
                className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 mb-6"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  onClick={() => {
                    setMode('login');
                    setError('');
                  }}
                  className={`min-h-[40px] rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'login'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'student'}
                  onClick={() => {
                    setMode('student');
                    setError('');
                  }}
                  className={`min-h-[40px] rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'student'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  Student Sign Up
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'teacher'}
                  onClick={() => {
                    setMode('teacher');
                    setError('');
                  }}
                  className={`min-h-[40px] rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'teacher'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  Faculty Invite
                </button>
              </div>

              <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                {mode === 'login' && 'Sign in to your portal'}
                {mode === 'student' && 'Create a student account'}
                {mode === 'teacher' && 'Educator onboarding via invitation'}
                {mode === 'reset' && 'Reset your account password'}
              </h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                {mode === 'login' && 'Role-based access automatically routes you to your Student, Educator, or Admin workspace.'}
                {mode === 'student' && 'Register to take scheduled assessments and configure accessibility accommodations.'}
                {mode === 'teacher' && 'Requires a valid institutional invitation code issued by your administrator.'}
                {mode === 'reset' && 'Issue a time-limited reset token to update your password securely.'}
              </p>

              {error && (
                <div
                  role="alert"
                  className="mt-4 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs font-medium text-red-800 dark:text-red-300"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                {(mode === 'student' || mode === 'teacher') && (
                  <FormField id="auth-fullname" label="Full name" required>
                    <input
                      id="auth-fullname"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Jordan Morales"
                      className={inputClassName}
                    />
                  </FormField>
                )}

                {mode !== 'reset' || resetStage === 'request' ? (
                  <FormField
                    id="auth-email"
                    label={mode === 'student' ? 'College email' : 'Institutional email'}
                    hint={
                      mode === 'student'
                        ? 'Used to link your personal details, exam marks, and improvement progress for educators.'
                        : undefined
                    }
                    required
                  >
                    <input
                      id="auth-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@northbridge.edu"
                      className={inputClassName}
                    />
                  </FormField>
                ) : null}

                {mode === 'teacher' && (
                  <FormField
                    id="auth-invite"
                    label="Institutional invitation code"
                    hint="Active dev seed code: NB-FACULTY-2026"
                    required
                  >
                    <input
                      id="auth-invite"
                      type="text"
                      required
                      value={invitationCode}
                      onChange={(e) => setInvitationCode(e.target.value)}
                      placeholder="NB-FACULTY-2026"
                      className={`${inputClassName} font-mono uppercase`}
                    />
                  </FormField>
                )}

                {(mode === 'student' || mode === 'teacher') && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <FormField id="auth-dept" label="Department">
                      <input
                        id="auth-dept"
                        type="text"
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                        className={inputClassName}
                      />
                    </FormField>
                    {mode === 'student' && (
                      <FormField id="auth-sid" label="Student ID (optional)">
                        <input
                          id="auth-sid"
                          type="text"
                          value={studentIdNumber}
                          onChange={(e) => setStudentIdNumber(e.target.value)}
                          placeholder="NB-2026-2041"
                          className={inputClassName}
                        />
                      </FormField>
                    )}
                  </div>
                )}

                {mode !== 'reset' && (
                  <FormField
                    id="auth-password"
                    label="Password"
                    hint={
                      mode !== 'login'
                        ? 'Minimum 8 characters including letters and numbers.'
                        : undefined
                    }
                    required
                  >
                    <input
                      id="auth-password"
                      type="password"
                      required
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className={inputClassName}
                    />
                  </FormField>
                )}

                {mode === 'reset' && resetStage === 'confirm' && (
                  <>
                    <FormField id="reset-token" label="Reset token" required>
                      <input
                        id="reset-token"
                        type="text"
                        required
                        value={resetToken}
                        onChange={(e) => setResetToken(e.target.value)}
                        className={`${inputClassName} font-mono text-xs`}
                      />
                    </FormField>
                    <FormField id="reset-new-pw" label="New password" required>
                      <input
                        id="reset-new-pw"
                        type="password"
                        required
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="At least 8 characters with letters & numbers"
                        className={inputClassName}
                      />
                    </FormField>
                  </>
                )}

                <Button type="submit" loading={submitting} className="w-full">
                  {mode === 'login' && 'Sign in'}
                  {mode === 'student' && 'Create student account'}
                  {mode === 'teacher' && 'Verify invite & register'}
                  {mode === 'reset' &&
                    (resetStage === 'request' ? 'Request reset token' : 'Confirm password reset')}
                </Button>
              </form>

              <div className="mt-4 flex items-center justify-between text-xs">
                {mode !== 'reset' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('reset');
                      setResetStage('request');
                      setError('');
                    }}
                    className="text-indigo-700 dark:text-indigo-400 hover:underline font-medium cursor-pointer"
                  >
                    Forgot password?
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError('');
                    }}
                    className="text-indigo-700 dark:text-indigo-400 hover:underline font-medium cursor-pointer"
                  >
                    Back to sign in
                  </button>
                )}
              </div>
            </div>

            {/* Development Seed Accounts Quick-Fill */}
            <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Development evaluation accounts
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Click any seeded role to populate the sign-in form against the live SQLite database.
              </p>
              <div className="mt-3 space-y-2">
                {DEV_PREVIEW_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    onClick={() => fillDevAccount(acc.email)}
                    className="w-full text-left px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 dark:hover:border-indigo-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {acc.label}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {acc.email} · {acc.detail}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Core Platform Capabilities (4-Column Balanced Row Below Hero) */}
        <section
          aria-label="Platform capabilities"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-4 border-t border-slate-200 dark:border-slate-800"
        >
          <article id="accessibility" className="space-y-2">
            <CheckCircle2 className="w-5 h-5 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              01. Accessibility First
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Keyboard-complete navigation, dyslexia typography, high-contrast modes, Text-to-Speech, Speech-to-Text dictation, and server-applied extra time.
            </p>
          </article>

          <article id="ai-studio" className="space-y-2">
            <BookOpen className="w-5 h-5 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              02. Grounded AI Authoring
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Generate schema-validated MCQs from lecture notes with server-side Gemini integration and transparent offline fallback review.
            </p>
          </article>

          <article id="integrity" className="space-y-2">
            <ShieldCheck className="w-5 h-5 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              03. Privacy-Conscious Proctoring
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Explicit consent, zero raw webcam storage, zero hardware penalties, human review queues, and documented alternative paths.
            </p>
          </article>

          <article id="analytics" className="space-y-2">
            <Eye className="w-5 h-5 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              04. Verified Learning Analytics
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Chronological step and overall improvement metrics across comparable assessments, subject breakdowns, and safe CSV export.
            </p>
          </article>
        </section>
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-6 px-6">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>AccessiQuiz AI · Inclusive Digital Assessment Platform</span>
          <span>WCAG 2.2 AA Design Target · Server-Side Grading & RBAC</span>
        </div>
      </footer>
    </div>
  );
}
