import {
  Download,
  Edit3,
  Eye,
  FileText,
  Loader2,
  Maximize2,
  Minimize2,
  X,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { api } from '../api';
import type { PreviewFileTarget } from '../types';

const LazyUniversalFileViewer = lazy(() => import('./preview/UniversalFileViewer'));

interface FilePreviewModalProps {
  target: PreviewFileTarget | null;
  onClose: () => void;
  onOpenVaultInCanvas?: (relPath: string) => void;
  onQuoteToChat?: (text: string) => void;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function FilePreviewModal({
  target,
  onClose,
  onOpenVaultInCanvas,
  onQuoteToChat,
}: FilePreviewModalProps) {
  const [fullscreen, setFullscreen] = useState(false);
  const [mode, setMode] = useState<'visual' | 'extracted'>('visual');
  const [extractedText, setExtractedText] = useState<string | null>(null);
  const [extractedLoading, setExtractedLoading] = useState(false);

  useEffect(() => {
    setMode('visual');
    setExtractedText(null);
    setExtractedLoading(false);
  }, [target?.url, target?.attachmentId]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose]);

  useEffect(() => {
    if (!target?.attachmentId || mode !== 'extracted' || extractedText !== null) return;
    let cancelled = false;
    setExtractedLoading(true);
    api
      .getAttachmentPreview(target.attachmentId)
      .then((res) => {
        if (!cancelled) {
          setExtractedText(res.extractedText || '（该附件无提取文本）');
          setExtractedLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setExtractedText('读取提取文本失败');
          setExtractedLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [target?.attachmentId, mode, extractedText]);

  if (!target) return null;

  const ext = (target.filename.split('.').pop() || '').toUpperCase();
  const isEditableVaultText = Boolean(
    target.vaultPath &&
      onOpenVaultInCanvas &&
      /\.(md|markdown|txt|json|csv|tex|py|js|ts|html|css|yml|yaml)$/i.test(target.filename)
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`flex flex-col bg-[var(--bg-main)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden transition-all ${
          fullscreen
            ? 'w-full h-full rounded-none'
            : 'w-full h-full sm:w-[94vw] sm:max-w-5xl sm:h-[88vh] sm:rounded-3xl'
        }`}
      >
        {/* Top Bar */}
        <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
            <span className="text-sm font-semibold truncate">{target.filename}</span>
            {ext && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)] text-[var(--text-muted)] shrink-0">
                {ext}
              </span>
            )}
            {target.sizeBytes ? (
              <span className="text-[11px] text-[var(--text-muted)] hidden md:inline shrink-0">
                {formatBytes(target.sizeBytes)}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {target.attachmentId && (
              <div className="inline-flex rounded-xl bg-[var(--bg-surface)] p-0.5 text-xs mr-1">
                <button
                  type="button"
                  onClick={() => setMode('visual')}
                  className={`px-2 py-1 rounded-lg flex items-center gap-1 cursor-pointer ${
                    mode === 'visual'
                      ? 'bg-[var(--bg-main)] font-medium shadow-2xs text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span className="hidden sm:inline">原样预览</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMode('extracted')}
                  className={`px-2 py-1 rounded-lg flex items-center gap-1 cursor-pointer ${
                    mode === 'extracted'
                      ? 'bg-[var(--bg-main)] font-medium shadow-2xs text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  <FileText className="w-3 h-3" />
                  <span className="hidden sm:inline">AI读取文本</span>
                </button>
              </div>
            )}

            {isEditableVaultText && target.vaultPath && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenVaultInCanvas?.(target.vaultPath!);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-[var(--border-strong)] hover:bg-[var(--bg-surface)] text-xs font-medium cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">编辑</span>
              </button>
            )}

            <a
              href={target.downloadUrl}
              download={target.filename}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[var(--text-primary)] text-[var(--bg-main)] hover:opacity-90 text-xs font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">下载</span>
            </a>

            <button
              type="button"
              onClick={() => setFullscreen((f) => !f)}
              title={fullscreen ? '退出全屏' : '全屏预览'}
              className="hidden sm:inline-flex p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer"
            >
              {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={onClose}
              title="关闭 (Esc)"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {mode === 'extracted' ? (
            <div className="flex-1 overflow-y-auto p-5">
              {extractedLoading ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>正在加载 AI 读取的结构化文本...</span>
                </div>
              ) : (
                <pre className="text-[13px] font-sans leading-relaxed whitespace-pre-wrap break-words text-[var(--text-primary)] max-w-3xl mx-auto">
                  {extractedText}
                </pre>
              )}
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="flex-1 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>正在按需加载多格式文档预览引擎...</span>
                </div>
              }
            >
              <LazyUniversalFileViewer
                target={target}
                onQuoteToChat={onQuoteToChat}
              />
            </Suspense>
          )}
        </div>
      </div>
    </div>
  );
}
