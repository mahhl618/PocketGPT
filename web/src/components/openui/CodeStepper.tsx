import { defineComponent } from '@openuidev/react-lang';
import { ChevronLeft, ChevronRight, Cpu, Pause, Play, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { z } from 'zod/v4';
import { MarkdownContent } from '../MarkdownContent';

const CodeStepperSchema = z.object({
  title: z.string(),
  complexity: z.string().optional(),
  code: z.string().optional(),
  steps: z.array(
    z.object({
      label: z.string(),
      explanation: z.string(),
      activeLine: z.number().optional(),
      array: z.array(z.union([z.string(), z.number()])).optional(),
      highlights: z.array(z.number()).optional(),
      sorted: z.array(z.number()).optional(),
      pointers: z.record(z.string(), z.number()).optional(),
      vars: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    })
  ),
});

function CodeStepperInner(props: z.infer<typeof CodeStepperSchema>) {
  const steps = Array.isArray(props.steps) ? props.steps : [];
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);

  const safeIdx = Math.max(0, Math.min(steps.length - 1, stepIdx));
  const cur = steps[safeIdx];

  useEffect(() => {
    if (!playing || steps.length <= 1) return;
    const timer = window.setInterval(() => {
      setStepIdx((prev) => {
        if (prev >= steps.length - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 1150);
    return () => window.clearInterval(timer);
  }, [playing, steps.length]);

  if (steps.length === 0 || !cur) return null;

  const codeLines = props.code ? props.code.split('\n') : [];
  const arr = Array.isArray(cur.array) ? cur.array : [];
  const highlights = new Set(Array.isArray(cur.highlights) ? cur.highlights : []);
  const sorted = new Set(Array.isArray(cur.sorted) ? cur.sorted : []);
  const pointersByIndex = new Map<number, string[]>();
  if (cur.pointers && typeof cur.pointers === 'object') {
    for (const [pName, pIdx] of Object.entries(cur.pointers)) {
      const list = pointersByIndex.get(pIdx) || [];
      list.push(pName);
      pointersByIndex.set(pIdx, list);
    }
  }
  const varEntries = cur.vars && typeof cur.vars === 'object' ? Object.entries(cur.vars) : [];

  return (
    <div className="pgpt-card my-2">
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Cpu className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <span className="text-[14px] font-semibold text-[var(--text-strong)] tracking-tight truncate">
            {props.title}
          </span>
          {props.complexity && (
            <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-[var(--bg-surface)] text-[var(--text-secondary)] shrink-0">
              {props.complexity}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setPlaying(false);
              setStepIdx(0);
            }}
            title="回到第 1 步"
            className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={safeIdx === 0}
            onClick={() => {
              setPlaying(false);
              setStepIdx((i) => Math.max(0, i - 1));
            }}
            title="上一步"
            className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] disabled:opacity-30 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (safeIdx >= steps.length - 1) setStepIdx(0);
              setPlaying((p) => !p);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer ${
              playing
                ? 'bg-indigo-600 text-white'
                : 'bg-[var(--text-strong)] text-[var(--bg-main)] hover:opacity-90'
            }`}
          >
            {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            <span>{playing ? '暂停' : '演示'}</span>
          </button>
          <button
            type="button"
            disabled={safeIdx >= steps.length - 1}
            onClick={() => {
              setPlaying(false);
              setStepIdx((i) => Math.min(steps.length - 1, i + 1));
            }}
            title="下一步"
            className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] disabled:opacity-30 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Step progress bar */}
      <div className="px-4 pt-2.5 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
        <span className="font-mono font-semibold text-[var(--text-strong)] tabular-nums shrink-0">
          Step {safeIdx + 1}/{steps.length}
        </span>
        <span className="font-medium text-[var(--text-secondary)] truncate">{cur.label}</span>
        <input
          type="range"
          min={0}
          max={Math.max(0, steps.length - 1)}
          value={safeIdx}
          onChange={(e) => {
            setPlaying(false);
            setStepIdx(Number(e.target.value));
          }}
          className="ml-auto w-24 sm:w-32 accent-[var(--text-strong)] cursor-pointer"
        />
      </div>

      <div className="p-4 space-y-3">
        {/* Visual Array / Memory Lane */}
        {arr.length > 0 && (
          <div className="rounded-xl bg-[var(--bg-main)] border border-[var(--border-subtle)] p-3.5 overflow-x-auto">
            <div className="flex items-end gap-2 min-w-max">
              {arr.map((cell, idx) => {
                const isHl = highlights.has(idx);
                const isSorted = sorted.has(idx);
                const ptrs = pointersByIndex.get(idx) || [];
                return (
                  <div key={idx} className="flex flex-col items-center gap-1 min-w-[44px]">
                    <div className="h-4 flex items-center gap-0.5 text-[10px] font-mono font-bold text-indigo-600 dark:text-indigo-400">
                      {ptrs.join(',')}
                    </div>
                    <div
                      className={`w-11 h-11 rounded-xl border flex items-center justify-center font-mono text-sm font-bold transition-all duration-200 ${
                        isHl
                          ? 'border-indigo-500 bg-indigo-500/18 text-indigo-600 dark:text-indigo-200 scale-105 shadow-xs'
                          : isSorted
                            ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-strong)]'
                      }`}
                    >
                      {String(cell)}
                    </div>
                    <span className="text-[10px] font-mono text-[var(--text-muted)] tabular-nums">
                      [{idx}]
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Register / Variable Chips */}
        {varEntries.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {varEntries.map(([k, v]) => (
              <div
                key={k}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-main)] border border-[var(--border-subtle)] font-mono text-xs"
              >
                <span className="text-[var(--text-muted)]">{k}</span>
                <span className="text-[var(--text-muted)]">=</span>
                <span className="font-bold text-[var(--text-strong)]">{String(v)}</span>
              </div>
            ))}
          </div>
        )}

        {/* Explanation */}
        <div className="rounded-xl bg-[var(--bg-main)]/80 border border-[var(--border-subtle)] px-3.5 py-2.5">
          <MarkdownContent content={cur.explanation} compact />
        </div>

        {/* Optional Code View with Active Line Highlight */}
        {codeLines.length > 0 && (
          <div className="rounded-xl overflow-hidden border border-white/10 bg-[#0d0f13] text-xs font-mono overflow-x-auto py-2">
            {codeLines.map((line, i) => {
              const lineNo = i + 1;
              const active = cur.activeLine === lineNo;
              return (
                <div
                  key={i}
                  className={`px-3 py-0.5 flex items-start gap-3 ${
                    active ? 'bg-indigo-500/25 text-white border-l-2 border-indigo-400' : 'text-neutral-300'
                  }`}
                >
                  <span className="w-5 text-right text-neutral-500 select-none shrink-0 tabular-nums">
                    {lineNo}
                  </span>
                  <span className="whitespace-pre">{line || ' '}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export const CodeStepper = defineComponent({
  name: 'CodeStepper',
  props: CodeStepperSchema,
  description:
    'Interactive CS algorithm / data structure / OS / CPU / DP step-by-step visualizer with Play/Pause, array cells, pointer labels, variable watches, and active code line highlight.',
  component: ({ props }) => <CodeStepperInner {...props} />,
});
