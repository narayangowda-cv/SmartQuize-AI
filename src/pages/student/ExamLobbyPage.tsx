import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Camera,
  CameraOff,
  Clock,
  ShieldCheck,
  Volume2,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  Mic,
} from 'lucide-react';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { useAccessibility } from '../../context/AccessibilityContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest, ApiError } from '../../services/api';
import type { ActiveAttemptPayload } from '../../types';
import { Button, LoadingBlock } from '../../components/ui/Primitives';
import { useVoiceExamAssistant } from '../../hooks/useVoiceExamAssistant';

interface LobbyQuiz {
  id: string;
  teacherName: string;
  title: string;
  subject: string;
  description: string;
  instructions: string;
  durationMinutes: number;
  maxAttempts: number;
  passPercentage: number;
  proctoringEnabled: boolean;
  allowAlternativePath: boolean;
  releaseResultsImmediately: boolean;
  questionCount: number;
  totalPoints: number;
}

export function ExamLobbyPage() {
  const { quizId } = useParams<{ quizId: string }>();
  const navigate = useNavigate();
  const { prefs, speak, stopSpeech, ttsSupported } = useAccessibility();
  const { showToast } = useToast();

  const [quiz, setQuiz] = useState<LobbyQuiz | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');

  const [consentChecked, setConsentChecked] = useState(false);
  const [useAlternativePath, setUseAlternativePath] = useState(false);
  const [startInVoiceMode, setStartInVoiceMode] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<'not_requested' | 'active' | 'denied' | 'unavailable'>('not_requested');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const consentInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!quizId) return;
    apiRequest<{ quiz: LobbyQuiz }>(`/api/v1/quizzes/${quizId}`)
      .then((res) => setQuiz(res.quiz))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load examination.'))
      .finally(() => setLoading(false));

    return () => {
      stopSpeech();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [quizId, stopSpeech]);

  const checkCamera = async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraStatus('unavailable');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setCameraStatus('active');
    } catch {
      setCameraStatus('denied');
    }
  };

  const canStart =
    Boolean(quiz) &&
    (!quiz?.proctoringEnabled || consentChecked || (quiz.allowAlternativePath && useAlternativePath));

  const handleLaunch = React.useCallback(
    async (launchInVoiceMode = startInVoiceMode) => {
      if (!quizId || !quiz || starting) return;
      setError('');
      setStarting(true);
      try {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        const payload = await apiRequest<ActiveAttemptPayload>(`/api/v1/exams/${quizId}/start`, {
          method: 'POST',
          body: {
            proctoringConsentGiven: !quiz.proctoringEnabled || consentChecked,
            alternativePathUsed: quiz.proctoringEnabled && useAlternativePath,
            cameraStatus,
          },
        });
        navigate(`/exam/run/${payload.attempt.id}`, {
          state: { startVoiceMode: launchInVoiceMode },
        });
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : 'Could not start examination.';
        setError(msg);
        showToast({ type: 'error', title: 'Unable to start exam', description: msg });
      } finally {
        setStarting(false);
      }
    },
    [
      quizId,
      quiz,
      starting,
      startInVoiceMode,
      consentChecked,
      useAlternativePath,
      cameraStatus,
      navigate,
      showToast,
    ]
  );

  const handleShortcutStart = React.useCallback(() => {
    if (!quiz || starting) return;
    if (!canStart) {
      consentInputRef.current?.focus();
      speak(
        'Before starting, please check the privacy proctoring consent box or select the alternative assessment path, then press S again.'
      );
      return;
    }
    void handleLaunch(true);
  }, [quiz, starting, canStart, handleLaunch, speak]);

  useVoiceExamAssistant({
    questions: [],
    currentIndex: 0,
    isQuizStarted: false,
    onStartQuiz: handleShortcutStart,
    onSelectAnswer: () => {},
    onNextQuestion: () => {},
    onSubmitExam: () => {},
    speechRate: prefs.ttsRate || 0.95,
  });

  const extraMinutes = quiz ? Math.ceil((quiz.durationMinutes * prefs.extraTimePercent) / 100) : 0;
  const totalMinutes = quiz ? quiz.durationMinutes + extraMinutes : 0;

  return (
    <DashboardLayout title="Examination Briefing">
      <div className="max-w-4xl mx-auto space-y-6">
        <Button variant="ghost" size="sm" onClick={() => navigate('/student')}>
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Dashboard</span>
        </Button>

        {loading ? (
          <LoadingBlock rows={6} />
        ) : !quiz ? (
          <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-6 text-sm text-red-800">
            {error || 'Examination not found.'}
          </div>
        ) : (
          <>
            <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {quiz.subject} · {quiz.teacherName} · {quiz.questionCount} questions · {quiz.totalPoints} points
                  </p>
                  <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
                    {quiz.title}
                  </h1>
                </div>
                {ttsSupported && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      speak(
                        `${quiz.title}. ${quiz.instructions || quiz.description}. Total duration is ${totalMinutes} minutes.`
                      )
                    }
                  >
                    <Volume2 className="w-4 h-4" aria-hidden="true" />
                    <span>Read Instructions</span>
                  </Button>
                )}
              </div>

              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {quiz.instructions || quiz.description}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-200 dark:border-slate-800 text-sm">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Server-Enforced Duration</p>
                  <p className="mt-1 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
                    {totalMinutes} minutes
                  </p>
                  {extraMinutes > 0 && (
                    <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-0.5">
                      Includes +{extraMinutes} min (+{prefs.extraTimePercent}%) accommodation
                    </p>
                  )}
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Autosave & Recovery</p>
                  <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                    Every 15 seconds + Instant local draft
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Refreshes safely restore your progress
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Results Release</p>
                  <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                    {quiz.releaseResultsImmediately ? 'Immediate upon submit' : 'Released after faculty review'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Pass threshold: {quiz.passPercentage}%
                  </p>
                </div>
              </div>
            </section>

            {/* Privacy-Conscious Proctoring Consent & Camera Check */}
            {quiz.proctoringEnabled && (
              <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-5">
                <div className="flex items-start gap-3">
                  <ShieldCheck className="w-5 h-5 text-indigo-700 dark:text-indigo-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Privacy-Conscious Proctoring Consent & Hardware Check
                    </h2>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      What is monitored: browser tab switches, window focus changes, fullscreen status, and local on-device face landmarks, iris gaze shifts, head pose, and expression indicators. What is never stored: raw webcam video/frames and facial biometric templates are never persisted or uploaded.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
                  <div className="space-y-3">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Fairness & Accessibility Safeguards
                    </p>
                    <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>Proctoring signals are indicators for human review, never automatic disqualification.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>Hardware or camera disconnections incur zero penalty to your Integrity Trust Score.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>Assistive technologies (screen readers, TTS, dictation) never lower your score.</span>
                      </li>
                    </ul>

                    <div className="pt-2 space-y-3">
                      <label className="flex items-start gap-3 text-sm text-slate-800 dark:text-slate-200 cursor-pointer">
                        <input
                          ref={consentInputRef}
                          type="checkbox"
                          checked={consentChecked}
                          onChange={(e) => {
                            setConsentChecked(e.target.checked);
                            if (e.target.checked) setUseAlternativePath(false);
                          }}
                          className="w-5 h-5 mt-0.5 accent-indigo-700 shrink-0"
                        />
                        <span>
                          I give explicit informed consent for privacy-conscious examination integrity monitoring.
                        </span>
                      </label>

                      {quiz.allowAlternativePath && (
                        <label className="flex items-start gap-3 text-sm text-slate-800 dark:text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={useAlternativePath}
                            onChange={(e) => {
                              setUseAlternativePath(e.target.checked);
                              if (e.target.checked) setConsentChecked(false);
                            }}
                            className="w-5 h-5 mt-0.5 accent-indigo-700 shrink-0"
                          />
                          <span>
                            Use documented alternative non-camera assessment path (for hardware unavailability or accommodation needs; zero penalty).
                          </span>
                        </label>
                      )}
                    </div>
                  </div>

                  {/* Optional Local Camera Check */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Local Camera Preview (Never Recorded)
                      </span>
                      <Button variant="secondary" size="sm" onClick={checkCamera}>
                        <Camera className="w-4 h-4" aria-hidden="true" />
                        <span>Test Camera</span>
                      </Button>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 h-44 flex items-center justify-center overflow-hidden relative">
                      <video
                        ref={videoRef}
                        autoPlay
                        muted
                        playsInline
                        className={`w-full h-full object-cover ${cameraStatus === 'active' ? 'block' : 'hidden'}`}
                      />
                      {cameraStatus !== 'active' && (
                        <div className="text-center px-4">
                          <CameraOff className="w-6 h-6 mx-auto text-slate-400 mb-2" aria-hidden="true" />
                          <p className="text-xs text-slate-600 dark:text-slate-400">
                            {cameraStatus === 'not_requested' && 'Click "Test Camera" to verify webcam availability.'}
                            {cameraStatus === 'denied' && 'Camera permission was not granted. You may still proceed using the alternative path.'}
                            {cameraStatus === 'unavailable' && 'No camera hardware detected. Select the alternative assessment path to continue.'}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {error && (
              <div role="alert" className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-4 text-sm text-red-800 dark:text-red-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <label className="flex items-start gap-3 text-sm text-slate-800 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={startInVoiceMode}
                  onChange={(e) => setStartInVoiceMode(e.target.checked)}
                  className="w-5 h-5 mt-0.5 accent-indigo-700 shrink-0"
                />
                <span>
                  <span className="font-semibold inline-flex items-center gap-1.5">
                    <Mic className="w-4 h-4 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
                    Launch in Continuous Voice Exam Mode
                  </span>
                  <span className="block text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    Supports instant voice barge-in ("Option A–D", "Next", "Previous", "Repeat", "Submit exam", "Turn off voice").
                  </span>
                </span>
              </label>
              <span className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                [S] Start Quiz · [V] Voice ON · [X] Voice OFF · [R] Repeat
              </span>
            </section>

            <div className="flex items-center justify-between pt-2">
              <Button variant="secondary" onClick={() => navigate('/student')}>
                Cancel
              </Button>
              <Button size="lg" disabled={!canStart} loading={starting} onClick={() => void handleLaunch()}>
                Begin Timed Examination
              </Button>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
