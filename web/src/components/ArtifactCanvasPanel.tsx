import {
  AlertTriangle,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Loader2,
  Printer,
  RefreshCw,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, streamCanvasRefine } from '../api';
import type { PanelState } from '../types';
import { MarkdownContent } from './MarkdownContent';
import { rewriteOfflineSandboxHtml } from './openui/InlineSandboxView';

interface ArtifactCanvasPanelProps {
  panel: PanelState;
  onClose: () => void;
  onUpdatePanel: (next: PanelState) => void;
  providerId: string | null;
  modelId: string | null;
  onRequestAutoFix?: (title: string, language: 'html' | 'svg', errorMsg: string, code: string) => void;
}

const REFINE_SHORTCUTS = [
  { label: '讲得更通俗', instruction: '请用更通俗易懂的大白话重写这段内容，保留严谨性' },
  { label: '举个直观例子', instruction: '请在保留原意基础上，补充一个直观的生活或几何例子帮助理解' },
  { label: '补充推导步骤', instruction: '请把这段里的数学或逻辑推导过程补充得更完整清晰' },
  { label: '精简提炼', instruction: '请把这段提炼成更紧凑、适合考前速记的要点形式' },
];

export function ArtifactCanvasPanel({
  panel,
  onClose,
  onUpdatePanel,
  providerId,
  modelId,
  onRequestAutoFix,
}: ArtifactCanvasPanelProps) {
  const [canvasView, setCanvasView] = useState<'preview' | 'edit'>('preview');
  const [artifactView, setArtifactView] = useState<'preview' | 'code'>('preview');
  const [iframeKey, setIframeKey] = useState(0);
  const [artifactError, setArtifactError] = useState<string | null>(null);

  const [vaultPath, setVaultPath] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const [copied, setCopied] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [exportMenuOpen]);

  // Canvas inline selection refinement state
  const [selectedText, setSelectedText] = useState('');
  const [customInstruction, setCustomInstruction] = useState('');
  const [refining, setRefining] = useState(false);
  const [refinedPreview, setRefinedPreview] = useState('');
  const refineAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!panel) return;
    setSaveNotice('');
    setSelectedText('');
    setRefinedPreview('');
    setArtifactError(null);
    if (panel.kind === 'canvas') {
      setVaultPath(
        panel.vaultPath ||
          `00-Inbox/${(panel.title || '学习笔记').replace(/[\\/:*?"<>|\s]+/g, '_')}.md`
      );
    }
  }, [panel?.kind, panel?.title]);

  useEffect(() => {
    if (!panel || panel.kind !== 'artifact') return;
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: string; message?: string } | null;
      if (
        data &&
        (data.type === 'pgpt-artifact-error' || data.type === 'pgpt-sandbox-error') &&
        data.message
      ) {
        setArtifactError(String(data.message));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [panel?.kind, iframeKey]);

  if (!panel) return null;

  const handleCopy = async () => {
    const text = panel.kind === 'canvas' ? panel.content : panel.code;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleSaveToVault = async () => {
    setSaving(true);
    setSaveNotice('');
    try {
      if (panel.kind === 'canvas') {
        const target = vaultPath.trim() || `00-Inbox/${panel.title || 'note'}.md`;
        await api.vaultWriteFile(target, panel.content);
        onUpdatePanel({ ...panel, vaultPath: target });
        setSaveNotice(`已保存到 StudyVault/${target}`);
      } else {
        const ext = panel.language === 'svg' ? 'svg' : 'html';
        const safe = (panel.title || 'artifact').replace(/[\\/:*?"<>|\s]+/g, '_');
        const target = `03-Exports/${safe}.${ext}`;
        await api.vaultWriteFile(target, panel.code);
        setSaveNotice(`已保存到 StudyVault/${target}`);
      }
    } catch (err) {
      setSaveNotice(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDownload = () => {
    const isCanvas = panel.kind === 'canvas';
    const content = isCanvas ? panel.content : panel.code;
    const ext = isCanvas ? 'md' : panel.language;
    const mime = isCanvas
      ? 'text/markdown;charset=utf-8'
      : panel.language === 'svg'
        ? 'image/svg+xml;charset=utf-8'
        : 'text/html;charset=utf-8';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(panel.title || 'export').replace(/[\\/:*?"<>|]+/g, '_')}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportFormatted = async (
    format: 'docx' | 'xlsx' | 'pptx' | 'pdf_html',
    preset: 'academic_cn' | 'notes' = 'academic_cn'
  ) => {
    if (panel.kind !== 'canvas') return;
    setExportMenuOpen(false);
    setExportingFormat(format);
    setSaveNotice('');
    try {
      const res = await api.exportDocument({
        format,
        title: panel.title,
        filename: panel.title,
        preset,
        markdown: panel.content,
        folder: '03-Exports',
      });
      if (format === 'pdf_html') {
        window.open(res.file.previewUrl, '_blank', 'noopener,noreferrer');
        setSaveNotice(`已生成可打印排版稿（StudyVault/${res.file.relPath}），在新页面点打印即可保存 PDF`);
      } else {
        const a = document.createElement('a');
        a.href = res.file.downloadUrl;
        a.download = res.file.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setSaveNotice(`已导出 ${res.file.filename} 并存入 StudyVault/${res.file.relPath}`);
      }
    } catch (err) {
      setSaveNotice(err instanceof Error ? err.message : '导出失败');
    } finally {
      setExportingFormat(null);
    }
  };

  const captureSelection = () => {
    const sel = window.getSelection()?.toString().trim() || '';
    if (sel.length >= 2 && sel.length <= 2000) {
      setSelectedText(sel);
      setRefinedPreview('');
    }
  };

  const runRefine = async (instruction: string) => {
    if (panel.kind !== 'canvas' || !selectedText || !instruction.trim()) return;
    refineAbortRef.current?.abort();
    const ctrl = new AbortController();
    refineAbortRef.current = ctrl;
    setRefining(true);
    setRefinedPreview('');
    try {
      await streamCanvasRefine(
        {
          fullContent: panel.content,
          selectedText,
          instruction,
          providerId,
          modelId,
        },
        (delta) => setRefinedPreview((prev) => prev + delta),
        ctrl.signal
      );
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setRefinedPreview(`精修失败：${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      setRefining(false);
    }
  };

  const applyRefinement = () => {
    if (panel.kind !== 'canvas' || !selectedText || !refinedPreview) return;
    const idx = panel.content.indexOf(selectedText);
    const nextContent =
      idx !== -1
        ? panel.content.slice(0, idx) + refinedPreview + panel.content.slice(idx + selectedText.length)
        : `${panel.content}\n\n${refinedPreview}`;
    onUpdatePanel({ ...panel, content: nextContent });
    setSelectedText('');
    setRefinedPreview('');
    setCustomInstruction('');
  };

  const isDark =
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const artifactSrcDoc =
    panel.kind === 'artifact'
      ? rewriteOfflineSandboxHtml(panel.code, origin, isDark, 'pgpt_sidepanel', panel.language).html
      : '';

  return (
    <section className="fixed inset-0 md:static z-40 md:z-10 md:w-[46%] lg:w-[44%] h-full flex flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-main)] shrink-0">
      {/* Header */}
      <div className="h-13 px-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0 flex items-center gap-2">
          <span className="text-sm font-semibold truncate">{panel.title}</span>
          <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)] text-[var(--text-muted)] shrink-0">
            {panel.kind === 'canvas' ? 'Canvas' : panel.language.toUpperCase()}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {panel.kind === 'canvas' ? (
            <div className="inline-flex rounded-xl bg-[var(--bg-surface)] p-0.5 text-xs mr-1">
              <button
                type="button"
                onClick={() => setCanvasView('preview')}
                className={`px-2 py-1 rounded-lg flex items-center gap-1 cursor-pointer ${
                  canvasView === 'preview' ? 'bg-[var(--bg-main)] font-medium shadow-2xs' : 'text-[var(--text-muted)]'
                }`}
              >
                <Eye className="w-3 h-3" /> 阅读
              </button>
              <button
                type="button"
                onClick={() => setCanvasView('edit')}
                className={`px-2 py-1 rounded-lg flex items-center gap-1 cursor-pointer ${
                  canvasView === 'edit' ? 'bg-[var(--bg-main)] font-medium shadow-2xs' : 'text-[var(--text-muted)]'
                }`}
              >
                <Edit3 className="w-3 h-3" /> 编辑
              </button>
            </div>
          ) : (
            <div className="inline-flex rounded-xl bg-[var(--bg-surface)] p-0.5 text-xs mr-1">
              <button
                type="button"
                onClick={() => setArtifactView('preview')}
                className={`px-2 py-1 rounded-lg flex items-center gap-1 cursor-pointer ${
                  artifactView === 'preview' ? 'bg-[var(--bg-main)] font-medium shadow-2xs' : 'text-[var(--text-muted)]'
                }`}
              >
                <Eye className="w-3 h-3" /> 演示
              </button>
              <button
                type="button"
                onClick={() => setArtifactView('code')}
                className={`px-2 py-1 rounded-lg flex items-center gap-1 cursor-pointer ${
                  artifactView === 'code' ? 'bg-[var(--bg-main)] font-medium shadow-2xs' : 'text-[var(--text-muted)]'
                }`}
              >
                <Code2 className="w-3 h-3" /> 源码
              </button>
            </div>
          )}

          {panel.kind === 'artifact' && artifactView === 'preview' && (
            <button
              type="button"
              onClick={() => setIframeKey((k) => k + 1)}
              title="重新加载演示"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleCopy()}
            title="复制全文"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
          {panel.kind === 'canvas' ? (
            <div ref={exportMenuRef} className="relative">
              <button
                type="button"
                disabled={Boolean(exportingFormat)}
                onClick={() => setExportMenuOpen((v) => !v)}
                title="一键导出 Word / PDF / Excel / Markdown"
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50"
              >
                {exportingFormat ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">导出</span>
                <ChevronDown className="w-3 h-3 opacity-60" />
              </button>

              {exportMenuOpen && (
                <div className="absolute right-0 top-full mt-1.5 z-50 w-56 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] shadow-xl p-1.5 space-y-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => void handleExportFormatted('docx', 'academic_cn')}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-surface)] text-left cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-medium">导出 Word (.docx)</div>
                      <div className="text-[10px] text-[var(--text-muted)]">黑体标题·宋体正文·三线表</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportFormatted('docx', 'notes')}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-surface)] text-left cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-medium">导出 Word (笔记版)</div>
                      <div className="text-[10px] text-[var(--text-muted)]">微软雅黑·现代紧凑排版</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportFormatted('pdf_html', 'academic_cn')}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-surface)] text-left cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-medium">导出 PDF（打印排版）</div>
                      <div className="text-[10px] text-[var(--text-muted)]">打开 A4 洁净版一键存 PDF</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportFormatted('xlsx', 'academic_cn')}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-surface)] text-left cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-medium">导出表格 (.xlsx)</div>
                      <div className="text-[10px] text-[var(--text-muted)]">自动提取文中表格为 Excel</div>
                    </div>
                  </button>
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                  <button
                    type="button"
                    onClick={() => {
                      setExportMenuOpen(false);
                      handleDownload();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl hover:bg-[var(--bg-surface)] text-left text-[var(--text-secondary)] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>下载原始 Markdown (.md)</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={handleDownload}
              title="下载本地副本"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="关闭面板"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Save-to-Vault compact bar for Canvas */}
      {panel.kind === 'canvas' && (
        <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center gap-2 text-xs shrink-0">
          <span className="text-[var(--text-muted)] shrink-0">StudyVault/</span>
          <input
            type="text"
            value={vaultPath}
            onChange={(e) => setVaultPath(e.target.value)}
            className="flex-1 min-w-0 bg-[var(--bg-main)] border border-[var(--border-subtle)] rounded-lg px-2 py-1 font-mono text-[11px] outline-none"
          />
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveToVault()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--text-primary)] text-[var(--bg-main)] font-medium hover:opacity-90 cursor-pointer shrink-0 disabled:opacity-40"
          >
            {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
            <span>保存</span>
          </button>
        </div>
      )}

      {saveNotice && (
        <div className="px-3.5 py-1.5 text-[11px] bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-b border-[var(--border-subtle)]">
          {saveNotice}
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto relative">
        {panel.kind === 'canvas' ? (
          canvasView === 'preview' ? (
            <div
              onMouseUp={captureSelection}
              onTouchEnd={captureSelection}
              className="p-5 pb-20"
            >
              <div className="text-[11px] text-[var(--text-muted)] mb-3">
                提示：用鼠标或手指划选任意段落，即可让 AI 只精修该片段
              </div>
              <MarkdownContent content={panel.content} />
            </div>
          ) : (
            <textarea
              value={panel.content}
              onChange={(e) => onUpdatePanel({ ...panel, content: e.target.value })}
              onSelect={(e) => {
                const ta = e.currentTarget;
                const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
                if (sel.length >= 2 && sel.length <= 2000) {
                  setSelectedText(sel);
                  setRefinedPreview('');
                }
              }}
              className="w-full h-full p-5 bg-transparent font-mono text-[13.5px] leading-relaxed outline-none resize-none"
            />
          )
        ) : artifactView === 'preview' ? (
          <iframe
            key={iframeKey}
            title={panel.title}
            sandbox="allow-scripts"
            srcDoc={artifactSrcDoc}
            className="w-full h-full bg-[var(--bg-main)] border-0"
          />
        ) : (
          <pre className="p-4 text-xs font-mono leading-relaxed overflow-auto h-full bg-[#0d0d0d] text-neutral-200">
            {panel.code}
          </pre>
        )}
      </div>

      {/* Inline Selection Refinement Bar (Canvas only) */}
      {panel.kind === 'canvas' && selectedText && (
        <div className="border-t border-[var(--border-strong)] bg-[var(--bg-sidebar)] p-3.5 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              局部精修已选片段（{selectedText.length} 字）
            </span>
            <button
              type="button"
              onClick={() => {
                refineAbortRef.current?.abort();
                setSelectedText('');
                setRefinedPreview('');
              }}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {REFINE_SHORTCUTS.map((s) => (
              <button
                key={s.label}
                type="button"
                disabled={refining}
                onClick={() => void runRefine(s.instruction)}
                className="px-2.5 py-1 rounded-full bg-[var(--bg-main)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[11px] cursor-pointer disabled:opacity-40"
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="flex gap-1.5">
            <input
              type="text"
              value={customInstruction}
              onChange={(e) => setCustomInstruction(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && customInstruction.trim()) {
                  void runRefine(customInstruction);
                }
              }}
              placeholder="输入修改指令，如：精简结构、补充具体示例..."
              className="flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-3 py-1.5 text-xs outline-none"
            />
            <button
              type="button"
              disabled={refining || !customInstruction.trim()}
              onClick={() => void runRefine(customInstruction)}
              className="px-3 py-1.5 rounded-xl bg-[var(--text-primary)] text-[var(--bg-main)] text-xs font-medium disabled:opacity-40 cursor-pointer"
            >
              {refining ? '改写中...' : '精修'}
            </button>
          </div>

          {refinedPreview && (
            <div className="rounded-xl border border-emerald-500/30 bg-[var(--bg-main)] p-3 space-y-2">
              <div className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                改写预览：
              </div>
              <div className="max-h-40 overflow-y-auto text-xs whitespace-pre-wrap leading-relaxed">
                {refinedPreview}
              </div>
              {!refining && (
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setRefinedPreview('')}
                    className="px-3 py-1 rounded-full text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                  >
                    放弃
                  </button>
                  <button
                    type="button"
                    onClick={applyRefinement}
                    className="px-3.5 py-1 rounded-full bg-emerald-600 text-white text-xs font-medium hover:opacity-90 cursor-pointer"
                  >
                    应用替换
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Runtime Error Auto-Fix Bar + Save button for Artifact */}
      {panel.kind === 'artifact' && (
        <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] shrink-0">
          {artifactError && (
            <div className="px-4 py-2 border-b border-rose-500/20 bg-rose-500/10 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 min-w-0 text-rose-600 dark:text-rose-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate" title={artifactError}>
                  沙盒脚本报错：{artifactError}
                </span>
              </div>
              {onRequestAutoFix && (
                <button
                  type="button"
                  onClick={() => {
                    const err = artifactError;
                    setArtifactError(null);
                    onRequestAutoFix(panel.title, panel.language, err, panel.code);
                  }}
                  className="px-2.5 py-1 rounded-full bg-rose-600 text-white text-[11px] font-medium hover:opacity-90 cursor-pointer shrink-0"
                >
                  一键让 AI 修复
                </button>
              )}
            </div>
          )}
          <div className="px-4 py-2.5 flex items-center justify-between text-xs">
            <span className="text-[var(--text-muted)]">严格沙箱运行（自动适配深浅主题）</span>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveToVault()}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Save className="w-3 h-3" /> 存入 Exports
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
