import {
  Check,
  Download,
  FileDiff,
  Loader2,
  ShieldAlert,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api';
import type { ApprovalWidget, WidgetItem } from '../../types';

interface ApprovalCardProps {
  widget: ApprovalWidget;
  onUpdate: (next: ApprovalWidget) => void;
  onAppendWidgets?: (extra: WidgetItem[]) => void;
}

export function ApprovalCard({ widget, onUpdate, onAppendWidgets }: ApprovalCardProps) {
  const [busy, setBusy] = useState(false);

  const handleDecision = async (decision: 'approve' | 'reject') => {
    setBusy(true);
    try {
      const res = await api.resolveApproval(widget.approvalId, decision);
      onUpdate({
        ...widget,
        status: res.status,
        resultText: res.resultText,
        generatedFiles: res.generatedFiles,
      });
      if (res.exportWidgets && res.exportWidgets.length > 0 && onAppendWidgets) {
        onAppendWidgets(res.exportWidgets);
      }
    } catch (err) {
      onUpdate({
        ...widget,
        status: 'failed',
        resultText: err instanceof Error ? err.message : '操作失败',
      });
    } finally {
      setBusy(false);
    }
  };

  const isPending = widget.status === 'pending';

  const headerIcon =
    widget.actionType === 'run_python' ? (
      <Terminal className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
    ) : widget.actionType === 'vault_delete' ? (
      <Trash2 className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
    ) : (
      <FileDiff className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
    );

  const statusBadge =
    widget.status === 'pending'
      ? { text: '等待你确认', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' }
      : widget.status === 'executed'
        ? { text: '已执行', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' }
        : widget.status === 'rejected'
          ? { text: '已拒绝', cls: 'bg-[var(--bg-hover)] text-[var(--text-muted)]' }
          : { text: '执行失败', cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' };

  return (
    <div className="my-3 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/70 overflow-hidden">
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {headerIcon}
          <span className="text-xs sm:text-sm font-semibold truncate">{widget.summary}</span>
        </div>
        <span className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full shrink-0 ${statusBadge.cls}`}>
          {statusBadge.text}
        </span>
      </div>

      <div className="p-3.5 space-y-3">
        {/* Diff Preview for Vault Update */}
        {widget.diffText && (
          <pre className="rounded-xl bg-[#0d0d0d] text-neutral-200 p-3 text-xs font-mono overflow-x-auto max-h-64 leading-relaxed">
            {widget.diffText.split('\n').map((line, i) => {
              const cls = line.startsWith('+')
                ? 'text-emerald-400'
                : line.startsWith('-')
                  ? 'text-rose-400'
                  : 'text-neutral-400';
              return (
                <div key={i} className={cls}>
                  {line}
                </div>
              );
            })}
          </pre>
        )}

        {/* Code Preview for Python Execution */}
        {widget.code && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>将在 StudyVault/03-Exports/ 沙箱短时运行（超时 25 秒自动回收内存），请审阅源码：</span>
            </div>
            <pre className="rounded-xl bg-[#0d0d0d] text-neutral-200 p-3 text-xs font-mono overflow-x-auto max-h-64 leading-relaxed">
              {widget.code}
            </pre>
          </div>
        )}

        {/* Action Buttons */}
        {isPending && (
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDecision('reject')}
              className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full border border-[var(--border-strong)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-40"
            >
              <X className="w-3.5 h-3.5" /> 拒绝
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDecision('approve')}
              className="inline-flex items-center gap-1 px-4 py-1.5 rounded-full bg-[var(--text-primary)] text-[var(--bg-main)] text-xs font-medium hover:opacity-90 cursor-pointer disabled:opacity-40"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>{widget.actionType === 'run_python' ? '允许运行脚本' : '允许并落盘'}</span>
            </button>
          </div>
        )}

        {/* Result Output */}
        {widget.resultText && (
          <div className="rounded-xl bg-[var(--bg-main)] border border-[var(--border-subtle)] p-3 text-xs whitespace-pre-wrap leading-relaxed text-[var(--text-secondary)]">
            {widget.resultText}
          </div>
        )}

        {widget.generatedFiles && widget.generatedFiles.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {widget.generatedFiles.map((fp) => (
              <a
                key={fp}
                href={`/api/vault/download?path=${encodeURIComponent(fp)}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-xs font-medium hover:underline"
              >
                <Download className="w-3.5 h-3.5" />
                <span>下载 {fp.split('/').pop()}</span>
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
