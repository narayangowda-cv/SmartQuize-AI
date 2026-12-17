import React, { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Sparkles,
  FileText,
  BarChart3,
  ShieldCheck,
  Accessibility,
  Users,
  KeyRound,
  ScrollText,
  Settings,
  LogOut,
  Menu,
  X,
  Sun,
  Moon,
  Eye,
  Bell,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAccessibility } from '../context/AccessibilityContext';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ROLE_NAV: Record<'student' | 'teacher' | 'admin', NavItem[]> = {
  student: [
    { to: '/student', label: 'Overview', icon: LayoutDashboard },
    { to: '/student/analytics', label: 'Performance', icon: BarChart3 },
    { to: '/student/accessibility', label: 'Accessibility', icon: Accessibility },
    { to: '/settings', label: 'Account & Alerts', icon: Settings },
  ],
  teacher: [
    { to: '/teacher', label: 'Overview', icon: LayoutDashboard },
    { to: '/teacher/students', label: 'Students & Marks', icon: Users },
    { to: '/teacher/generate', label: 'AI Quiz Studio', icon: Sparkles },
    { to: '/teacher/quizzes', label: 'Examinations', icon: FileText },
    { to: '/teacher/analytics', label: 'Cohort Analytics', icon: BarChart3 },
    { to: '/teacher/proctoring', label: 'Integrity Reports', icon: ShieldCheck },
    { to: '/settings', label: 'Account & Alerts', icon: Settings },
  ],
  admin: [
    { to: '/admin', label: 'Institution', icon: LayoutDashboard },
    { to: '/admin/users', label: 'User Directory', icon: Users },
    { to: '/admin/invitations', label: 'Faculty Invites', icon: KeyRound },
    { to: '/admin/audit-logs', label: 'Audit Logs', icon: ScrollText },
    { to: '/teacher/analytics', label: 'Platform Analytics', icon: BarChart3 },
    { to: '/settings', label: 'Account & Alerts', icon: Settings },
  ],
};

export function DashboardLayout({
  title,
  children,
  headerAction,
}: {
  title: string;
  children: React.ReactNode;
  headerAction?: React.ReactNode;
}) {
  const { user, logout } = useAuth();
  const { prefs, updatePrefs, darkMode, setDarkMode } = useAccessibility();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [a11yOpen, setA11yOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  if (!user) return null;

  const navItems = ROLE_NAV[user.role];
  const roleLabel =
    user.role === 'student'
      ? 'Student Portal'
      : user.role === 'teacher'
      ? 'Educator Portal'
      : 'Administration';

  const handleLogout = async () => {
    await logout();
    navigate('/');
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {/* Desktop Sidebar */}
      <aside
        aria-label="Primary navigation"
        className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
      >
        <div className="h-16 px-6 flex items-center border-b border-slate-200 dark:border-slate-800">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            AccessiQuiz AI
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isExactRoot =
              item.to === '/student' || item.to === '/teacher' || item.to === '/admin';
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={isExactRoot}
                className={({ isActive }) =>
                  `flex items-center gap-3 min-h-[44px] px-3.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-indigo-50 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="px-2">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {user.fullName}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {roleLabel} · {user.department}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 min-h-[44px] px-3.5 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                AccessiQuiz AI
              </span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation menu"
                className="p-2 rounded-lg text-slate-600 dark:text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isExactRoot =
                  item.to === '/student' || item.to === '/teacher' || item.to === '/admin';
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={isExactRoot}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-3 min-h-[44px] px-3.5 rounded-lg text-sm font-medium ${
                        isActive
                          ? 'bg-indigo-50 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`
                    }
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center gap-2.5 min-h-[44px] px-3.5 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-4 sm:px-8 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 dark:text-slate-400 hidden sm:inline whitespace-nowrap">
                {roleLabel}
              </span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {title}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0 relative">
            <button
              type="button"
              onClick={() => setA11yOpen((o) => !o)}
              aria-expanded={a11yOpen}
              aria-label="Quick accessibility display controls"
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Eye className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Display</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/settings')}
              aria-label={`Notifications (${user.unreadNotifications} unread)`}
              className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                location.pathname === '/settings'
                  ? 'border-indigo-700 text-indigo-800 dark:text-indigo-200 bg-indigo-50 dark:bg-indigo-950/50'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Bell className="w-4 h-4" aria-hidden="true" />
              {user.unreadNotifications > 0 && (
                <span className="font-mono tabular-nums font-semibold">
                  {user.unreadNotifications}
                </span>
              )}
            </button>

            {headerAction}

            {/* Quick Accessibility Display Popover */}
            {a11yOpen && (
              <div
                role="dialog"
                aria-label="Accessibility quick controls"
                className="hc-surface absolute right-0 top-12 w-72 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-xl z-40 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Reading & Display
                  </span>
                  <button
                    type="button"
                    onClick={() => setA11yOpen(false)}
                    aria-label="Close display panel"
                    className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div>
                  <span className="block text-xs text-slate-600 dark:text-slate-400 mb-1.5">
                    Text size
                  </span>
                  <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                    {(['sm', 'md', 'lg', 'xl'] as const).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => void updatePrefs({ fontSize: sz })}
                        className={`min-h-[36px] rounded-md text-xs font-medium cursor-pointer ${
                          prefs.fontSize === sz
                            ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {sz.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="flex items-center justify-between text-xs text-slate-800 dark:text-slate-200 cursor-pointer min-h-[36px]">
                    <span>Dyslexia-friendly font</span>
                    <input
                      type="checkbox"
                      checked={prefs.dyslexiaFont}
                      onChange={(e) => void updatePrefs({ dyslexiaFont: e.target.checked })}
                      className="w-4 h-4 accent-indigo-700"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-slate-800 dark:text-slate-200 cursor-pointer min-h-[36px]">
                    <span>High-contrast borders</span>
                    <input
                      type="checkbox"
                      checked={prefs.highContrast}
                      onChange={(e) => void updatePrefs({ highContrast: e.target.checked })}
                      className="w-4 h-4 accent-indigo-700"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-slate-800 dark:text-slate-200 cursor-pointer min-h-[36px]">
                    <span>Reduce motion</span>
                    <input
                      type="checkbox"
                      checked={prefs.reducedMotion}
                      onChange={(e) => void updatePrefs({ reducedMotion: e.target.checked })}
                      className="w-4 h-4 accent-indigo-700"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setDarkMode(!darkMode)}
                    className="w-full flex items-center justify-between min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <span>Appearance</span>
                    <span className="inline-flex items-center gap-1.5">
                      {darkMode ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
                      {darkMode ? 'Dark' : 'Light'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-8 py-6 sm:py-8 focus:outline-none"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
