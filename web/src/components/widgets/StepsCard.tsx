import { ChevronDown, ChevronRight, HelpCircle, ListOrdered } from 'lucide-react';
import { useState } from 'react';
import type { StepsWidget } from '../../types';
import { MarkdownContent } from '../MarkdownContent';

interface StepsCardProps {
  widget: StepsWidget;
  onAskStep?: (prompt: string) => void;
}

export function StepsCard({ widget, onAskStep }: StepsCardProps) {
  const steps = widget.steps || [];
  const [openMap, setOpenMap] = useState<Record<number, boolean>>({ 0: true });

  if (steps.length === 0) return null;

  const allOpen = steps.every((_, i) => Boolean(openMap[i]));
  const toggleAll = () => {
    const next: Record<number, boolean> = {};
    steps.forEach((_, i) => {
      next[i] = !allOpen;
    });
    setOpenMap(next);
  };

  return (
    <div className="pgpt-card my-3">
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ListOrdered className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            <span className="text-[14px] font-semibold text-[var(--text-strong)] tracking-tight truncate">
              {widget.title}
            </span>
          </div>
          {widget.subtitle && (
            <p className="text-xs text-[var(--text-muted)] mt-0.5 pl-6">{widget.subtitle}</p>
          )}
        </div>
        <button
          type="button"
          onClick={toggleAll}
          className="text-[11px] px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer shrink-0 transition-colors"
        >
          {allOpen ? '全部收起' : '全部展开'}
        </button>
      </div>

      <ol className="px-4 py-3.5 sm:px-5 space-y-3">
        {steps.map((step, idx) => {
          const isOpen = Boolean(openMap[idx]);
          const isLast = idx === steps.length - 1;
          const rawBadge = (step.badge || '').trim();
          const showBadge =
            rawBadge.length > 0 &&
            rawBadge !== String(idx + 1) &&
            rawBadge.toLowerCase() !== `step ${idx + 1}` &&
            rawBadge !== `第${idx + 1}步`;

          return (
            <li key={idx} className="relative pl-7">
              {!isLast && (
                <span
                  aria-hidden="true"
                  className="absolute left-[9px] top-6 bottom-[-14px] w-px bg-[var(--border-subtle)]"
                />
              )}

              <button
                type="button"
                onClick={() => setOpenMap((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                className="w-full flex items-start gap-2 text-left group/step cursor-pointer"
              >
                <span
                  className={`absolute left-0 top-0.5 w-5 h-5 rounded-full text-[11px] font-semibold flex items-center justify-center shrink-0 tabular-nums transition-colors ${
                    isOpen
                      ? 'bg-[var(--text-strong)] text-[var(--bg-main)]'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] group-hover/step:bg-[var(--bg-hover)]'
                  }`}
                >
                  {idx + 1}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[13.5px] font-semibold text-[var(--text-strong)]">
                      {step.title}
                    </span>
                    {showBadge && (
                      <span className="text-[10.5px] px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)] text-[var(--text-secondary)] font-medium">
                        {rawBadge}
                      </span>
                    )}
                  </div>
                  <div className="text-[var(--text-secondary)] mt-0.5">
                    <MarkdownContent content={step.summary} compact />
                  </div>
                </div>
                {step.detail ? (
                  isOpen ? (
                    <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0 mt-0.5" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0 mt-0.5" />
                  )
                ) : null}
              </button>

              {isOpen && step.detail && (
                <div className="mt-2 pt-2.5 pb-1 px-3.5 rounded-xl bg-[var(--bg-surface)]/55 space-y-2">
                  <MarkdownContent content={step.detail} compact />
                  {onAskStep && (
                    <div className="flex justify-end pb-1">
                      <button
                        type="button"
                        onClick={() =>
                          onAskStep(
                            `关于「${widget.title}」的第 ${idx + 1} 步（${step.title}），我不太理解，请用更通俗的直观例子帮我拆解一下。`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--bg-main)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-strong)] cursor-pointer transition-colors"
                      >
                        <HelpCircle className="w-3 h-3" />
                        <span>这步没懂 · 追问 AI</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
