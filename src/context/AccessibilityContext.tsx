import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { AccessibilityPreferences } from '../types';
import { apiRequest, getAccessToken } from '../services/api';

const DEFAULT_PREFS: AccessibilityPreferences = {
  fontSize: 'md',
  dyslexiaFont: false,
  highContrast: false,
  reducedMotion: false,
  ttsEnabled: true,
  ttsRate: 1.0,
  sttEnabled: true,
  extraTimePercent: 0,
  keyboardHints: true,
  accommodationNote: '',
};

interface AccessibilityContextValue {
  prefs: AccessibilityPreferences;
  darkMode: boolean;
  setDarkMode: (enabled: boolean) => void;
  updatePrefs: (patch: Partial<AccessibilityPreferences>, persist?: boolean) => Promise<void>;
  hydrateFromProfile: (profilePrefs: AccessibilityPreferences | null) => void;
  // Text-to-Speech controls
  ttsSupported: boolean;
  isSpeaking: boolean;
  isPaused: boolean;
  speak: (text: string) => void;
  pauseSpeech: () => void;
  resumeSpeech: () => void;
  stopSpeech: () => void;
  // Speech-to-Text capability detection
  sttSupported: boolean;
}

const AccessibilityContext = createContext<AccessibilityContextValue | null>(null);

export function AccessibilityProvider({ children }: { children: React.ReactNode }) {
  const [prefs, setPrefs] = useState<AccessibilityPreferences>(DEFAULT_PREFS);
  const [darkMode, setDarkModeState] = useState<boolean>(false);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const sttSupported =
    typeof window !== 'undefined' &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);

  // Sync DOM classes & data attributes immediately whenever preferences change
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.fontSize = prefs.fontSize;
    root.classList.toggle('dyslexia-mode', prefs.dyslexiaFont);
    root.classList.toggle('high-contrast', prefs.highContrast);
    root.classList.toggle('reduced-motion', prefs.reducedMotion);
    root.classList.toggle('dark', darkMode);
  }, [prefs, darkMode]);

  const setDarkMode = useCallback((enabled: boolean) => {
    setDarkModeState(enabled);
  }, []);

  const hydrateFromProfile = useCallback((profilePrefs: AccessibilityPreferences | null) => {
    if (profilePrefs) {
      setPrefs(profilePrefs);
    }
  }, []);

  const updatePrefs = useCallback(
    async (patch: Partial<AccessibilityPreferences>, persist = true) => {
      let nextState = DEFAULT_PREFS;
      setPrefs((prev) => {
        nextState = { ...prev, ...patch };
        return nextState;
      });

      if (persist && getAccessToken()) {
        await apiRequest('/api/v1/accessibility/preferences', {
          method: 'PUT',
          body: nextState,
        });
      }
    },
    []
  );

  const stopSpeech = useCallback(() => {
    if (!ttsSupported) return;
    window.speechSynthesis.cancel();
    utteranceRef.current = null;
    setIsSpeaking(false);
    setIsPaused(false);
  }, [ttsSupported]);

  const speak = useCallback(
    (text: string) => {
      if (!ttsSupported || !text.trim()) return;
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = prefs.ttsRate;
      utterance.onstart = () => {
        setIsSpeaking(true);
        setIsPaused(false);
      };
      utterance.onend = () => {
        setIsSpeaking(false);
        setIsPaused(false);
      };
      utterance.onerror = () => {
        setIsSpeaking(false);
        setIsPaused(false);
      };
      utteranceRef.current = utterance;
      window.speechSynthesis.speak(utterance);
    },
    [ttsSupported, prefs.ttsRate]
  );

  const pauseSpeech = useCallback(() => {
    if (!ttsSupported || !window.speechSynthesis.speaking) return;
    window.speechSynthesis.pause();
    setIsPaused(true);
  }, [ttsSupported]);

  const resumeSpeech = useCallback(() => {
    if (!ttsSupported || !window.speechSynthesis.paused) return;
    window.speechSynthesis.resume();
    setIsPaused(false);
  }, [ttsSupported]);

  useEffect(() => {
    return () => {
      if (ttsSupported) {
        window.speechSynthesis.cancel();
      }
    };
  }, [ttsSupported]);

  return (
    <AccessibilityContext.Provider
      value={{
        prefs,
        darkMode,
        setDarkMode,
        updatePrefs,
        hydrateFromProfile,
        ttsSupported,
        isSpeaking,
        isPaused,
        speak,
        pauseSpeech,
        resumeSpeech,
        stopSpeech,
        sttSupported,
      }}
    >
      {children}
    </AccessibilityContext.Provider>
  );
}

export function useAccessibility(): AccessibilityContextValue {
  const ctx = useContext(AccessibilityContext);
  if (!ctx) {
    throw new Error('useAccessibility must be used within AccessibilityProvider');
  }
  return ctx;
}
