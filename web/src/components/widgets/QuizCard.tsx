import { BookOpenCheck, CheckCircle2, ClipboardCheck, Loader2, RotateCcw, Sparkles, XCircle } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api';
import type { QuizWidget } from '../../types';
import { MarkdownContent } from '../MarkdownContent';

interface QuizCardProps {
  widget: QuizWidget;
  onUpdate: (next: QuizWidget) => void;
  onSendWrongToChat: (prompt: string) => void;
}

export function QuizCard({ widget, onUpdate, onSendWrongToChat }: QuizCardProps) {
  const [answers, setAnswers] = useState<Record<string, string>>(widget.userAnswers || {});
  const [submitted, setSubmitted] = useState(Boolean(widget.submitted));
  const [savingWrong, setSavingWrong] = useState(false);
  const [savedWrongMsg, setSavedWrongMsg] = useState('');

  const isCorrect = (qId: string, expected: string) => {
    const got = (answers[qId] || '').trim().toLowerCase();
    const exp = (expected || '').trim().toLowerCase();
    return Boolean(got) && got === exp;
  };

  const correctCount = widget.questions.filter((q) => isCorrect(q.id, q.answer)).length;
  const wrongQuestions = widget.questions.filter((q) => !isCorrect(q.id, q.answer));

  const handleSubmit = () => {
    setSubmitted(true);
    onUpdate({ ...widget, userAnswers: answers, submitted: true });
  };

  const handleReset = () => {
    setAnswers({});
    setSubmitted(false);
    onUpdate({ ...widget, userAnswers: {}, submitted: false });
  };

  const handleSaveWrongToHub = async () => {
    if (wrongQuestions.length === 0 || savingWrong) return;
    setSavingWrong(true);
    setSavedWrongMsg('');
    try {
      const res = await api.createStudyCards({
        deck: `错题本 · ${widget.title.slice(0, 20)}`,
        cards: wrongQuestions.map((q) => ({
          front: q.prompt,
          back: `**正确答案**：${q.answer}\n\n${q.explanation || ''}`,
          tags: ['错题'],
        })),
      });
      window.dispatchEvent(new CustomEvent('pgpt-cards-changed'));
      setSavedWrongMsg(`已收录 ${res.addedCount} 道错题进间隔重复复习本`);
    } catch (err) {
      setSavedWrongMsg(err instanceof Error ? err.message : '收录失败');
    } finally {
      setSavingWrong(false);
    }
  };

  const handleExplainWrong = () => {
    const summary = wrongQuestions
      .map(
        (q, i) =>
          `${i + 1}. 题目：${q.prompt}\n   我的回答：${answers[q.id] || '未作答'}\n   正确答案：${q.answer}`
      )
      .join('\n');
    onSendWrongToChat(`我刚做完《${widget.title}》，下面这 ${wrongQuestions.length} 道题做错了，请针对我的错因逐一拆解讲解，并补一道类似变式题帮我巩固：\n\n${summary}`);
  };

  return (
    <div className="pgpt-card my-3">
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <ClipboardCheck className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <span className="text-[14px] font-semibold text-[var(--text-strong)] tracking-tight truncate">
            {widget.title}
          </span>
          <span className="text-[11px] text-[var(--text-muted)] shrink-0 tabular-nums">
            {widget.questions.length} 题
          </span>
        </div>
        {submitted && (
          <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[var(--bg-main)] border border-[var(--border-subtle)] text-[var(--text-strong)]">
            得分：{correctCount} / {widget.questions.length}
          </span>
        )}
      </div>

      <div className="p-4 space-y-3.5">
        {widget.questions.map((q, idx) => {
          const picked = answers[q.id] || '';
          const ok = submitted && isCorrect(q.id, q.answer);

          return (
            <div
              key={q.id}
              className="rounded-xl bg-[var(--bg-main)] border border-[var(--border-subtle)] p-3.5 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <span className="text-xs font-semibold text-[var(--text-muted)] mt-0.5 shrink-0 tabular-nums">
                    {idx + 1}.
                  </span>
                  <div className="min-w-0 flex-1 text-[var(--text-strong)]">
                    <MarkdownContent content={q.prompt} compact />
                  </div>
                </div>
                {submitted &&
                  (ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  ))}
              </div>

              {q.type === 'fill' ? (
                <input
                  type="text"
                  disabled={submitted}
                  value={picked}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder="输入你的答案..."
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs outline-none disabled:opacity-75"
                />
              ) : (
                <div className="grid grid-cols-1 gap-1.5">
                  {(q.options || []).map((opt) => {
                    const selected = picked === opt;
                    const isAns = opt.trim().toLowerCase() === q.answer.trim().toLowerCase();
                    let style =
                      'border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 hover:bg-[var(--bg-surface)] text-[var(--text-primary)]';
                    if (submitted) {
                      if (isAns) {
                        style =
                          'border-emerald-500/50 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200';
                      } else if (selected && !isAns) {
                        style =
                          'border-rose-500/50 bg-rose-500/12 text-rose-800 dark:text-rose-200';
                      }
                    } else if (selected) {
                      style =
                        'border-[var(--text-strong)] bg-[var(--bg-surface)] text-[var(--text-strong)] font-medium';
                    }

                    return (
                      <button
                        key={opt}
                        type="button"
                        disabled={submitted}
                        onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                        className={`w-full text-left px-3 py-2 rounded-xl border transition-colors cursor-pointer disabled:cursor-default ${style}`}
                      >
                        <MarkdownContent content={opt} compact />
                      </button>
                    );
                  })}
                </div>
              )}

              {submitted && (
                <div className="bg-[var(--bg-surface)]/65 rounded-xl px-3 py-2.5 border-l-2 border-emerald-500/50 space-y-1">
                  <div className="text-xs font-bold text-[var(--text-strong)]">答案：{q.answer}</div>
                  <div className="text-[var(--text-secondary)]">
                    <MarkdownContent content={q.explanation} compact />
                  </div>
                </div>
              )}
            </div>
          );
        })}

        <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
          {!submitted ? (
            <button
              type="button"
              onClick={handleSubmit}
              className="px-4 py-2 rounded-full bg-[var(--text-strong)] text-[var(--bg-main)] text-xs font-semibold hover:opacity-90 cursor-pointer"
            >
              提交并判分
            </button>
          ) : (
            <div className="flex items-center flex-wrap gap-2">
              {wrongQuestions.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleExplainWrong}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[var(--text-strong)] text-[var(--bg-main)] text-xs font-semibold hover:opacity-90 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>把 {wrongQuestions.length} 道错题发给 AI 讲解</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingWrong}
                    onClick={() => void handleSaveWrongToHub()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-medium hover:opacity-90 cursor-pointer disabled:opacity-40"
                  >
                    {savingWrong ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <BookOpenCheck className="w-3.5 h-3.5" />
                    )}
                    <span>错题入复习本</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-full border border-[var(--border-strong)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>重做</span>
              </button>
              {savedWrongMsg && (
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
                  {savedWrongMsg}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
