import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, Edit3, Archive, Send, Trash2, Search } from 'lucide-react';
import { DashboardLayout } from '../../layouts/DashboardLayout';
import { useToast } from '../../context/ToastContext';
import { apiRequest, ApiError } from '../../services/api';
import type { QuizSummary } from '../../types';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  inputClassName,
  LoadingBlock,
} from '../../components/ui/Primitives';

export function QuizManagementPage() {
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft' | 'archived'>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<QuizSummary | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadQuizzes = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiRequest<{ quizzes: QuizSummary[] }>(`/api/v1/quizzes?${qs.toString()}`);
      setQuizzes(res.quizzes);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    void loadQuizzes();
  }, [loadQuizzes]);

  const changeStatus = async (quiz: QuizSummary, status: 'draft' | 'published' | 'archived') => {
    setBusyId(quiz.id);
    try {
      await apiRequest(`/api/v1/quizzes/${quiz.id}/status`, {
        method: 'PATCH',
        body: { status },
      });
      showToast({
        type: 'success',
        title: `Examination marked as ${status}`,
        description: quiz.title,
      });
      await loadQuizzes();
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Status update failed',
        description: err instanceof ApiError ? err.message : 'Please try again.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    try {
      await apiRequest(`/api/v1/quizzes/${deleteTarget.id}`, { method: 'DELETE' });
      showToast({ type: 'success', title: 'Draft examination deleted' });
      setDeleteTarget(null);
      await loadQuizzes();
    } catch (err) {
      showToast({
        type: 'error',
        title: 'Unable to delete',
        description: err instanceof ApiError ? err.message : 'Only drafts can be deleted.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <DashboardLayout
      title="Examinations"
      headerAction={
        <Button size="sm" onClick={() => navigate('/teacher/generate')}>
          <Sparkles className="w-4 h-4" aria-hidden="true" />
          <span>Create Quiz</span>
        </Button>
      }
    >
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start">
            {(['all', 'published', 'draft', 'archived'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`min-h-[38px] px-3.5 rounded-md text-xs font-semibold capitalize cursor-pointer ${
                  statusFilter === st
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search examinations"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title or subject..."
              className={`${inputClassName} pl-10`}
            />
          </div>
        </div>

        {loading ? (
          <LoadingBlock rows={5} />
        ) : quizzes.length === 0 ? (
          <EmptyState
            title="No examinations match your filter"
            description="Create a new assessment with Gemini AI or adjust your filter selection."
            action={
              <Button onClick={() => navigate('/teacher/generate')}>
                Open AI Quiz Studio
              </Button>
            }
          />
        ) : (
          <div className="hc-surface rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
            {quizzes.map((quiz) => (
              <div
                key={quiz.id}
                className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    <span
                      className={`font-semibold capitalize ${
                        quiz.status === 'published'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : quiz.status === 'draft'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-slate-500'
                      }`}
                    >
                      {quiz.status}
                    </span>{' '}
                    · {quiz.subject} · {quiz.questionCount} questions · {quiz.durationMinutes} min ·{' '}
                    Source: {quiz.sourceType}
                  </p>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {quiz.title}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Submissions: <span className="font-mono font-semibold">{quiz.submissionCount}</span> ·
                    Max attempts: {quiz.maxAttempts} · Proctoring:{' '}
                    {quiz.proctoringEnabled ? 'Consent-based' : 'Off'}
                    {quiz.scheduledStartAt
                      ? ` · Opens ${new Date(quiz.scheduledStartAt).toLocaleDateString()}`
                      : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => navigate(`/teacher/quizzes/${quiz.id}/edit`)}
                  >
                    <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Edit</span>
                  </Button>

                  {quiz.status !== 'published' && (
                    <Button
                      size="sm"
                      loading={busyId === quiz.id}
                      onClick={() => void changeStatus(quiz, 'published')}
                    >
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Publish</span>
                    </Button>
                  )}

                  {quiz.status === 'published' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={busyId === quiz.id}
                      onClick={() => void changeStatus(quiz, 'archived')}
                    >
                      <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Archive</span>
                    </Button>
                  )}

                  {quiz.status === 'draft' && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => setDeleteTarget(quiz)}
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Delete</span>
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete draft examination?"
        description={`Permanently delete "${deleteTarget?.title}" and all its draft questions? This action cannot be undone.`}
        confirmLabel="Delete Draft"
        loading={Boolean(busyId)}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </DashboardLayout>
  );
}
