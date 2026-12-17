import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, Sun, Moon, ShieldCheck, BookOpen, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAccessibility } from '../context/AccessibilityContext';
import { useToast } from '../context/ToastContext';
import { apiRequest, ApiError } from '../services/api';
import { Button, FormField, inputClassName } from '../components/ui/Primitives';

type AuthMode = 'login' | 'signup' | 'reset';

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
  const [selectedRole, setSelectedRole] = useState<'student' | 'teacher' | 'admin'>('student');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [department, setDepartment] = useState('Computer Science');
  const [studentIdNumber, setStudentIdNumber] = useState('');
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
      } else if (mode === 'signup') {
        if (selectedRole === 'student') {
          const user = await registerStudent({
            fullName,
            email: email.trim(),
            password,
            department,
            studentIdNumber: studentIdNumber || undefined,
          });
          showToast({ type: 'success', title: 'Student account created' });
          routeForRole(user.role);
        } else if (selectedRole === 'teacher') {
          const user = await registerTeacher({
            fullName,
            email: email.trim(),
            password,
            department,
            invitationCode: 'OPEN-ACCESS',
          });
          showToast({ type: 'success', title: 'Educator account created' });
          routeForRole(user.role);
        } else {
          await apiRequest('/api/v1/auth/register/admin', {
            method: 'POST',
            body: {
              fullName,
              email: email.trim(),
              password,
              department,
              role: 'admin',
            },
          });
          const user = await login(email.trim(), password);
          showToast({ type: 'success', title: 'Administrator account created' });
          routeForRole(user.role);
        }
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

      <main id="top" className="flex-1 max-w-7xl w-full mx-auto px-6 py-10 lg:py-14 space-y-14">
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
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
