import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Clock,
  Volume2,
  Pause,
  Play,
  Square,
  Mic,
  MicOff,
  Flag,
  CheckCircle2,
  CloudCheck,
  CloudOff,
  Maximize2,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  AlertTriangle,
  X,
} from 'lucide-react';
import { useAccessibility } from '../../context/AccessibilityContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest, ApiError } from '../../services/api';
import type { ActiveAttemptPayload } from '../../types';
import { Button, ConfirmDialog, LoadingBlock } from '../../components/ui/Primitives';
import { ProctoringWebcamMonitor } from '../../components/ProctoringWebcamMonitor';
import {
  useVoiceExamAssistant,
  type VoiceOptionLabel,
  type VoiceQuestionItem,
} from '../../hooks/useVoiceExamAssistant';
import {
  ProctoringFusionEngine,
  type ProctoringAlertSignal,
  type TriggerBreakdown,
  type VisionEvaluationResult,
} from '../../services/proctoringFusionEngine';

interface LocalAnswerState {
  selectedOptionId: string | null;
  dictationNote: string;
  markedForReview: boolean;
  clientUpdatedAt: number;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function ExamRunnerPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const initialVoiceMode = Boolean(
    (location.state as { startVoiceMode?: boolean } | null)?.startVoiceMode
  );
  const {
    prefs,
    ttsSupported,
    isSpeaking,
    isPaused,
    speak,
    pauseSpeech,
    resumeSpeech,
    stopSpeech,
    sttSupported,
  } = useAccessibility();
  const { showToast } = useToast();

  const [payload, setPayload] = useState<ActiveAttemptPayload | null>(null);
  const [answers, setAnswers] = useState<Record<string, LocalAnswerState>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [loading, setLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState<'synced' | 'saving' | 'offline'>('synced');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [trustScore, setTrustScore] = useState(100);
  const [filterMode, setFilterMode] = useState<'all' | 'unanswered' | 'review'>('all');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [error, setError] = useState('');
  const [triggerBreakdown, setTriggerBreakdown] = useState<TriggerBreakdown>({
    rapid_eye_movement: 0,
    suspicious_expression: 0,
    head_turn: 0,
    tab_switch: 0,
    window_blur: 0,
    fullscreen_exit: 0,
    compound_alert: 0,
  });
  const [activeWarningBanner, setActiveWarningBanner] = useState<{
    severity: 'low' | 'medium' | 'high';
    description: string;
    correlationFlags: string[];
    timestampMs: number;
  } | null>(null);

  const answersRef = useRef(answers);
  answersRef.current = answers;
  const idempotencyKeyRef = useRef<string>(`sub-${attemptId}-${Date.now()}`);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const autoSubmitTriggeredRef = useRef(false);
  const fusionEngineRef = useRef<ProctoringFusionEngine>(new ProctoringFusionEngine());

  const draftStorageKey = attemptId ? `accessiquiz_draft_${attemptId}` : '';

  // Load attempt + crash recovery merge (server authoritative + newer local draft)
  useEffect(() => {
    if (!attemptId) return;
    let active = true;
    setLoading(true);
    apiRequest<ActiveAttemptPayload | { attempt: { status: string } }>(
      `/api/v1/exams/attempts/${attemptId}`
    )
      .then((res) => {
        if (!active) return;
        if (res.attempt.status !== 'in_progress') {
          navigate(`/student/results/${attemptId}`, { replace: true });
          return;
        }
        const activePayload = res as ActiveAttemptPayload;
        setPayload(activePayload);
        setRemainingSeconds(activePayload.attempt.remainingSeconds);
        setTrustScore(activePayload.attempt.trustScore);
        setLastSyncedAt(activePayload.attempt.lastHeartbeatAt);

        // Merge server saved answers with any newer local draft answers (crash recovery)
        const merged: Record<string, LocalAnswerState> = {};
        let localDraft: Record<string, LocalAnswerState> = {};
        try {
          const raw = localStorage.getItem(draftStorageKey);
          if (raw) localDraft = JSON.parse(raw) as Record<string, LocalAnswerState>;
        } catch {
          localDraft = {};
        }

        let recoveredFromLocal = false;
        for (const q of activePayload.questions) {
          const serverAns = q.savedAnswer;
          const localAns = localDraft[q.id];
          if (localAns && (!serverAns || localAns.clientUpdatedAt > serverAns.clientUpdatedAt)) {
            merged[q.id] = localAns;
            recoveredFromLocal = true;
          } else if (serverAns) {
            merged[q.id] = {
              selectedOptionId: serverAns.selectedOptionId,
              dictationNote: serverAns.dictationNote,
              markedForReview: serverAns.markedForReview,
              clientUpdatedAt: serverAns.clientUpdatedAt,
            };
          } else {
            merged[q.id] = {
              selectedOptionId: null,
              dictationNote: '',
              markedForReview: false,
              clientUpdatedAt: 0,
            };
          }
        }
        setAnswers(merged);
        if (recoveredFromLocal) {
          showToast({
            type: 'info',
            title: 'Draft answers recovered',
            description: 'Restored unsynced answers from your local session and synced with server.',
          });
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load examination session.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      stopSpeech();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [attemptId, draftStorageKey, navigate, showToast, stopSpeech]);

  // Persist local draft immediately (never stores answer keys)
  const updateAnswer = useCallback(
    (questionId: string, patch: Partial<LocalAnswerState>) => {
      setAnswers((prev) => {
        const current = prev[questionId] ?? {
          selectedOptionId: null,
          dictationNote: '',
          markedForReview: false,
          clientUpdatedAt: 0,
        };
        const updated: LocalAnswerState = {
          ...current,
          ...patch,
          clientUpdatedAt: Date.now(),
        };
        const next = { ...prev, [questionId]: updated };
        answersRef.current = next;
        try {
          localStorage.setItem(draftStorageKey, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors gracefully
        }
        return next;
      });
    },
    [draftStorageKey]
  );

  // Heartbeat & autosave sync to backend
  const syncWithServer = useCallback(
    async (silent = true) => {
      if (!attemptId || !payload) return;
      setSyncStatus('saving');
      try {
        const formatted = Object.entries(answersRef.current).map(([questionId, st]) => ({
          questionId,
          selectedOptionId: st.selectedOptionId,
          dictationNote: st.dictationNote,
          markedForReview: st.markedForReview,
          clientUpdatedAt: st.clientUpdatedAt,
        }));
        const res = await apiRequest<{ syncedAt: string; remainingSeconds: number }>(
          `/api/v1/exams/attempts/${attemptId}/autosave`,
          {
            method: 'PUT',
            body: {
              answers: formatted,
              cameraStatus: cameraActive ? 'active' : payload.attempt.cameraStatus,
            },
          }
        );
        setLastSyncedAt(res.syncedAt);
        setRemainingSeconds(res.remainingSeconds);
        setSyncStatus('synced');
        if (!silent) {
          showToast({ type: 'success', title: 'Answers synchronized with server' });
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 410) {
          navigate(`/student/results/${attemptId}`, { replace: true });
          return;
        }
        setSyncStatus('offline');
        if (!silent) {
          showToast({
            type: 'error',
            title: 'Sync delayed (saved locally)',
            description: 'We will retry automatically when your connection stabilizes.',
          });
        }
      }
    },
    [attemptId, payload, cameraActive, navigate, showToast]
  );

  // 15-second heartbeat synchronization interval
  useEffect(() => {
    if (!payload) return;
    const interval = window.setInterval(() => {
      void syncWithServer(true);
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [payload, syncWithServer]);

  // Final submission handler (atomic & idempotent)
  const submitExamination = useCallback(
    async (isAutoTimeout = false) => {
      if (!attemptId || submitting) return;
      setSubmitting(true);
      stopSpeech();
      try {
        const formatted = Object.entries(answersRef.current).map(([questionId, st]) => ({
          questionId,
          selectedOptionId: st.selectedOptionId,
          dictationNote: st.dictationNote,
          markedForReview: st.markedForReview,
          clientUpdatedAt: st.clientUpdatedAt,
        }));
        await apiRequest(`/api/v1/exams/attempts/${attemptId}/submit`, {
          method: 'POST',
          body: {
            idempotencyKey: idempotencyKeyRef.current,
            answers: formatted,
          },
        });
        try {
          localStorage.removeItem(draftStorageKey);
        } catch {
          // ignore
        }
        showToast({
          type: 'success',
          title: isAutoTimeout ? 'Time expired — exam submitted' : 'Examination submitted',
          description: 'Your answers have been graded authoritatively on the server.',
        });
        navigate(`/student/results/${attemptId}`, { replace: true });
      } catch (err) {
        if (err instanceof ApiError && (err.status === 409 || err.status === 410)) {
          navigate(`/student/results/${attemptId}`, { replace: true });
          return;
        }
        showToast({
          type: 'error',
          title: 'Submission failed',
          description: err instanceof Error ? err.message : 'Please retry submission.',
        });
        setSubmitting(false);
      }
    },
    [attemptId, submitting, stopSpeech, draftStorageKey, showToast, navigate]
  );

  // Server-anchored visual countdown ticker (re-synced every 15s heartbeat)
  useEffect(() => {
    if (!payload) return;
    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          if (!autoSubmitTriggeredRef.current) {
            autoSubmitTriggeredRef.current = true;
            void submitExamination(true);
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [payload, submitExamination]);

  const accommodatedBaseline = Boolean(
    prefs.extraTimePercent > 0 || prefs.reducedMotion || prefs.accommodationNote.trim()
  );

  const voiceQuestions: VoiceQuestionItem[] = useMemo(() => {
    if (!payload) return [];
    return payload.questions.map((q) => ({
      id: q.id,
      question: q.prompt,
      options: q.options
        .filter((o): o is typeof o & { displayLabel: VoiceOptionLabel } =>
          o.displayLabel === 'A' ||
          o.displayLabel === 'B' ||
          o.displayLabel === 'C' ||
          o.displayLabel === 'D'
        )
        .map((o) => ({ label: o.displayLabel, text: o.text })),
    }));
  }, [payload]);

  const handleVoiceSelectAnswer = useCallback(
    (questionId: string, optionLabel: VoiceOptionLabel) => {
      const q = payload?.questions.find((item) => item.id === questionId);
      const found = q?.options.find((o) => o.displayLabel === optionLabel);
      if (!found) return;
      updateAnswer(questionId, { selectedOptionId: found.id });
      showToast({ type: 'success', title: `Voice selected Option ${optionLabel}` });
    },
    [payload, updateAnswer, showToast]
  );

  const handleVoiceNextQuestion = useCallback(() => {
    setCurrentIdx((prev) => {
      if (!payload) return prev;
      return Math.min(payload.questions.length - 1, prev + 1);
    });
  }, [payload]);

  const handleVoicePreviousQuestion = useCallback(() => {
    setCurrentIdx((prev) => Math.max(0, prev - 1));
  }, []);

  const handleVoiceSubmitExam = useCallback(() => {
    void submitExamination(false);
  }, [submitExamination]);

  const voiceAssistant = useVoiceExamAssistant({
    questions: voiceQuestions,
    currentIndex: currentIdx,
    isQuizStarted: Boolean(payload && payload.questions[currentIdx]),
    onStartQuiz: () => {},
    onSelectAnswer: handleVoiceSelectAnswer,
    onNextQuestion: handleVoiceNextQuestion,
    onPreviousQuestion: handleVoicePreviousQuestion,
    onSubmitExam: handleVoiceSubmitExam,
    speechRate: prefs.ttsRate || 0.95,
    initialVoiceMode,
    autoAdvanceDelayMs: 1500,
  });

  // Privacy-conscious proctoring monitors (only active when enabled & consented)
  const logProctoringEvent = useCallback(
    async (
      eventType: string,
      description?: string,
      metadata?: Record<string, string | number | boolean>,
      correlationFlags?: string[],
      evidenceSummary?: Record<string, string | number | boolean>
    ) => {
      if (!attemptId || !payload?.attempt.proctoringEnabled) return;
      try {
        const res = await apiRequest<{ trustScore: number }>('/api/v1/proctoring/events', {
          method: 'POST',
          body: {
            attemptId,
            eventType,
            description,
            correlationFlags,
            evidenceSummary,
            metadata: {
              ...(metadata ?? {}),
              assistiveToolActive:
                (prefs.ttsEnabled && isSpeaking) || voiceAssistant.voiceModeActive,
              dictatingActive: dictating || voiceAssistant.voiceModeActive,
              accommodatedBaseline,
            },
          },
        });
        setTrustScore(res.trustScore);
      } catch {
        // Non-blocking telemetry
      }
    },
    [
      attemptId,
      payload,
      prefs.ttsEnabled,
      isSpeaking,
      voiceAssistant.voiceModeActive,
      dictating,
      accommodatedBaseline,
    ]
  );

  const dispatchFusionAlerts = useCallback(
    (alerts: ProctoringAlertSignal[]) => {
      if (alerts.length === 0) return;
      setTriggerBreakdown(fusionEngineRef.current.getBreakdown());

      for (const alert of alerts) {
        void logProctoringEvent(
          alert.eventType,
          alert.description,
          alert.evidenceSummary,
          alert.correlationFlags,
          alert.evidenceSummary
        );

        if (
          alert.eventType === 'compound_alert' ||
          alert.eventType === 'rapid_eye_movement' ||
          alert.eventType === 'suspicious_expression' ||
          alert.eventType === 'head_turn' ||
          alert.eventType === 'tab_switch' ||
          alert.eventType === 'multiple_faces_detected'
        ) {
          setActiveWarningBanner({
            severity: alert.severity,
            description: alert.description,
            correlationFlags: alert.correlationFlags,
            timestampMs: alert.timestampMs,
          });
          showToast({
            type: alert.severity === 'high' ? 'error' : 'info',
            title:
              alert.eventType === 'compound_alert'
                ? 'High-Risk Integrity Alert'
                : 'Integrity Monitor Warning',
            description: alert.description,
          });
        }
      }
    },
    [logProctoringEvent, showToast]
  );

  const handleVisionAlerts = useCallback(
    (result: VisionEvaluationResult) => {
      setTriggerBreakdown(result.breakdown);
      dispatchFusionAlerts(result.alerts);
    },
    [dispatchFusionAlerts]
  );

  useEffect(() => {
    if (!payload?.attempt.proctoringEnabled) return;

    const a11yCtx = {
      accommodatedBaseline,
      ttsSpeaking: (prefs.ttsEnabled && isSpeaking) || voiceAssistant.voiceModeActive,
      dictating: dictating || voiceAssistant.voiceModeActive,
    };

    const onVisibility = () => {
      if (document.hidden) {
        const signals = fusionEngineRef.current.ingestSystemTrigger(
          'tab_switch',
          'Browser tab hidden during active examination.',
          Date.now(),
          a11yCtx
        );
        dispatchFusionAlerts(signals);
      }
    };
    const onBlur = () => {
      const signals = fusionEngineRef.current.ingestSystemTrigger(
        'window_blur',
        'Browser window lost focus during active examination.',
        Date.now(),
        a11yCtx
      );
      dispatchFusionAlerts(signals);
    };
    const onCopyPaste = (e: ClipboardEvent) => {
      const signals = fusionEngineRef.current.ingestSystemTrigger(
        'copy_paste_attempt',
        `Clipboard ${e.type} action detected during examination.`,
        Date.now(),
        a11yCtx
      );
      dispatchFusionAlerts(signals);
    };
    const onFullscreen = () => {
      if (!document.fullscreenElement) {
        const signals = fusionEngineRef.current.ingestSystemTrigger(
          'fullscreen_exit',
          'Exited fullscreen mode during examination.',
          Date.now(),
          a11yCtx
        );
        dispatchFusionAlerts(signals);
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    document.addEventListener('copy', onCopyPaste);
    document.addEventListener('paste', onCopyPaste);
    document.addEventListener('fullscreenchange', onFullscreen);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('copy', onCopyPaste);
      document.removeEventListener('paste', onCopyPaste);
      document.removeEventListener('fullscreenchange', onFullscreen);
    };
  }, [
    payload,
    accommodatedBaseline,
    prefs.ttsEnabled,
    isSpeaking,
    dictating,
    voiceAssistant.voiceModeActive,
    dispatchFusionAlerts,
  ]);

  // Optional local-only webcam stream when consented (zero frames persisted or uploaded)
  useEffect(() => {
    if (
      !payload?.attempt.proctoringEnabled ||
      !payload.attempt.proctoringConsentGiven ||
      payload.attempt.alternativePathUsed
    ) {
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) return;

    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 360 } }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
        setCameraActive(true);
        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) {
          videoTrack.onended = () => {
            setCameraActive(false);
            void logProctoringEvent(
              'camera_brief_disconnect',
              'Webcam feed interrupted (zero penalty).'
            );
          };
        }
      })
      .catch(() => {
        setCameraActive(false);
        void logProctoringEvent(
          'camera_unavailable',
          'Camera unavailable in browser environment (zero penalty).'
        );
      });

    return () => {
      cancelled = true;
    };
  }, [payload, logProctoringEvent]);

  const currentQuestion = payload?.questions[currentIdx];

  // Keyboard shortcuts (ArrowRight/ArrowLeft for navigation when not typing in textarea)
  useEffect(() => {
    if (!payload) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) return;
      if (e.key === 'ArrowRight' && currentIdx < payload.questions.length - 1) {
        setCurrentIdx((i) => i + 1);
      } else if (e.key === 'ArrowLeft' && currentIdx > 0) {
        setCurrentIdx((i) => i - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [payload, currentIdx]);

  // Speech-to-Text dictation for accessible answering & notes
  const toggleDictation = () => {
    if (!sttSupported || !currentQuestion) return;
    if (dictating && recognitionRef.current) {
      recognitionRef.current.stop();
      setDictating(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return;

    const rec = new Ctor();
    rec.continuous = false;
    rec.interimResults = false;
    rec.lang = 'en-US';
    rec.onresult = (event) => {
      const transcript = Array.from({ length: event.results.length })
        .map((_, i) => event.results[i][0].transcript)
        .join(' ')
        .trim();
      if (!transcript) return;

      // Support voice selection like "select option B" or "choose C"
      const optionMatch = transcript.match(/\b(?:option|choice|select|answer)\s+([abcd])\b/i);
      if (optionMatch) {
        const letter = optionMatch[1].toUpperCase();
        const found = currentQuestion.options.find((o) => o.displayLabel === letter);
        if (found) {
          updateAnswer(currentQuestion.id, { selectedOptionId: found.id });
          showToast({ type: 'success', title: `Voice selected Option ${letter}` });
        }
      }

      const existingNote = answersRef.current[currentQuestion.id]?.dictationNote ?? '';
      updateAnswer(currentQuestion.id, {
        dictationNote: existingNote ? `${existingNote} ${transcript}` : transcript,
      });
    };
    rec.onerror = () => setDictating(false);
    rec.onend = () => setDictating(false);
    recognitionRef.current = rec;
    setDictating(true);
    rec.start();
  };

  const answeredCount = useMemo(() => {
    if (!payload) return 0;
    return payload.questions.filter((q) => Boolean(answers[q.id]?.selectedOptionId)).length;
  }, [payload, answers]);

  const reviewCount = useMemo(() => {
    if (!payload) return 0;
    return payload.questions.filter((q) => Boolean(answers[q.id]?.markedForReview)).length;
  }, [payload, answers]);

  const filteredQuestions = useMemo(() => {
    if (!payload) return [];
    return payload.questions
      .map((q, index) => ({ q, index }))
      .filter(({ q }) => {
        if (filterMode === 'unanswered') return !answers[q.id]?.selectedOptionId;
        if (filterMode === 'review') return Boolean(answers[q.id]?.markedForReview);
        return true;
      });
  }, [payload, answers, filterMode]);

  if (loading) {
    return (
      <main className="min-h-screen bg-slate-50 dark:bg-slate-950 p-6 sm:p-10 max-w-5xl mx-auto">
        <LoadingBlock rows={6} />
      </main>
    );
  }

  if (!payload || !currentQuestion) {
    return (
      <main className="min-h-screen bg-slate-50 dark:bg-slate-950 p-8 max-w-xl mx-auto">
        <div role="alert" className="rounded-xl border border-red-300 bg-white dark:bg-slate-900 p-6 space-y-4">
          <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Examination session unavailable
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{error}</p>
          <Button onClick={() => navigate('/student')}>Return to Student Dashboard</Button>
        </div>
      </main>
    );
  }

  const currentAns = answers[currentQuestion.id] ?? {
    selectedOptionId: null,
    dictationNote: '',
    markedForReview: false,
    clientUpdatedAt: 0,
  };

  const readCurrentQuestion = () => {
    const text = [
      `Question ${currentQuestion.displayNumber} of ${payload.questions.length}.`,
      currentQuestion.prompt,
      ...currentQuestion.options.map((o) => `Option ${o.displayLabel}: ${o.text}.`),
    ].join(' ');
    speak(text);
  };

  const enterFullscreen = () => {
    if (document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen().catch(() => {});
    }
  };

  const timeCritical = remainingSeconds <= 300;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <a href="#exam-question" className="skip-link">
        Skip to current question
      </a>

      {/* Focused Examination Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
            {payload.attempt.title}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {payload.attempt.subject} · Question {currentIdx + 1} of {payload.questions.length} ·{' '}
            {answeredCount} answered
          </p>
        </div>

        <div className="flex items-center gap-3 sm:gap-5 shrink-0">
          {/* Save status */}
          <button
            type="button"
            onClick={() => void syncWithServer(false)}
            className="hidden md:inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 hover:text-indigo-700 cursor-pointer"
            title="Click to sync answers now"
          >
            {syncStatus === 'offline' ? (
              <CloudOff className="w-4 h-4 text-amber-700 dark:text-amber-400" aria-hidden="true" />
            ) : (
              <CloudCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
            )}
            <span>
              {syncStatus === 'saving' && 'Saving…'}
              {syncStatus === 'synced' &&
                `Saved ${lastSyncedAt ? new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}`}
              {syncStatus === 'offline' && 'Saved locally · Retry'}
            </span>
          </button>

          {/* Server-Synced Countdown */}
          <div
            role="timer"
            aria-live="off"
            aria-label={`Time remaining ${formatTimer(remainingSeconds)}`}
            className={`inline-flex items-center gap-1.5 font-mono tabular-nums text-sm sm:text-base font-bold px-3 py-1.5 rounded-lg border ${
              timeCritical
                ? 'border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300'
                : 'border-slate-200 bg-slate-50 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
            }`}
          >
            <Clock className="w-4 h-4" aria-hidden="true" />
            <span>{formatTimer(remainingSeconds)}</span>
          </div>

          <Button size="sm" onClick={() => setConfirmOpen(true)}>
            Submit Exam
          </Button>
        </div>
      </header>

      {/* Accessible Live Proctoring Warning Banner */}
      {activeWarningBanner && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-8 pt-4">
          <div
            role="alert"
            aria-live="assertive"
            className={`rounded-xl border px-4 py-3 flex items-start justify-between gap-3 ${
              activeWarningBanner.severity === 'high'
                ? 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200'
                : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200'
            }`}
          >
            <div className="flex items-start gap-2.5 text-sm">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">
                  {activeWarningBanner.severity === 'high'
                    ? 'High-Risk Compound Integrity Alert'
                    : 'Integrity Monitoring Notice'}
                </p>
                <p className="text-xs mt-0.5">{activeWarningBanner.description}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveWarningBanner(null)}
              aria-label="Dismiss warning notice"
              className="p-1 rounded-md hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Main Two-Column Exam Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Active Question Stage */}
        <section
          id="exam-question"
          tabIndex={-1}
          aria-labelledby="question-heading"
          className="lg:col-span-8 hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-6 focus:outline-none"
        >
          {/* Question Header + TTS Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Question <span className="font-mono font-semibold">{currentQuestion.displayNumber}</span> ·{' '}
              {currentQuestion.topic} · {currentQuestion.points} pts · {currentQuestion.difficulty}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!voiceAssistant.voiceModeActive ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={voiceAssistant.turnVoiceOn}
                  aria-pressed={false}
                >
                  <Mic className="w-4 h-4" aria-hidden="true" />
                  <span>Voice ON [V]</span>
                </Button>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={voiceAssistant.turnVoiceOff}
                    aria-pressed={true}
                  >
                    <MicOff className="w-4 h-4" aria-hidden="true" />
                    <span>Voice OFF [X]</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={voiceAssistant.repeatCurrentQuestion}
                  >
                    <RefreshCw className="w-4 h-4" aria-hidden="true" />
                    <span>Repeat [R]</span>
                  </Button>
                </>
              )}

              {ttsSupported && (
                <div className="inline-flex items-center gap-1">
                  <Button size="sm" variant="secondary" onClick={readCurrentQuestion}>
                    <Volume2 className="w-4 h-4" aria-hidden="true" />
                    <span>Read Aloud</span>
                  </Button>
                  {isSpeaking && !isPaused && (
                    <Button size="sm" variant="secondary" onClick={pauseSpeech} aria-label="Pause speech">
                      <Pause className="w-4 h-4" />
                    </Button>
                  )}
                  {isSpeaking && isPaused && (
                    <Button size="sm" variant="secondary" onClick={resumeSpeech} aria-label="Resume speech">
                      <Play className="w-4 h-4" />
                    </Button>
                  )}
                  {isSpeaking && (
                    <Button size="sm" variant="secondary" onClick={stopSpeech} aria-label="Stop speech">
                      <Square className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              )}

              <Button
                size="sm"
                variant={currentAns.markedForReview ? 'primary' : 'secondary'}
                onClick={() =>
                  updateAnswer(currentQuestion.id, {
                    markedForReview: !currentAns.markedForReview,
                  })
                }
              >
                <Flag className="w-4 h-4" aria-hidden="true" />
                <span>{currentAns.markedForReview ? 'Marked for Review' : 'Mark for Review'}</span>
              </Button>
            </div>
          </div>

          {/* High-Contrast Keyboard Shortcut Bar & Continuous Voice Status */}
          <div
            role="region"
            aria-label="Voice assistant status and keyboard shortcuts"
            aria-live="polite"
            className={`rounded-lg border px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
              voiceAssistant.voiceModeActive
                ? 'border-indigo-400 bg-slate-900 text-white dark:border-indigo-500 dark:bg-slate-950 dark:text-slate-100'
                : 'border-slate-300 bg-slate-900 text-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              {voiceAssistant.isListening ? (
                <Mic className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 text-indigo-300 shrink-0" aria-hidden="true" />
              )}
              <span>{voiceAssistant.statusMessage}</span>
            </span>
            <span className="font-mono font-semibold text-[11px] text-indigo-200 shrink-0">
              [S] Start Quiz · [V] Voice ON · [X] Voice OFF · [R] Repeat
            </span>
          </div>

          <h1
            id="question-heading"
            className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-slate-100 leading-relaxed"
          >
            {currentQuestion.prompt}
          </h1>

          {/* Accessible Radio Group Options */}
          <fieldset className="space-y-3">
            <legend className="sr-only">Answer choices for question {currentQuestion.displayNumber}</legend>
            {currentQuestion.options.map((opt) => {
              const selected = currentAns.selectedOptionId === opt.id;
              return (
                <label
                  key={opt.id}
                  className={`flex items-start gap-3.5 p-4 rounded-xl border cursor-pointer transition-colors min-h-[56px] ${
                    selected
                      ? 'border-indigo-700 bg-indigo-50/70 dark:border-indigo-400 dark:bg-indigo-950/50'
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                  }`}
                >
                  <input
                    type="radio"
                    name={`question-${currentQuestion.id}`}
                    value={opt.id}
                    checked={selected}
                    onChange={() =>
                      updateAnswer(currentQuestion.id, { selectedOptionId: opt.id })
                    }
                    className="w-5 h-5 mt-0.5 accent-indigo-700 shrink-0"
                  />
                  <span className="font-mono text-sm font-bold text-indigo-800 dark:text-indigo-300 shrink-0">
                    {opt.displayLabel}.
                  </span>
                  <span className="text-sm sm:text-base text-slate-900 dark:text-slate-100 leading-relaxed">
                    {opt.text}
                  </span>
                </label>
              );
            })}
          </fieldset>

          {/* Accessible Dictation & Scratchpad Box (Speech-to-Text + Keyboard Fallback) */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="dictation-notes"
                className="text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Voice Dictation / Working Notes (Review & Edit Anytime)
              </label>
              {sttSupported ? (
                <Button
                  size="sm"
                  variant={dictating ? 'danger' : 'secondary'}
                  onClick={toggleDictation}
                >
                  {dictating ? (
                    <>
                      <MicOff className="w-4 h-4" aria-hidden="true" />
                      <span>Stop Dictation</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-4 h-4" aria-hidden="true" />
                      <span>Dictate Answer or Note</span>
                    </>
                  )}
                </Button>
              ) : (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Browser Speech-to-Text unavailable · Keyboard entry active
                </span>
              )}
            </div>
            <textarea
              id="dictation-notes"
              rows={2}
              value={currentAns.dictationNote}
              onChange={(e) =>
                updateAnswer(currentQuestion.id, { dictationNote: e.target.value })
              }
              placeholder='Type notes or dictate phrases like "Select Option B" (requires microphone permission).'
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          {/* Question Navigation Footer */}
          <div className="flex items-center justify-between pt-4 border-t border-slate-200 dark:border-slate-800">
            <Button
              variant="secondary"
              disabled={currentIdx === 0}
              onClick={() => {
                stopSpeech();
                setCurrentIdx((i) => Math.max(0, i - 1));
              }}
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              <span>Previous</span>
            </Button>

            {prefs.keyboardHints && (
              <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400">
                Tip: Use Left / Right arrow keys to move between questions
              </span>
            )}

            {currentIdx < payload.questions.length - 1 ? (
              <Button
                onClick={() => {
                  stopSpeech();
                  setCurrentIdx((i) => Math.min(payload.questions.length - 1, i + 1));
                }}
              >
                <span>Next Question</span>
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </Button>
            ) : (
              <Button onClick={() => setConfirmOpen(true)}>
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>Review & Submit</span>
              </Button>
            )}
          </div>
        </section>

        {/* Right: Navigator & Privacy-Conscious Proctoring Panel */}
        <aside className="lg:col-span-4 space-y-6">
          <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Question Navigator
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                {answeredCount}/{payload.questions.length} done
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'unanswered', label: `Open (${payload.questions.length - answeredCount})` },
                  { id: 'review', label: `Flagged (${reviewCount})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterMode(f.id)}
                  className={`min-h-[34px] rounded-md text-xs font-medium cursor-pointer ${
                    filterMode === f.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-5 gap-2">
              {filteredQuestions.map(({ q, index }) => {
                const st = answers[q.id];
                const isAnswered = Boolean(st?.selectedOptionId);
                const isFlagged = Boolean(st?.markedForReview);
                const isCurrent = index === currentIdx;

                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => {
                      stopSpeech();
                      setCurrentIdx(index);
                    }}
                    aria-label={`Question ${q.displayNumber}${isAnswered ? ', answered' : ', unanswered'}${isFlagged ? ', marked for review' : ''}`}
                    className={`min-h-[42px] rounded-lg border text-xs font-mono font-semibold flex flex-col items-center justify-center cursor-pointer transition-colors ${
                      isCurrent
                        ? 'border-indigo-700 bg-indigo-700 text-white'
                        : isFlagged
                        ? 'border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
                        : isAnswered
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span>{q.displayNumber}</span>
                    {isFlagged && <span className="text-[9px] leading-none">FLAG</span>}
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Autosave every 15s</span>
              <button
                type="button"
                onClick={() => void syncWithServer(false)}
                className="inline-flex items-center gap-1 text-indigo-700 dark:text-indigo-400 font-medium hover:underline cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sync Now</span>
              </button>
            </div>
          </div>

          {/* Transparent Proctoring Status Card */}
          {payload.attempt.proctoringEnabled && (
            <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <ShieldCheck className="w-4 h-4 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
                  Integrity Status
                </span>
                <span className="font-mono tabular-nums text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Trust {trustScore}/100
                </span>
              </div>

              {payload.attempt.alternativePathUsed ? (
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Alternative non-camera assessment path active (zero penalty). Tab & focus signals:{' '}
                  <span className="font-mono tabular-nums">
                    Tab {triggerBreakdown.tab_switch} · Blur {triggerBreakdown.window_blur}
                  </span>
                </p>
              ) : (
                <ProctoringWebcamMonitor
                  active={Boolean(payload.attempt.proctoringEnabled && payload.attempt.proctoringConsentGiven)}
                  cameraActive={cameraActive}
                  videoRef={videoRef}
                  fusionEngine={fusionEngineRef.current}
                  accommodatedBaseline={accommodatedBaseline}
                  ttsSpeaking={(prefs.ttsEnabled && isSpeaking) || voiceAssistant.voiceModeActive}
                  dictating={dictating || voiceAssistant.voiceModeActive}
                  onAlerts={handleVisionAlerts}
                  breakdown={triggerBreakdown}
                  liveWarning={activeWarningBanner}
                />
              )}

              <Button variant="secondary" size="sm" onClick={enterFullscreen} className="w-full">
                <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Enter Fullscreen Mode</span>
              </Button>
            </div>
          )}
        </aside>
      </main>

      <ConfirmDialog
        open={confirmOpen}
        title="Submit examination now?"
        description={`You have answered ${answeredCount} of ${payload.questions.length} questions${
          reviewCount > 0 ? ` (${reviewCount} still marked for review)` : ''
        }. Once submitted, your answers are graded immediately on the server and cannot be changed.`}
        confirmLabel="Submit Examination"
        variant="primary"
        loading={submitting}
        onConfirm={() => void submitExamination(false)}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
