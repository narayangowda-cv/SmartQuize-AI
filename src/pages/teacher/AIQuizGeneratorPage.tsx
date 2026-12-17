import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Sparkles, Plus, Trash2, Upload, Save, Send, AlertCircle } from 'lucide-react';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { useToast } from '../../context/ToastContext';
import { apiRequest, ApiError } from '../../services/api';
import type { EditableQuestion } from '../../types';
import { Button, FormField, inputClassName, LoadingBlock } from '../../components/ui/Primitives';

const SAMPLE_NOTES = `Relational database normalization reduces update anomalies and preserves referential integrity through structured normal forms. First Normal Form (1NF) requires atomic column values without repeating groups. Second Normal Form (2NF) eliminates partial dependencies on composite primary keys. Third Normal Form (3NF) removes transitive dependencies so non-key attributes depend strictly on the primary key. Indexes such as B-Trees accelerate range and equality lookups to O(log n) while introducing write maintenance overhead. ACID transactions guarantee Atomicity, Consistency, Isolation, and Durability across concurrent sessions.`;

function createBlankQuestion(): EditableQuestion {
  return {
    prompt: '',
    explanation: '',
    difficulty: 'medium',
    topic: 'Core Concept',
    points: 2,
    options: [
      { text: '', isCorrect: true },
      { text: '', isCorrect: false },
      { text: '', isCorrect: false },
      { text: '', isCorrect: false },
    ],
  };
}

export function AIQuizGeneratorPage() {
  const { quizId } = useParams<{ quizId?: string }>();
  const isEditing = Boolean(quizId);
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [loadingExisting, setLoadingExisting] = useState(isEditing);
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('Computer Science');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState(
    'Read every question carefully. Your answers autosave every 15 seconds. Approved accessibility accommodations apply automatically.'
  );
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [maxAttempts, setMaxAttempts] = useState(2);
  const [passPercentage, setPassPercentage] = useState(60);
  const [randomizeQuestions, setRandomizeQuestions] = useState(true);
  const [randomizeOptions, setRandomizeOptions] = useState(true);
  const [proctoringEnabled, setProctoringEnabled] = useState(true);
  const [allowAlternativePath, setAllowAlternativePath] = useState(true);
  const [releaseResultsImmediately, setReleaseResultsImmediately] = useState(true);
  const [scheduledStartAt, setScheduledStartAt] = useState('');
  const [scheduledEndAt, setScheduledEndAt] = useState('');

  // AI Generation inputs
  const [sourceMaterial, setSourceMaterial] = useState('');
  const [questionCount, setQuestionCount] = useState(4);
  const [difficulty, setDifficulty] = useState<'mixed' | 'easy' | 'medium' | 'hard'>('mixed');
  const [preferOfflineFallback, setPreferOfflineFallback] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [sourceType, setSourceType] = useState<'manual' | 'gemini' | 'fallback'>('manual');
  const [generationNotice, setGenerationNotice] = useState('');

  const [questions, setQuestions] = useState<EditableQuestion[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!quizId) return;
    apiRequest<{
      quiz: {
        title: string;
        subject: string;
        description: string;
        instructions: string;
        durationMinutes: number;
        maxAttempts: number;
        passPercentage: number;
        randomizeQuestions: boolean;
        randomizeOptions: boolean;
        proctoringEnabled: boolean;
        allowAlternativePath: boolean;
        releaseResultsImmediately: boolean;
        scheduledStartAt: string | null;
        scheduledEndAt: string | null;
        sourceType: 'manual' | 'gemini' | 'fallback';
        questions: EditableQuestion[];
      };
    }>(`/api/v1/quizzes/${quizId}`)
      .then((res) => {
        const q = res.quiz;
        setTitle(q.title);
        setSubject(q.subject);
        setDescription(q.description);
        setInstructions(q.instructions);
        setDurationMinutes(q.durationMinutes);
        setMaxAttempts(q.maxAttempts);
        setPassPercentage(q.passPercentage);
        setRandomizeQuestions(q.randomizeQuestions);
        setRandomizeOptions(q.randomizeOptions);
        setProctoringEnabled(q.proctoringEnabled);
        setAllowAlternativePath(q.allowAlternativePath);
        setReleaseResultsImmediately(q.releaseResultsImmediately);
        setScheduledStartAt(q.scheduledStartAt ? q.scheduledStartAt.slice(0, 16) : '');
        setScheduledEndAt(q.scheduledEndAt ? q.scheduledEndAt.slice(0, 16) : '');
        setSourceType(q.sourceType);
        setQuestions(q.questions);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load quiz.'))
      .finally(() => setLoadingExisting(false));
  }, [quizId]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 500_000) {
      showToast({ type: 'error', title: 'File too large', description: 'Upload text or markdown files under 500 KB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      if (text.trim()) {
        setSourceMaterial(text.slice(0, 20000));
        showToast({ type: 'success', title: `Loaded "${file.name}" into source notes` });
      }
    };
    reader.readAsText(file);
  };

  const handleGenerate = async () => {
    setError('');
    setGenerationNotice('');
    if (!title.trim()) {
      setError('Enter a quiz title before generating questions.');
      return;
    }
    if (sourceMaterial.trim().length < 40) {
      setError('Paste at least 40 characters of lecture notes or educational material.');
      return;
    }

    setGenerating(true);
    try {
      const res = await apiRequest<{
        questions: Array<{
          prompt: string;
          options: [string, string, string, string];
          correctIndex: number;
          explanation: string;
          difficulty: 'easy' | 'medium' | 'hard';
          topic: string;
          points: number;
        }>;
        source: 'gemini' | 'fallback';
        modelUsed: string;
        notice?: string;
      }>('/api/v1/quizzes/generate', {
        method: 'POST',
        body: {
          title: title.trim(),
          subject: subject.trim(),
          sourceMaterial: sourceMaterial.trim(),
          questionCount,
          difficulty,
          preferOfflineFallback,
        },
      });

      const mapped: EditableQuestion[] = res.questions.map((q) => ({
        prompt: q.prompt,
        explanation: q.explanation,
        difficulty: q.difficulty,
        topic: q.topic,
        points: q.points,
        options: q.options.map((optText, idx) => ({
          text: optText,
          isCorrect: idx === q.correctIndex,
        })),
      }));

      setQuestions(mapped);
      setSourceType(res.source);
      if (res.notice) setGenerationNotice(res.notice);
      if (!description.trim()) {
        setDescription(
          `Assessment covering ${subject} concepts generated from submitted lecture material.`
        );
      }

      showToast({
        type: 'success',
        title:
          res.source === 'gemini'
            ? `Generated ${mapped.length} questions via Gemini (${res.modelUsed})`
            : `Generated ${mapped.length} draft questions via Offline Fallback`,
        description: 'Review and edit any item below before saving or publishing.',
      });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Quiz generation failed.';
      setError(msg);
      showToast({ type: 'error', title: 'Generation failed', description: msg });
    } finally {
      setGenerating(false);
    }
  };

  const updateQuestion = (idx: number, patch: Partial<EditableQuestion>) => {
    setQuestions((prev) => prev.map((q, i) => (i === idx ? { ...q, ...patch } : q)));
  };

  const updateOption = (qIdx: number, oIdx: number, text: string) => {
    setQuestions((prev) =>
      prev.map((q, i) =>
        i === qIdx
          ? {
              ...q,
              options: q.options.map((o, j) => (j === oIdx ? { ...o, text } : o)),
            }
          : q
      )
    );
  };

  const setCorrectOption = (qIdx: number, oIdx: number) => {
    setQuestions((prev) =>
      prev.map((q, i) =>
        i === qIdx
          ? {
              ...q,
              options: q.options.map((o, j) => ({ ...o, isCorrect: j === oIdx })),
            }
          : q
      )
    );
  };

  const handleSaveQuiz = async (targetStatus: 'draft' | 'published') => {
    setError('');
    if (!title.trim() || !subject.trim()) {
      setError('Title and subject are required.');
      return;
    }
    if (questions.length === 0) {
      setError('Add or generate at least one complete multiple-choice question.');
      return;
    }
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (q.prompt.trim().length < 5) {
        setError(`Question ${i + 1} needs a clearer prompt (at least 5 characters).`);
        return;
      }
      if (q.options.some((o) => !o.text.trim())) {
        setError(`Question ${i + 1} must have all four answer options filled in.`);
        return;
      }
    }

    setSaving(true);
    try {
      const body = {
        title: title.trim(),
        subject: subject.trim(),
        description: description.trim(),
        instructions: instructions.trim(),
        durationMinutes,
        maxAttempts,
        passPercentage,
        randomizeQuestions,
        randomizeOptions,
        proctoringEnabled,
        allowAlternativePath,
        releaseResultsImmediately,
        status: targetStatus,
        scheduledStartAt: scheduledStartAt ? new Date(scheduledStartAt).toISOString() : null,
        scheduledEndAt: scheduledEndAt ? new Date(scheduledEndAt).toISOString() : null,
        sourceType,
        questions,
      };

      if (isEditing && quizId) {
        const res = await apiRequest<{ notice?: string }>(`/api/v1/quizzes/${quizId}`, {
          method: 'PUT',
          body,
        });
        showToast({
          type: 'success',
          title: targetStatus === 'published' ? 'Examination updated & published' : 'Draft updated',
          description: res.notice,
        });
      } else {
        await apiRequest('/api/v1/quizzes', { method: 'POST', body });
        showToast({
          type: 'success',
          title:
            targetStatus === 'published'
              ? 'Examination published for students'
              : 'Examination saved as draft',
        });
      }
      navigate('/teacher/quizzes');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to save examination.';
      setError(msg);
    } finally {
      setSaving(false);
    }
  };

  if (loadingExisting) {
    return (
      <DashboardLayout title="Edit Examination">
        <LoadingBlock rows={6} />
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout title={isEditing ? 'Edit Examination' : 'AI Quiz Studio'}>
      <div className="max-w-5xl space-y-8">
        <header>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            {isEditing ? 'Edit Examination & Settings' : 'AI-Powered Quiz Generator & Authoring Studio'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Generate grounded multiple-choice items with Gemini on the server or author manually. Review every question, explanation, and accessibility setting before publishing.
          </p>
        </header>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-4 text-sm text-red-800 dark:text-red-300 flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {/* Section 1: Assessment Metadata & Exam Policy */}
        <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            01. Examination Configuration & Scheduling
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField id="quiz-title" label="Quiz title" required>
              <input
                id="quiz-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Database Normalization & Indexing"
                className={inputClassName}
              />
            </FormField>

            <FormField id="quiz-subject" label="Subject" required>
              <input
                id="quiz-subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Computer Science"
                className={inputClassName}
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <FormField id="quiz-duration" label="Base duration (minutes)" required>
              <input
                id="quiz-duration"
                type="number"
                min={5}
                max={360}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                className={`${inputClassName} font-mono`}
              />
            </FormField>
            <FormField id="quiz-attempts" label="Maximum attempts">
              <input
                id="quiz-attempts"
                type="number"
                min={1}
                max={10}
                value={maxAttempts}
                onChange={(e) => setMaxAttempts(Number(e.target.value))}
                className={`${inputClassName} font-mono`}
              />
            </FormField>
            <FormField id="quiz-pass" label="Pass threshold (%)">
              <input
                id="quiz-pass"
                type="number"
                min={0}
                max={100}
                value={passPercentage}
                onChange={(e) => setPassPercentage(Number(e.target.value))}
                className={`${inputClassName} font-mono`}
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField id="quiz-start" label="Scheduled start (optional)">
              <input
                id="quiz-start"
                type="datetime-local"
                value={scheduledStartAt}
                onChange={(e) => setScheduledStartAt(e.target.value)}
                className={inputClassName}
              />
            </FormField>
            <FormField id="quiz-end" label="Scheduled close (optional)">
              <input
                id="quiz-end"
                type="datetime-local"
                value={scheduledEndAt}
                onChange={(e) => setScheduledEndAt(e.target.value)}
                className={inputClassName}
              />
            </FormField>
          </div>

          <FormField id="quiz-desc" label="Description">
            <input
              id="quiz-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Concise summary of topics evaluated..."
              className={inputClassName}
            />
          </FormField>

          <FormField id="quiz-instructions" label="Accessible student instructions">
            <textarea
              id="quiz-instructions"
              rows={2}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              className={inputClassName}
            />
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2 text-sm">
            {[
              {
                label: 'Randomize question order',
                checked: randomizeQuestions,
                onChange: setRandomizeQuestions,
              },
              {
                label: 'Randomize answer options',
                checked: randomizeOptions,
                onChange: setRandomizeOptions,
              },
              {
                label: 'Enable consent proctoring',
                checked: proctoringEnabled,
                onChange: setProctoringEnabled,
              },
              {
                label: 'Allow non-camera alt path',
                checked: allowAlternativePath,
                onChange: setAllowAlternativePath,
              },
              {
                label: 'Release results immediately',
                checked: releaseResultsImmediately,
                onChange: setReleaseResultsImmediately,
              },
            ].map((toggle) => (
              <label key={toggle.label} className="flex items-center gap-2.5 cursor-pointer min-h-[36px]">
                <input
                  type="checkbox"
                  checked={toggle.checked}
                  onChange={(e) => toggle.onChange(e.target.checked)}
                  className="w-4 h-4 accent-indigo-700"
                />
                <span className="text-slate-800 dark:text-slate-200">{toggle.label}</span>
              </label>
            ))}
          </div>
        </section>

        {/* Section 2: Gemini AI Source Material Generator */}
        {!isEditing && (
          <section className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  02. Generate Grounded Questions from Lecture Material
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Runs server-side via Gemini API with JSON schema validation, duplicate checks, and transparent offline fallback.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    if (!title) setTitle('Database Normalization & Indexing');
                    setSourceMaterial(SAMPLE_NOTES);
                  }}
                >
                  Load Sample Notes
                </Button>
                <label className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Upload .txt / .md</span>
                  <input
                    type="file"
                    accept=".txt,.md,.csv"
                    onChange={handleFileUpload}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>

            <FormField
              id="source-notes"
              label="Lecture notes or educational material"
              hint="Questions are grounded strictly in this material to avoid unsupported facts."
            >
              <textarea
                id="source-notes"
                rows={6}
                value={sourceMaterial}
                onChange={(e) => setSourceMaterial(e.target.value)}
                placeholder="Paste textbook excerpts, lecture transcripts, or study guides here..."
                className={inputClassName}
              />
            </FormField>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
              <FormField id="gen-count" label="Number of questions (1–15)">
                <input
                  id="gen-count"
                  type="number"
                  min={1}
                  max={15}
                  value={questionCount}
                  onChange={(e) => setQuestionCount(Number(e.target.value))}
                  className={`${inputClassName} font-mono`}
                />
              </FormField>

              <FormField id="gen-diff" label="Target difficulty">
                <select
                  id="gen-diff"
                  value={difficulty}
                  onChange={(e) =>
                    setDifficulty(e.target.value as 'mixed' | 'easy' | 'medium' | 'hard')
                  }
                  className={inputClassName}
                >
                  <option value="mixed">Mixed difficulty</option>
                  <option value="easy">Foundational (Easy)</option>
                  <option value="medium">Applied (Medium)</option>
                  <option value="hard">Advanced (Hard)</option>
                </select>
              </FormField>

              <Button type="button" loading={generating} onClick={handleGenerate}>
                <Sparkles className="w-4 h-4" aria-hidden="true" />
                <span>{generating ? 'Generating…' : 'Generate Quiz'}</span>
              </Button>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={preferOfflineFallback}
                onChange={(e) => setPreferOfflineFallback(e.target.checked)}
                className="w-4 h-4 accent-indigo-700"
              />
              <span>
                Force deterministic offline fallback extractor (explicitly labeled; does not call Gemini)
              </span>
            </label>

            {generationNotice && (
              <div
                role="status"
                className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-900 dark:text-amber-200"
              >
                {generationNotice}
              </div>
            )}
          </section>
        )}

        {/* Section 3: Interactive Question Preview & Editor */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {isEditing ? '02.' : '03.'} Questions Preview & Editor ({questions.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Source: {sourceType === 'gemini' ? 'Gemini AI (Schema-Validated)' : sourceType === 'fallback' ? 'Offline Fallback (Review Required)' : 'Manual Authoring'}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setQuestions((prev) => [...prev, createBlankQuestion()])}
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add Manual Question</span>
            </Button>
          </div>

          {questions.length === 0 ? (
            <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Generate questions from your lecture notes above or click "Add Manual Question" to begin authoring.
            </div>
          ) : (
            <div className="space-y-4">
              {questions.map((q, qIdx) => (
                <article
                  key={qIdx}
                  className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-semibold font-mono text-indigo-700 dark:text-indigo-400">
                      Question {qIdx + 1}
                    </span>
                    <div className="flex items-center gap-3">
                      <select
                        aria-label={`Question ${qIdx + 1} difficulty`}
                        value={q.difficulty}
                        onChange={(e) =>
                          updateQuestion(qIdx, {
                            difficulty: e.target.value as 'easy' | 'medium' | 'hard',
                          })
                        }
                        className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                      >
                        <option value="easy">Easy</option>
                        <option value="medium">Medium</option>
                        <option value="hard">Hard</option>
                      </select>
                      <input
                        aria-label={`Question ${qIdx + 1} points`}
                        type="number"
                        min={1}
                        max={20}
                        value={q.points}
                        onChange={(e) =>
                          updateQuestion(qIdx, { points: Math.max(1, Number(e.target.value)) })
                        }
                        className="w-16 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-mono"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setQuestions((prev) => prev.filter((_, idx) => idx !== qIdx))
                        }
                        aria-label={`Remove question ${qIdx + 1}`}
                        className="p-2 rounded-lg text-slate-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <textarea
                    aria-label={`Question ${qIdx + 1} prompt`}
                    rows={2}
                    value={q.prompt}
                    onChange={(e) => updateQuestion(qIdx, { prompt: e.target.value })}
                    placeholder="Enter question stem..."
                    className={inputClassName}
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {q.options.map((opt, oIdx) => {
                      const letter = ['A', 'B', 'C', 'D'][oIdx];
                      return (
                        <div key={oIdx} className="flex items-center gap-2">
                          <input
                            type="radio"
                            name={`correct-${qIdx}`}
                            checked={opt.isCorrect}
                            onChange={() => setCorrectOption(qIdx, oIdx)}
                            aria-label={`Mark option ${letter} as correct for question ${qIdx + 1}`}
                            className="w-4 h-4 accent-emerald-700 shrink-0"
                          />
                          <span className="font-mono text-xs font-bold text-slate-600 dark:text-slate-400">
                            {letter}.
                          </span>
                          <input
                            type="text"
                            value={opt.text}
                            onChange={(e) => updateOption(qIdx, oIdx, e.target.value)}
                            placeholder={`Option ${letter}`}
                            className={inputClassName}
                          />
                        </div>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <input
                        type="text"
                        aria-label={`Question ${qIdx + 1} explanation`}
                        value={q.explanation}
                        onChange={(e) => updateQuestion(qIdx, { explanation: e.target.value })}
                        placeholder="Explanation shown after submission..."
                        className={inputClassName}
                      />
                    </div>
                    <input
                      type="text"
                      aria-label={`Question ${qIdx + 1} topic`}
                      value={q.topic}
                      onChange={(e) => updateQuestion(qIdx, { topic: e.target.value })}
                      placeholder="Topic tag"
                      className={inputClassName}
                    />
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Footer Save / Publish Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
          <Button variant="secondary" onClick={() => navigate('/teacher/quizzes')}>
            Cancel
          </Button>
          <div className="flex items-center gap-3">
            <Button
              variant="secondary"
              loading={saving}
              onClick={() => void handleSaveQuiz('draft')}
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              <span>Save as Draft</span>
            </Button>
            <Button loading={saving} onClick={() => void handleSaveQuiz('published')}>
              <Send className="w-4 h-4" aria-hidden="true" />
              <span>Publish Examination</span>
            </Button>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
