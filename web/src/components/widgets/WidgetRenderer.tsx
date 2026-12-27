import { Download, ExternalLink, FileEdit, FileText, Puzzle } from 'lucide-react';
import type { PanelState, PreviewFileTarget, WidgetItem } from '../../types';
import { InlineSandboxView } from '../openui/InlineSandboxView';
import { ApprovalCard } from './ApprovalCard';
import { ChecklistCard } from './ChecklistCard';
import { ComparisonCard } from './ComparisonCard';
import { FileExportCard } from './FileExportCard';
import { FlashcardDeck } from './FlashcardDeck';
import { FormulaLabCard } from './FormulaLabCard';
import { MindMapCard } from './MindMapCard';
import { QuizCard } from './QuizCard';
import { StepsCard } from './StepsCard';

interface WidgetRendererProps {
  widgets: WidgetItem[];
  onUpdateWidget: (updated: WidgetItem) => void;
  onAppendWidgets?: (extra: WidgetItem[]) => void;
  onOpenPanel: (panel: PanelState) => void;
  onOpenVaultFile: (relPath: string) => void;
  onPreviewFile?: (target: PreviewFileTarget) => void;
  onSendWrongToChat: (prompt: string) => void;
}

export function WidgetRenderer({
  widgets,
  onUpdateWidget,
  onAppendWidgets,
  onOpenPanel,
  onOpenVaultFile,
  onPreviewFile,
  onSendWrongToChat,
}: WidgetRendererProps) {
  if (!widgets || widgets.length === 0) return null;

  return (
    <div className="mt-2 space-y-2">
      {widgets.map((w) => {
        switch (w.type) {
          case 'quiz':
            return (
              <QuizCard
                key={w.id}
                widget={w}
                onUpdate={(next) => onUpdateWidget(next)}
                onSendWrongToChat={onSendWrongToChat}
              />
            );
          case 'flashcards':
            return (
              <FlashcardDeck
                key={w.id}
                widget={w}
                onUpdate={(next) => onUpdateWidget(next)}
              />
            );
          case 'mindmap':
            return <MindMapCard key={w.id} widget={w} />;
          case 'checklist':
            return (
              <ChecklistCard
                key={w.id}
                widget={w}
                onUpdate={(next) => onUpdateWidget(next)}
              />
            );
          case 'comparison':
            return <ComparisonCard key={w.id} widget={w} />;
          case 'steps':
            return <StepsCard key={w.id} widget={w} onAskStep={onSendWrongToChat} />;
          case 'formula_lab':
            return (
              <FormulaLabCard
                key={w.id}
                widget={w}
                onUpdate={(next) => onUpdateWidget(next)}
              />
            );
          case 'openui-state':
            return null;
          case 'approval':
            return (
              <ApprovalCard
                key={w.id}
                widget={w}
                onUpdate={(next) => onUpdateWidget(next)}
                onAppendWidgets={onAppendWidgets}
              />
            );
          case 'file_export':
            return (
              <FileExportCard
                key={w.id}
                widget={w}
                onOpenVaultFile={onOpenVaultFile}
                onPreviewFile={onPreviewFile}
                onRefineExport={onSendWrongToChat}
              />
            );
          case 'canvas':
            return (
              <button
                key={w.id}
                type="button"
                onClick={() =>
                  onOpenPanel({
                    kind: 'canvas',
                    title: w.title,
                    content: w.content,
                    vaultPath: w.vaultPath,
                  })
                }
                className="w-full my-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 hover:bg-[var(--bg-surface)] px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-[var(--bg-main)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                    <FileEdit className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{w.title}</div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">
                      {w.vaultPath ? `Canvas 笔记 · ${w.vaultPath}` : '点击在侧边 Canvas 面板阅读与划词精修'}
                    </div>
                  </div>
                </div>
                <ExternalLink className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              </button>
            );
          case 'artifact':
            return (
              <InlineSandboxView
                key={w.id}
                html={w.code}
                language={w.language}
                title={w.title}
                onExpand={() =>
                  onOpenPanel({
                    kind: 'artifact',
                    title: w.title,
                    language: w.language,
                    code: w.code,
                  })
                }
              />
            );
          case 'vault-file':
            return (
              <div
                key={w.id}
                className="inline-flex items-center gap-2 mr-2 my-1 px-3 py-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 text-xs"
              >
                <FileText className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="truncate max-w-[220px]">{w.summary}</span>
                <button
                  type="button"
                  onClick={() => onOpenVaultFile(w.path)}
                  className="text-[var(--text-primary)] underline underline-offset-2 cursor-pointer shrink-0"
                >
                  打开
                </button>
              </div>
            );
          case 'image':
            return (
              <div
                key={w.id}
                className="my-2 rounded-2xl overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 max-w-md"
              >
                <img src={w.url} alt={w.prompt} className="w-full h-auto block" />
                <div className="px-3 py-2 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                  <span className="truncate">{w.prompt}</span>
                  <a
                    href={w.url}
                    download
                    className="inline-flex items-center gap-1 text-[var(--text-primary)] shrink-0"
                  >
                    <Download className="w-3 h-3" /> 保存
                  </a>
                </div>
              </div>
            );
          case 'mcp-app':
            return (
              <div
                key={w.id}
                className="my-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 overflow-hidden"
              >
                <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] flex items-center gap-1.5 text-xs font-medium">
                  <Puzzle className="w-3.5 h-3.5 text-sky-500" />
                  <span>{w.title}</span>
                </div>
                <iframe
                  title={w.title}
                  sandbox="allow-scripts"
                  srcDoc={w.html}
                  className="w-full h-72 bg-white border-0"
                />
              </div>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}
