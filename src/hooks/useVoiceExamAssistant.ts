import { useEffect, useRef, useState, useCallback } from 'react';

export type VoiceOptionLabel = 'A' | 'B' | 'C' | 'D';

export interface VoiceQuestionItem {
  id: string;
  question: string;
  options: { label: VoiceOptionLabel; text: string }[];
}

export type VoiceCommandAction =
  | VoiceOptionLabel
  | 'NEXT'
  | 'PREVIOUS'
  | 'REPEAT'
  | 'SUBMIT'
  | 'STOP_VOICE'
  | null;

export interface ParsedVoiceCommand {
  action: Exclude<VoiceCommandAction, null>;
  endIndex: number;
}

export interface UseVoiceExamProps {
  questions: VoiceQuestionItem[];
  currentIndex: number;
  isQuizStarted: boolean;
  onStartQuiz: () => void;
  onSelectAnswer: (questionId: string, option: VoiceOptionLabel) => void;
  onNextQuestion: () => void;
  onPreviousQuestion?: () => void;
  onSubmitExam: () => void;
  speechRate?: number;
  initialVoiceMode?: boolean;
  /** Optional confirmation delay (ms) after selecting an option before auto-advancing. Set 0 to only advance on "Next". */
  autoAdvanceDelayMs?: number;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike extends ArrayLike<SpeechRecognitionAlternativeLike> {
  isFinal?: boolean;
}

interface SpeechRecognitionResultEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const COMMAND_PATTERNS: Array<{
  action: Exclude<VoiceCommandAction, null>;
  regex: RegExp;
  finalOnly?: boolean;
}> = [
  {
    action: 'STOP_VOICE',
    regex: /\b(?:turn\s+off\s+voice|stop\s+voice|voice\s+off|disable\s+voice|exit\s+voice)\b/gi,
  },
  {
    action: 'SUBMIT',
    regex: /\b(?:submit\s+exam|submit\s+quiz|finish\s+quiz|finish\s+exam|submit)\b/gi,
  },
  {
    action: 'REPEAT',
    regex: /\b(?:read\s+again|say\s+again|repeat(?:\s+question)?)\b/gi,
  },
  {
    action: 'PREVIOUS',
    regex: /\b(?:go\s+to\s+previous\s+question|previous\s+question|go\s+back|previous)\b/gi,
  },
  {
    action: 'NEXT',
    regex: /\b(?:save\s+and\s+next|next\s+question|next)\b/gi,
  },
  {
    action: 'A',
    regex: /\b(?:option\s*a|select\s*a|answer\s*a|choice\s*a|first)\b/gi,
  },
  {
    action: 'B',
    regex: /\b(?:option\s*b|select\s*b|answer\s*b|choice\s*b|second)\b/gi,
  },
  {
    action: 'C',
    regex: /\b(?:option\s*c|select\s*c|answer\s*c|choice\s*c|third)\b/gi,
  },
  {
    action: 'D',
    regex: /\b(?:option\s*d|select\s*d|answer\s*d|choice\s*d|fourth)\b/gi,
  },
  {
    action: 'A',
    regex: /\b(?:a|one)\b/gi,
    finalOnly: true,
  },
  {
    action: 'B',
    regex: /\b(?:b|two)\b/gi,
    finalOnly: true,
  },
  {
    action: 'C',
    regex: /\b(?:c|three)\b/gi,
    finalOnly: true,
  },
  {
    action: 'D',
    regex: /\b(?:d|four)\b/gi,
    finalOnly: true,
  },
];

/**
 * Extracts ordered voice commands from a transcript slice with end-character indices
 * so rapid back-to-back or shuffled commands ("Option A... Option C... Next") execute cleanly.
 */
export function extractVoiceCommands(
  transcript: string,
  isFinal = true
): ParsedVoiceCommand[] {
  const clean = transcript.toLowerCase();
  if (!clean.trim()) return [];

  const candidates: Array<{
    action: Exclude<VoiceCommandAction, null>;
    startIndex: number;
    endIndex: number;
  }> = [];

  for (const spec of COMMAND_PATTERNS) {
    if (spec.finalOnly && !isFinal) continue;
    spec.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = spec.regex.exec(clean)) !== null) {
      candidates.push({
        action: spec.action,
        startIndex: match.index,
        endIndex: match.index + match[0].length,
      });
    }
  }

  if (candidates.length === 0) return [];

  // Prefer earlier start, then longer match so "option a" beats standalone "a"
  candidates.sort((x, y) =>
    x.startIndex !== y.startIndex ? x.startIndex - y.startIndex : y.endIndex - x.endIndex
  );

  const nonOverlapping: ParsedVoiceCommand[] = [];
  let cursor = 0;
  for (const c of candidates) {
    if (c.startIndex >= cursor) {
      nonOverlapping.push({ action: c.action, endIndex: c.endIndex });
      cursor = c.endIndex;
    }
  }
  return nonOverlapping;
}

export function parseVoiceChoice(transcript: string, isFinal = true): VoiceCommandAction {
  const cmds = extractVoiceCommands(transcript, isFinal);
  return cmds.length > 0 ? cmds[cmds.length - 1].action : null;
}

function isTextEntryElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return !['radio', 'checkbox', 'button', 'submit', 'reset'].includes(type);
  }
  return false;
}

export function useVoiceExamAssistant({
  questions,
  currentIndex,
  isQuizStarted,
  onStartQuiz,
  onSelectAnswer,
  onNextQuestion,
  onPreviousQuestion,
  onSubmitExam,
  speechRate = 0.95,
  initialVoiceMode = false,
  autoAdvanceDelayMs = 1500,
}: UseVoiceExamProps) {
  const [voiceModeActive, setVoiceModeActive] = useState(initialVoiceMode);
  const [isListening, setIsListening] = useState(false);
  const [statusMessage, setStatusMessage] = useState(
    isQuizStarted
      ? '[V] Voice ON · [X] Voice OFF · [R] Repeat'
      : '[S] Start Quiz · [V] Voice ON · [X] Voice OFF · [R] Repeat'
  );

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const autoAdvanceTimerRef = useRef<number | null>(null);
  const sequenceIdRef = useRef(0);
  const consumedEndByIndexRef = useRef<Map<number, number>>(new Map());

  // Always-fresh refs so continuous recognition never captures stale question state
  const questionsRef = useRef(questions);
  questionsRef.current = questions;
  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;
  const voiceModeActiveRef = useRef(voiceModeActive);
  voiceModeActiveRef.current = voiceModeActive;
  const isQuizStartedRef = useRef(isQuizStarted);
  isQuizStartedRef.current = isQuizStarted;
  const speechRateRef = useRef(speechRate);
  speechRateRef.current = speechRate;
  const autoAdvanceDelayRef = useRef(autoAdvanceDelayMs);
  autoAdvanceDelayRef.current = autoAdvanceDelayMs;

  const callbacksRef = useRef({
    onStartQuiz,
    onSelectAnswer,
    onNextQuestion,
    onPreviousQuestion,
    onSubmitExam,
  });
  callbacksRef.current = {
    onStartQuiz,
    onSelectAnswer,
    onNextQuestion,
    onPreviousQuestion,
    onSubmitExam,
  };

  const clearAutoAdvanceTimer = useCallback(() => {
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  }, []);

  const cancelOutgoingSpeech = useCallback(() => {
    sequenceIdRef.current += 1;
    clearAutoAdvanceTimer();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    return sequenceIdRef.current;
  }, [clearAutoAdvanceTimer]);

  const speakNonBlocking = useCallback((text: string, seqId: number, rateOverride?: number) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (seqId !== sequenceIdRef.current) return;

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const rate = rateOverride ?? speechRateRef.current;
    utterance.rate = Math.max(0.7, Math.min(1.6, rate));
    utterance.onend = () => {
      if (seqId === sequenceIdRef.current && voiceModeActiveRef.current) {
        setStatusMessage('Listening continuously · Say Option A–D, Next, Previous, Repeat, or Turn off voice');
      }
    };
    window.speechSynthesis.speak(utterance);
  }, []);

  const readQuestionAt = useCallback(
    (idx: number) => {
      const list = questionsRef.current;
      const q = list[idx];
      if (!q) return;

      const seqId = cancelOutgoingSpeech();
      setStatusMessage(`Reading Question ${idx + 1} of ${list.length} (speak anytime to interrupt)...`);

      const optionsScript = q.options
        .map((opt) => `Option ${opt.label}: ${opt.text}.`)
        .join(' ');
      const script = `Question ${idx + 1}. ${q.question}. ${optionsScript}`;
      speakNonBlocking(script, seqId);
    },
    [cancelOutgoingSpeech, speakNonBlocking]
  );

  const stopRecognitionCompletely = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    consumedEndByIndexRef.current.clear();
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onstart = null;
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // ignore if already stopped
      }
      recognitionRef.current = null;
    }
    setIsListening(false);
  }, []);

  const turnVoiceOff = useCallback(() => {
    voiceModeActiveRef.current = false;
    setVoiceModeActive(false);
    cancelOutgoingSpeech();
    stopRecognitionCompletely();
    setStatusMessage('Voice Mode OFF · Press [V] to turn Voice ON');
  }, [cancelOutgoingSpeech, stopRecognitionCompletely]);

  const turnVoiceOn = useCallback(() => {
    voiceModeActiveRef.current = true;
    setVoiceModeActive(true);
    setStatusMessage('Voice Mode ON · Listening continuously...');
  }, []);

  const executeVoiceCommand = useCallback(
    (action: Exclude<VoiceCommandAction, null>) => {
      const idx = currentIndexRef.current;
      const list = questionsRef.current;
      const currentQ = list[idx];

      if (action === 'STOP_VOICE') {
        turnVoiceOff();
        return;
      }

      // Barge-In: cancel mid-sentence TTS and pending auto-advance immediately
      const seqId = cancelOutgoingSpeech();

      if (action === 'REPEAT') {
        readQuestionAt(idx);
        return;
      }

      if (action === 'NEXT') {
        if (idx < list.length - 1) {
          setStatusMessage(`Moving to Question ${idx + 2}...`);
          callbacksRef.current.onNextQuestion();
        } else {
          setStatusMessage('Already on last question · Say "Submit exam" to finish.');
          speakNonBlocking('Last question. Say Submit exam to finish.', seqId, 1.1);
        }
        return;
      }

      if (action === 'PREVIOUS') {
        if (idx > 0 && callbacksRef.current.onPreviousQuestion) {
          setStatusMessage(`Moving back to Question ${idx}...`);
          callbacksRef.current.onPreviousQuestion();
        } else {
          setStatusMessage('Already on Question 1.');
          speakNonBlocking('First question.', seqId, 1.1);
        }
        return;
      }

      if (action === 'SUBMIT') {
        setStatusMessage('Submitting examination...');
        speakNonBlocking('Submitting your exam.', seqId, 1.05);
        callbacksRef.current.onSubmitExam();
        return;
      }

      // Option A / B / C / D with rapid shuffling + cancellable 1.5s auto-advance
      if (!currentQ) return;
      callbacksRef.current.onSelectAnswer(currentQ.id, action);
      const isLast = idx >= list.length - 1;
      const delay = autoAdvanceDelayRef.current;

      if (isLast) {
        setStatusMessage(`Option ${action} selected · Say "Submit exam" or "Previous"`);
        speakNonBlocking(`${action}. Last question.`, seqId, 1.15);
      } else if (delay > 0) {
        setStatusMessage(
          `Option ${action} selected · Advancing in ${(delay / 1000).toFixed(1)}s (say another option or Previous to cancel)`
        );
        speakNonBlocking(action, seqId, 1.15);
        autoAdvanceTimerRef.current = window.setTimeout(() => {
          if (seqId === sequenceIdRef.current && voiceModeActiveRef.current) {
            callbacksRef.current.onNextQuestion();
          }
        }, delay);
      } else {
        setStatusMessage(`Option ${action} selected · Say "Next" to continue`);
        speakNonBlocking(`${action} selected`, seqId, 1.15);
      }
    },
    [cancelOutgoingSpeech, readQuestionAt, speakNonBlocking, turnVoiceOff]
  );

  // Continuous SpeechRecognition lifecycle while Quiz is active AND Voice Mode is ON
  useEffect(() => {
    if (!isQuizStarted || !voiceModeActive) {
      stopRecognitionCompletely();
      return;
    }

    let disposed = false;

    const startContinuousRecognition = () => {
      if (disposed || !voiceModeActiveRef.current || !isQuizStartedRef.current) return;

      const win = window as unknown as {
        SpeechRecognition?: new () => SpeechRecognitionLike;
        webkitSpeechRecognition?: new () => SpeechRecognitionLike;
      };
      const SpeechRecognitionCtor = win.SpeechRecognition || win.webkitSpeechRecognition;

      if (!SpeechRecognitionCtor) {
        setStatusMessage('Speech recognition is unavailable in this browser.');
        return;
      }

      consumedEndByIndexRef.current.clear();
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = 'en-US';
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;

      recognition.onstart = () => {
        if (disposed) return;
        setIsListening(true);
      };

      recognition.onresult = (event: SpeechRecognitionResultEventLike) => {
        if (disposed || !voiceModeActiveRef.current) return;
        const startIdx = event.resultIndex ?? 0;

        for (let i = startIdx; i < event.results.length; i++) {
          const result = event.results[i];
          const alt = result?.[0];
          if (!alt?.transcript) continue;

          const transcript = alt.transcript;
          const isFinal = Boolean(result.isFinal);
          const prevConsumed = consumedEndByIndexRef.current.get(i) ?? 0;
          const slice = transcript.slice(prevConsumed);

          const commands = extractVoiceCommands(slice, isFinal);
          if (commands.length > 0) {
            const lastEnd = commands[commands.length - 1].endIndex;
            consumedEndByIndexRef.current.set(i, prevConsumed + lastEnd);

            for (const cmd of commands) {
              executeVoiceCommand(cmd.action);
              if (cmd.action === 'STOP_VOICE') return;
            }
          }
        }
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (disposed) return;
        const errCode = event?.error ?? '';
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          setIsListening(false);
          setStatusMessage('Microphone permission denied · Use [R] Repeat or enable mic access.');
          return;
        }
        // Transient errors ('no-speech', 'aborted', 'network') recover in onend
        setIsListening(false);
      };

      recognition.onend = () => {
        if (disposed) return;
        setIsListening(false);
        if (voiceModeActiveRef.current && isQuizStartedRef.current) {
          if (restartTimerRef.current !== null) {
            window.clearTimeout(restartTimerRef.current);
          }
          restartTimerRef.current = window.setTimeout(() => {
            restartTimerRef.current = null;
            startContinuousRecognition();
          }, 120);
        }
      };

      try {
        recognition.start();
      } catch {
        setIsListening(false);
      }
    };

    startContinuousRecognition();

    return () => {
      disposed = true;
      stopRecognitionCompletely();
    };
  }, [isQuizStarted, voiceModeActive, executeVoiceCommand, stopRecognitionCompletely]);

  // Read the active question aloud whenever currentIndex changes while Voice Mode is ON
  useEffect(() => {
    if (isQuizStarted && voiceModeActive && questions.length > 0) {
      readQuestionAt(currentIndex);
    }
  }, [isQuizStarted, voiceModeActive, currentIndex, questions.length, readQuestionAt]);

  // Cleanup everything on unmount
  useEffect(() => {
    return () => {
      cancelOutgoingSpeech();
      stopRecognitionCompletely();
    };
  }, [cancelOutgoingSpeech, stopRecognitionCompletely]);

  // Dedicated keyboard shortcuts (Single keys S, V, X, R outside text inputs, plus Alt+ equivalents)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      if (isTextEntryElement(e.target)) return;

      const key = e.key.toLowerCase();

      if (!isQuizStarted && key === 's') {
        e.preventDefault();
        callbacksRef.current.onStartQuiz();
        return;
      }

      if (isQuizStarted) {
        if (key === 'v') {
          e.preventDefault();
          if (!voiceModeActiveRef.current) {
            turnVoiceOn();
          } else {
            readQuestionAt(currentIndexRef.current);
          }
        } else if (key === 'x') {
          e.preventDefault();
          turnVoiceOff();
        } else if (key === 'r') {
          e.preventDefault();
          if (!voiceModeActiveRef.current) {
            turnVoiceOn();
          } else {
            readQuestionAt(currentIndexRef.current);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isQuizStarted, turnVoiceOn, turnVoiceOff, readQuestionAt]);

  const repeatCurrentQuestion = useCallback(() => {
    if (!voiceModeActiveRef.current) {
      turnVoiceOn();
    } else {
      readQuestionAt(currentIndexRef.current);
    }
  }, [turnVoiceOn, readQuestionAt]);

  const toggleVoiceMode = useCallback(() => {
    if (voiceModeActiveRef.current) {
      turnVoiceOff();
    } else {
      turnVoiceOn();
    }
  }, [turnVoiceOff, turnVoiceOn]);

  return {
    voiceModeActive,
    setVoiceModeActive,
    turnVoiceOn,
    turnVoiceOff,
    toggleVoiceMode,
    isListening,
    statusMessage,
    repeatCurrentQuestion,
    stopVoiceAssistant: turnVoiceOff,
  };
}
