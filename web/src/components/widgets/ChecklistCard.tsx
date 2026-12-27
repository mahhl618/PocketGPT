import { CheckSquare, ListTodo, Square } from 'lucide-react';
import type { ChecklistWidget } from '../../types';
import { MarkdownContent } from '../MarkdownContent';

interface ChecklistCardProps {
  widget: ChecklistWidget;
  onUpdate: (next: ChecklistWidget) => void;
}

export function ChecklistCard({ widget, onUpdate }: ChecklistCardProps) {
  const doneCount = widget.items.filter((i) => i.done).length;
  const pct = widget.items.length > 0 ? Math.round((doneCount / widget.items.length) * 100) : 0;

  const toggle = (itemId: string) => {
    onUpdate({
      ...widget,
      items: widget.items.map((it) => (it.id === itemId ? { ...it, done: !it.done } : it)),
    });
  };

  return (
    <div className="pgpt-card my-3">
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <ListTodo className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <span className="text-[14px] font-semibold text-[var(--text-strong)] tracking-tight truncate">
            {widget.title}
          </span>
        </div>
        <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
          {doneCount}/{widget.items.length} ({pct}%)
        </span>
      </div>

      <div className="h-[3px] bg-[var(--bg-surface)]">
        <div
          className="h-full bg-[var(--text-strong)] transition-all duration-200"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="p-3 space-y-1">
        {widget.items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => toggle(item.id)}
            className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-main)] text-left transition-colors cursor-pointer"
          >
            {item.done ? (
              <CheckSquare className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            ) : (
              <Square className="w-4 h-4 text-[var(--text-muted)] shrink-0 mt-0.5" />
            )}
            <div className={item.done ? 'line-through opacity-55 flex-1 min-w-0' : 'flex-1 min-w-0'}>
              <MarkdownContent content={item.text} compact />
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
