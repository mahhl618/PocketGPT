import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Presentation,
  Printer,
  ScanEye,
  Sparkles,
} from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api';
import { captureDocumentPreviewSnapshots } from '../../lib/docVisualCapture';
import type { FileExportWidget, PreviewFileTarget, VisualReviewResult } from '../../types';

interface FileExportCardProps {
  widget: FileExportWidget;
  onOpenVaultFile: (relPath: string) => void;
  onPreviewFile?: (target: PreviewFileTarget) => void;
  onRefineExport?: (prompt: string) => void;
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFormatVisual(format: string, isImage?: boolean) {
  const fmt = (format || '').toLowerCase();
  if (isImage || ['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif'].includes(fmt)) {
    return {
      badge: fmt.toUpperCase() || 'IMG',
      cls: 'bg-violet-500/14 text-violet-600 dark:text-violet-300 border-violet-500/25',
      icon: ImageIcon,
    };
  }
  if (fmt === 'docx' || fmt === 'doc') {
    return {
      badge: 'DOCX',
      cls: 'bg-blue-500/14 text-blue-600 dark:text-blue-300 border-blue-500/25',
      icon: FileText,
    };
  }
  if (fmt === 'xlsx' || fmt === 'xls') {
    return {
      badge: 'XLSX',
      cls: 'bg-emerald-500/14 text-emerald-600 dark:text-emerald-300 border-emerald-500/25',
      icon: FileSpreadsheet,
    };
  }
  if (fmt === 'csv' || fmt === 'tsv') {
    return {
      badge: 'CSV',
      cls: 'bg-teal-500/14 text-teal-600 dark:text-teal-300 border-teal-500/25',
      icon: FileSpreadsheet,
    };
  }
  if (fmt === 'pptx' || fmt === 'ppt') {
    return {
      badge: 'PPTX',
      cls: 'bg-orange-500/14 text-orange-600 dark:text-orange-300 border-orange-500/25',
      icon: Presentation,
    };
  }
  if (fmt === 'pdf' || fmt === 'pdf_html' || fmt === 'html') {
    return {
      badge: fmt === 'pdf_html' ? 'PDF 排版' : fmt.toUpperCase(),
      cls: 'bg-rose-500/14 text-rose-600 dark:text-rose-300 border-rose-500/25',
      icon: Printer,
    };
  }
  return {
    badge: fmt.toUpperCase() || 'FILE',
    cls: 'bg-[var(--bg-main)] text-[var(--text-secondary)] border-[var(--border-subtle)]',
    icon: FileCode2,
  };
}

export function FileExportCard({
  widget,
  onOpenVaultFile,
  onPreviewFile,
  onRefineExport,
}: FileExportCardProps) {
  const visual = getFormatVisual(widget.format, widget.isImage);
  const Icon = visual.icon;
  const fmt = (widget.format || '').toLowerCase();
  const isTextEditable = ['md', 'txt', 'csv', 'json', 'py', 'ts', 'js'].includes(fmt);
  const canVisualReview = ['docx', 'pdf', 'pptx', 'pdf_html', 'html'].includes(fmt);

  const previewHref =
    widget.previewUrl || `/api/vault/download?path=${encodeURIComponent(widget.relPath)}&inline=1`;
  const downloadHref =
    widget.downloadUrl || `/api/vault/download?path=${encodeURIComponent(widget.relPath)}`;

  const [auditOpen, setAuditOpen] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [reviewErr, setReviewErr] = useState('');
  const [reviewState, setReviewState] = useState<{
    usedModel: string | null;
    visionUsed: boolean;
    review: VisualReviewResult;
  } | null>(null);

  const openVisualPreview = () => {
    onPreviewFile?.({
      filename: widget.filename,
      url: previewHref,
      downloadUrl: downloadHref,
      sizeBytes: widget.sizeBytes,
      vaultPath: widget.relPath,
    });
  };

  const handleRunVisualReview = async () => {
    if (reviewing) return;
    setReviewing(true);
    setReviewErr('');
    try {
      const snapshots = await captureDocumentPreviewSnapshots(previewHref, fmt);
      const res = await api.visualReviewExport({
        relPath: widget.relPath,
        filename: widget.filename,
        pageImagesBase64: snapshots,
      });
      if (res.ok) {
        setReviewState({
          usedModel: res.usedModel,
          visionUsed: res.visionUsed,
          review: res.review,
        });
      } else {
        setReviewErr('审版未完成，请稍后重试');
      }
    } catch (err) {
      setReviewErr(err instanceof Error ? err.message : '审版请求失败');
    } finally {
      setReviewing(false);
    }
  };

  const audit = widget.audit;
  const auditIssues = audit?.issues || [];
  const auditWarnings = audit?.warnings || [];
  const hasAuditAlerts = auditIssues.length > 0 || auditWarnings.length > 0;

  return (
    <div className="my-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 overflow-hidden shadow-2xs">
      {widget.isImage && (
        <button
          type="button"
          onClick={openVisualPreview}
          className="w-full block bg-white/95 dark:bg-black/40 border-b border-[var(--border-subtle)] p-2 text-center cursor-zoom-in"
        >
          <img
            src={previewHref}
            alt={widget.filename}
            className="max-h-72 max-w-full mx-auto rounded-lg object-contain"
          />
        </button>
      )}

      <div className="px-3.5 py-3 flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap">
        <div
          onClick={openVisualPreview}
          className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer group"
          title="点击立即预览文件内容"
        >
          <div
            className={`w-10 h-10 rounded-xl border flex flex-col items-center justify-center shrink-0 ${visual.cls}`}
          >
            <Icon className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-semibold text-[var(--text-primary)] group-hover:underline truncate">
                {widget.filename}
              </span>
              <span
                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md border shrink-0 ${visual.cls}`}
              >
                {visual.badge}
              </span>
            </div>
            <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
              <span>{formatSize(widget.sizeBytes)}</span>
              {widget.summary && <span> · {widget.summary}</span>}
              <span className="hidden sm:inline font-mono"> · StudyVault/{widget.relPath}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-1.5 shrink-0 w-full sm:w-auto justify-end">
          {canVisualReview && (
            <button
              type="button"
              disabled={reviewing}
              onClick={() => void handleRunVisualReview()}
              title="按需调用排版审稿（PDF/PPT 自动附带页面快照）"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors disabled:opacity-50"
            >
              {reviewing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ScanEye className="w-3.5 h-3.5" />
              )}
              <span>视觉审版</span>
            </button>
          )}
          {onPreviewFile && (
            <button
              type="button"
              onClick={openVisualPreview}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>{fmt === 'pdf_html' ? '预览 / 存 PDF' : '预览'}</span>
            </button>
          )}
          {isTextEditable && (
            <button
              type="button"
              onClick={() => onOpenVaultFile(widget.relPath)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>编辑</span>
            </button>
          )}
          <a
            href={downloadHref}
            download={widget.filename}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--text-primary)] text-[var(--bg-main)] hover:opacity-90 text-xs font-medium transition-opacity"
          >
            <Download className="w-3.5 h-3.5" />
            <span>直接下载</span>
          </a>
        </div>
      </div>

      {/* Zero-Cost Automatic Structural Audit Line */}
      {audit && (
        <div className="px-3.5 pb-2.5">
          <button
            type="button"
            onClick={() => setAuditOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 text-[11px] cursor-pointer ${
              hasAuditAlerts
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-600/90 dark:text-emerald-400/90'
            }`}
          >
            {hasAuditAlerts ? (
              <AlertTriangle className="w-3 h-3 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3 h-3 shrink-0" />
            )}
            <span>
              {hasAuditAlerts
                ? `结构校验 ${audit.score} 分 · 发现 ${auditIssues.length + auditWarnings.length} 处排版提醒（点此展开）`
                : `结构校验 ${audit.score} 分 · 无残留符号或空页`}
            </span>
          </button>

          {auditOpen && hasAuditAlerts && (
            <ul className="mt-1.5 pl-4 list-disc space-y-0.5 text-[11px] text-[var(--text-secondary)]">
              {auditIssues.map((it, i) => (
                <li key={`i-${i}`} className="text-rose-600 dark:text-rose-400">
                  {it}
                </li>
              ))}
              {auditWarnings.map((it, i) => (
                <li key={`w-${i}`}>{it}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {reviewErr && (
        <div className="px-3.5 pb-2.5 text-[11px] text-rose-500">{reviewErr}</div>
      )}

      {/* On-Demand Visual Review Result Panel */}
      {reviewState && (
        <div className="mx-3.5 mb-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3 text-xs space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--text-strong)] inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>
                审版评分 {reviewState.review.score}/10 ·{' '}
                {reviewState.visionUsed ? '视觉页面审校' : '结构语义审校'}
              </span>
            </span>
            {reviewState.usedModel && (
              <span className="text-[10.5px] font-mono text-[var(--text-muted)]">
                {reviewState.usedModel}
              </span>
            )}
          </div>
          <ul className="list-disc pl-4 space-y-1 text-[11.5px] text-[var(--text-secondary)]">
            {reviewState.review.findings.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
          {reviewState.review.fixPrompt && onRefineExport && (
            <div className="pt-1 flex justify-end">
              <button
                type="button"
                onClick={() => onRefineExport(reviewState.review.fixPrompt)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--text-strong)] text-[var(--bg-main)] text-[11.5px] font-medium hover:opacity-90 cursor-pointer"
              >
                <Sparkles className="w-3 h-3" />
                <span>一键按审版意见精修</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
