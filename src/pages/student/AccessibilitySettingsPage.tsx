import React, { useState } from 'react';
import { Volume2, Square, Mic, Clock, CheckCircle2 } from 'lucide-react';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { useAccessibility } from '../../context/AccessibilityContext';
import { useToast } from '../../context/ToastContext';
import { Button, FormField, inputClassName } from '../../components/ui/Primitives';

export function AccessibilitySettingsPage() {
  const {
    prefs,
    updatePrefs,
    darkMode,
    setDarkMode,
    ttsSupported,
    isSpeaking,
    speak,
    stopSpeech,
    sttSupported,
  } = useAccessibility();
  const { showToast } = useToast();
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState(prefs.accommodationNote);

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updatePrefs({ accommodationNote: note });
      showToast({
        type: 'success',
        title: 'Accessibility profile saved',
        description: 'Your preferences are persisted to your account and apply across sessions.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout title="Accessibility & Accommodations">
      <div className="max-w-4xl space-y-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Accessibility & Examination Accommodations
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Designed toward WCAG 2.2 Level AA conformance. Every setting takes effect immediately and persists to your database profile.
          </p>
        </div>

        {/* Visual & Typography Controls */}
        <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Typography, Contrast & Motion
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div>
              <span className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-2">
                Interface Text Size
              </span>
              <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                {(
                  [
                    { id: 'sm', label: 'Small' },
                    { id: 'md', label: 'Default' },
                    { id: 'lg', label: 'Large' },
                    { id: 'xl', label: 'Extra' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void updatePrefs({ fontSize: item.id })}
                    className={`min-h-[42px] rounded-md text-xs font-semibold cursor-pointer ${
                      prefs.fontSize === item.id
                        ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-2">
                Color Theme
              </span>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setDarkMode(false)}
                  className={`min-h-[42px] rounded-md text-xs font-semibold cursor-pointer ${
                    !darkMode
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Light Mode
                </button>
                <button
                  type="button"
                  onClick={() => setDarkMode(true)}
                  className={`min-h-[42px] rounded-md text-xs font-semibold cursor-pointer ${
                    darkMode
                      ? 'bg-slate-900 text-indigo-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Dark Mode
                </button>
              </div>
            </div>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            <label className="py-3.5 flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Dyslexia-Friendly Typography (Lexend + Expanded Spacing)
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Switches typography to Lexend with generous letter spacing, word spacing, and 1.75 line height.
                </p>
              </div>
              <input
                type="checkbox"
                checked={prefs.dyslexiaFont}
                onChange={(e) => void updatePrefs({ dyslexiaFont: e.target.checked })}
                className="w-5 h-5 accent-indigo-700 shrink-0"
              />
            </label>

            <label className="py-3.5 flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  High-Contrast Structural Borders
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Strengthens container outlines and muted text legibility across light and dark themes.
                </p>
              </div>
              <input
                type="checkbox"
                checked={prefs.highContrast}
                onChange={(e) => void updatePrefs({ highContrast: e.target.checked })}
                className="w-5 h-5 accent-indigo-700 shrink-0"
              />
            </label>

            <label className="py-3.5 flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Reduce Motion & Transitions
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Disables non-essential animations in addition to honoring OS prefers-reduced-motion.
                </p>
              </div>
              <input
                type="checkbox"
                checked={prefs.reducedMotion}
                onChange={(e) => void updatePrefs({ reducedMotion: e.target.checked })}
                className="w-5 h-5 accent-indigo-700 shrink-0"
              />
            </label>

            <label className="py-3.5 flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Show Keyboard Navigation Hints
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Displays keyboard shortcut reminders during timed examinations.
                </p>
              </div>
              <input
                type="checkbox"
                checked={prefs.keyboardHints}
                onChange={(e) => void updatePrefs({ keyboardHints: e.target.checked })}
                className="w-5 h-5 accent-indigo-700 shrink-0"
              />
            </label>
          </div>
        </section>

        {/* Speech & Voice Tools */}
        <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Text-to-Speech & Speech-to-Text
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label htmlFor="tts-rate" className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Reading Speed ({prefs.ttsRate.toFixed(2)}x)
                </label>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {ttsSupported ? 'Browser TTS Ready' : 'Not supported in this browser'}
                </span>
              </div>
              <input
                id="tts-rate"
                type="range"
                min={0.6}
                max={1.6}
                step={0.05}
                value={prefs.ttsRate}
                onChange={(e) => void updatePrefs({ ttsRate: Number(e.target.value) })}
                className="w-full accent-indigo-700"
              />
              {ttsSupported && (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      speak(
                        'AccessiQuiz AI Text-to-Speech is active. Examination questions and answer options will be read clearly at your selected speed.'
                      )
                    }
                  >
                    <Volume2 className="w-4 h-4" aria-hidden="true" />
                    <span>Test Voice</span>
                  </Button>
                  {isSpeaking && (
                    <Button size="sm" variant="secondary" onClick={stopSpeech}>
                      <Square className="w-4 h-4" aria-hidden="true" />
                      <span>Stop</span>
                    </Button>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                <Mic className="w-4 h-4 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
                <span>Speech-to-Text Dictation</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {sttSupported
                  ? 'Supported in your current browser. During examinations, you can dictate answer selections or working notes and review/edit recognized text before submitting.'
                  : 'Your current browser does not expose the Web Speech Recognition API. Full keyboard input and navigation remain available at all times.'}
              </p>
            </div>
          </div>
        </section>

        {/* Server-Applied Extra Time Accommodation */}
        <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex items-start gap-3">
            <Clock className="w-5 h-5 text-indigo-700 dark:text-indigo-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Extended Examination Time Accommodation
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Applied automatically on the server when calculating your official examination deadline. Accommodations never lower Integrity Trust Scores.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[0, 25, 50, 100].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => void updatePrefs({ extraTimePercent: pct })}
                className={`min-h-[44px] rounded-lg border text-sm font-mono font-semibold cursor-pointer transition-colors ${
                  prefs.extraTimePercent === pct
                    ? 'border-indigo-700 bg-indigo-50 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200 dark:border-indigo-400'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {pct === 0 ? 'Standard (0%)' : `+${pct}% Time`}
              </button>
            ))}
          </div>

          <form onSubmit={handleSaveNote} className="space-y-3 pt-2">
            <FormField
              id="a11y-note"
              label="Accommodation documentation / assistive tools note"
              hint="Shared transparently with faculty during integrity reviews so assistive software is never misflagged."
            >
              <textarea
                id="a11y-note"
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className={inputClassName}
                placeholder="e.g. NVDA screen reader and +25% extended time approved by Disability Services."
              />
            </FormField>
            <Button type="submit" loading={saving}>
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>Save Accommodation Profile</span>
            </Button>
          </form>
        </section>
      </div>
    </DashboardLayout>
  );
}
