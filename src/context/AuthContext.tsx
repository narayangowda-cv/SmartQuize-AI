import React, { createContext, useCallback, useContext, useState } from 'react';
import type { UserProfile } from '../types';
import { apiRequest, setAccessToken } from '../services/api';
import { useAccessibility } from './AccessibilityContext';

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<UserProfile>;
  registerStudent: (payload: {
    fullName: string;
    email: string;
    password: string;
    department?: string;
    studentIdNumber?: string;
  }) => Promise<UserProfile>;
  registerTeacher: (payload: {
    fullName: string;
    email: string;
    password: string;
    department?: string;
    invitationCode: string;
  }) => Promise<UserProfile>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const { hydrateFromProfile, stopSpeech } = useAccessibility();

  const applySession = useCallback(
    (token: string, profile: UserProfile) => {
      setAccessToken(token);
      setUser(profile);
      hydrateFromProfile(profile.accessibility);
    },
    [hydrateFromProfile]
  );

  const login = useCallback(
    async (email: string, password: string) => {
      setLoading(true);
      try {
        const res = await apiRequest<{ accessToken: string; user: UserProfile }>(
          '/api/v1/auth/login',
          { method: 'POST', body: { email, password } }
        );
        applySession(res.accessToken, res.user);
        return res.user;
      } finally {
        setLoading(false);
      }
    },
    [applySession]
  );

  const registerStudent = useCallback(
    async (payload: {
      fullName: string;
      email: string;
      password: string;
      department?: string;
      studentIdNumber?: string;
    }) => {
      setLoading(true);
      try {
        const res = await apiRequest<{ accessToken: string; user: UserProfile }>(
          '/api/v1/auth/register/student',
          { method: 'POST', body: payload }
        );
        applySession(res.accessToken, res.user);
        return res.user;
      } finally {
        setLoading(false);
      }
    },
    [applySession]
  );

  const registerTeacher = useCallback(
    async (payload: {
      fullName: string;
      email: string;
      password: string;
      department?: string;
      invitationCode: string;
    }) => {
      setLoading(true);
      try {
        const res = await apiRequest<{ accessToken: string; user: UserProfile }>(
          '/api/v1/auth/register/teacher',
          { method: 'POST', body: payload }
        );
        applySession(res.accessToken, res.user);
        return res.user;
      } finally {
        setLoading(false);
      }
    },
    [applySession]
  );

  const logout = useCallback(async () => {
    stopSpeech();
    try {
      await apiRequest('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session even if server already expired the token
    }
    setAccessToken(null);
    setUser(null);
  }, [stopSpeech]);

  const refreshProfile = useCallback(async () => {
    const res = await apiRequest<{ user: UserProfile }>('/api/v1/auth/me');
    setUser(res.user);
    hydrateFromProfile(res.user.accessibility);
  }, [hydrateFromProfile]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        registerStudent,
        registerTeacher,
        logout,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
