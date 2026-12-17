import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AccessibilityProvider } from './context/AccessibilityContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import type { UserRole } from './types';

import { LandingAuthPage } from './pages/LandingAuthPage';
import { SettingsPage } from './pages/SettingsPage';

import { StudentDashboard } from './pages/student/StudentDashboard';
import { ExamLobbyPage } from './pages/student/ExamLobbyPage';
import { ExamRunnerPage } from './pages/student/ExamRunnerPage';
import { AttemptResultPage } from './pages/student/AttemptResultPage';
import { StudentAnalyticsPage } from './pages/student/StudentAnalyticsPage';
import { AccessibilitySettingsPage } from './pages/student/AccessibilitySettingsPage';

import { TeacherDashboard } from './pages/teacher/TeacherDashboard';
import { AIQuizGeneratorPage } from './pages/teacher/AIQuizGeneratorPage';
import { QuizManagementPage } from './pages/teacher/QuizManagementPage';
import { TeacherAnalyticsPage } from './pages/teacher/TeacherAnalyticsPage';
import { TeacherStudentsPage } from './pages/teacher/TeacherStudentsPage';
import { ProctoringReportsPage } from './pages/teacher/ProctoringReportsPage';

import { AdminDashboard } from './pages/admin/AdminDashboard';
import { UserManagementPage } from './pages/admin/UserManagementPage';
import { InvitationsPage } from './pages/admin/InvitationsPage';
import { AuditLogsPage } from './pages/admin/AuditLogsPage';

function homeRouteForRole(role: UserRole): string {
  if (role === 'student') return '/student';
  if (role === 'teacher') return '/teacher';
  return '/admin';
}

function ProtectedRoute({
  allowed,
  children,
}: {
  allowed: UserRole[];
  children: React.ReactNode;
}) {
  const { user } = useAuth();
  if (!user) {
    return <Navigate to="/" replace />;
  }
  if (!allowed.includes(user.role)) {
    return <Navigate to={homeRouteForRole(user.role)} replace />;
  }
  return <>{children}</>;
}

function PublicLandingRoute() {
  const { user } = useAuth();
  if (user) {
    return <Navigate to={homeRouteForRole(user.role)} replace />;
  }
  return <LandingAuthPage />;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<PublicLandingRoute />} />

      {/* Student Portal Routes */}
      <Route
        path="/student"
        element={
          <ProtectedRoute allowed={['student']}>
            <StudentDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/student/analytics"
        element={
          <ProtectedRoute allowed={['student']}>
            <StudentAnalyticsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/student/accessibility"
        element={
          <ProtectedRoute allowed={['student', 'teacher', 'admin']}>
            <AccessibilitySettingsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/exam/lobby/:quizId"
        element={
          <ProtectedRoute allowed={['student']}>
            <ExamLobbyPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/exam/run/:attemptId"
        element={
          <ProtectedRoute allowed={['student']}>
            <ExamRunnerPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/student/results/:attemptId"
        element={
          <ProtectedRoute allowed={['student', 'teacher', 'admin']}>
            <AttemptResultPage />
          </ProtectedRoute>
        }
      />

      {/* Teacher Portal Routes */}
      <Route
        path="/teacher"
        element={
          <ProtectedRoute allowed={['teacher']}>
            <TeacherDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/teacher/generate"
        element={
          <ProtectedRoute allowed={['teacher', 'admin']}>
            <AIQuizGeneratorPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/teacher/quizzes"
        element={
          <ProtectedRoute allowed={['teacher', 'admin']}>
            <QuizManagementPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/teacher/quizzes/:quizId/edit"
        element={
          <ProtectedRoute allowed={['teacher', 'admin']}>
            <AIQuizGeneratorPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/teacher/students"
        element={
          <ProtectedRoute allowed={['teacher', 'admin']}>
            <TeacherStudentsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/teacher/analytics"
        element={
          <ProtectedRoute allowed={['teacher', 'admin']}>
            <TeacherAnalyticsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/teacher/proctoring"
        element={
          <ProtectedRoute allowed={['teacher', 'admin']}>
            <ProctoringReportsPage />
          </ProtectedRoute>
        }
      />

      {/* Admin Portal Routes */}
      <Route
        path="/admin"
        element={
          <ProtectedRoute allowed={['admin']}>
            <AdminDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/users"
        element={
          <ProtectedRoute allowed={['admin']}>
            <UserManagementPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/invitations"
        element={
          <ProtectedRoute allowed={['admin']}>
            <InvitationsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/audit-logs"
        element={
          <ProtectedRoute allowed={['admin']}>
            <AuditLogsPage />
          </ProtectedRoute>
        }
      />

      {/* Shared Account & Notifications */}
      <Route
        path="/settings"
        element={
          <ProtectedRoute allowed={['student', 'teacher', 'admin']}>
            <SettingsPage />
          </ProtectedRoute>
        }
      />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AccessibilityProvider>
        <ToastProvider>
          <AuthProvider>
            <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
          </AuthProvider>
        </ToastProvider>
      </AccessibilityProvider>
    </ErrorBoundary>
  );
}
