import {
  Archive,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { PreviewFileTarget, VaultEntry } from '../types';
import { AppDialog, type AppDialogConfig } from './ui/AppDialog';

interface VaultDrawerProps {
  open: boolean;
  onClose: () => void;
  defaultFolder?: string;
  onOpenFileInCanvas: (relPath: string, title: string, content: string) => void;
  onPreviewFile: (target: PreviewFileTarget) => void;
}

export function VaultDrawer({
  open,
  onClose,
  defaultFolder = '00-Inbox',
  onOpenFileInCanvas,
  onPreviewFile,
}: VaultDrawerProps) {
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [vaultRoot, setVaultRoot] = useState('');
  const [indexStats, setIndexStats] = useState<{
    indexedFiles: number;
    totalChunks: number;
    totalPages: number;
  } | null>(null);
  const [syncingIndex, setSyncingIndex] = useState(false);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    '00-Inbox': true,
    '01-Courses': true,
    '02-Flashcards': true,
    '03-Exports': true,
  });
  const [uploadFolder, setUploadFolder] = useState(defaultFolder);
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<AppDialogConfig | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setUploadFolder(defaultFolder || '00-Inbox');
  }, [defaultFolder]);

  const loadTree = useCallback(async () => {
    setLoading(true);
    setNotice('');
    try {
      const [res, idxRes] = await Promise.all([
        api.vaultTree(''),
        api.getVaultIndexStatus('').catch(() => null),
      ]);
      setEntries(res.entries);
      setVaultRoot(res.vaultRoot);
      if (idxRes?.ok) {
        setIndexStats({
          indexedFiles: idxRes.indexedFiles,
          totalChunks: idxRes.totalChunks,
          totalPages: idxRes.totalPages,
        });
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '加载工作区失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void loadTree();
  }, [open, loadTree]);

  if (!open) return null;

  const openVisualPreview = (entry: VaultEntry) => {
    onPreviewFile({
      filename: entry.name,
      url: `/api/vault/download?path=${encodeURIComponent(entry.path)}&inline=1`,
      downloadUrl: `/api/vault/download?path=${encodeURIComponent(entry.path)}`,
      sizeBytes: entry.sizeBytes,
      vaultPath: entry.path,
    });
  };

  const handleOpenFile = async (entry: VaultEntry) => {
    const isVisualDoc = /\.(docx|pdf|xlsx|pptx|csv|tsv|png|jpg|jpeg|webp|gif|svg|html|htm|mp3|wav|m4a|ogg)$/i.test(
      entry.name
    );
    if (isVisualDoc) {
      openVisualPreview(entry);
      return;
    }
    try {
      const file = await api.vaultReadFile(entry.path);
      if (file.isBinaryDocument) {
        openVisualPreview(entry);
        return;
      }
      onOpenFileInCanvas(file.path, entry.name, file.content);
      onClose();
    } catch {
      openVisualPreview(entry);
    }
  };

  const handleCreateQuickNote = () => {
    setDialog({
      title: '新建学习笔记',
      description: `将保存在 StudyVault/${uploadFolder}/ 目录下`,
      confirmText: '创建并打开',
      fields: [
        {
          key: 'name',
          label: '文件名',
          placeholder: '例如：复习总结.md',
          defaultValue: '新笔记.md',
          required: true,
        },
      ],
      onConfirm: async (vals) => {
        const raw = (vals.name || '').trim();
        if (!raw) return;
        const clean = raw.endsWith('.md') ? raw : `${raw}.md`;
        const target = `${uploadFolder.replace(/\/+$/, '')}/${clean}`;
        try {
          const initial = `# ${clean.replace(/\.md$/i, '')}\n\n`;
          await api.vaultWriteFile(target, initial);
          await loadTree();
          onOpenFileInCanvas(target, clean, initial);
          onClose();
        } catch (err) {
          setNotice(err instanceof Error ? err.message : '创建失败');
        }
      },
    });
  };

  const handleDelete = (relPath: string) => {
    setDialog({
      title: '确认删除文件',
      description: `确定删除 StudyVault/${relPath} 吗？删除后无法恢复。`,
      confirmText: '确认删除',
      danger: true,
      onConfirm: async () => {
        try {
          await api.vaultDeleteFile(relPath);
          await loadTree();
        } catch (err) {
          setNotice(err instanceof Error ? err.message : '删除失败');
        }
      },
    });
  };

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setNotice('');
    try {
      for (const f of Array.from(files)) {
        await api.vaultUpload(f, uploadFolder);
      }
      setNotice(`已上传 ${files.length} 个文件到 ${uploadFolder}/`);
      await loadTree();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '上传失败');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const renderNode = (node: VaultEntry, depth = 0) => {
    if (node.type === 'dir') {
      const isOpen = Boolean(expanded[node.path]);
      return (
        <div key={node.path}>
          <div
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            className="flex items-center justify-between pr-2 py-1.5 rounded-xl hover:bg-[var(--bg-surface)] group cursor-pointer"
            onClick={() => {
              setExpanded((prev) => ({ ...prev, [node.path]: !prev[node.path] }));
              setUploadFolder(node.path);
            }}
          >
            <div className="flex items-center gap-1.5 min-w-0 text-xs font-medium">
              {isOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              )}
              {isOpen ? (
                <FolderOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              )}
              <span className="truncate">{node.name}</span>
            </div>
            {uploadFolder === node.path && (
              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 shrink-0">
                当前目录
              </span>
            )}
          </div>
          {isOpen && node.children?.map((ch) => renderNode(ch, depth + 1))}
        </div>
      );
    }

    return (
      <div
        key={node.path}
        style={{ paddingLeft: `${depth * 14 + 24}px` }}
        className="flex items-center justify-between pr-2 py-1.5 rounded-xl hover:bg-[var(--bg-surface)] group text-xs"
      >
        <button
          type="button"
          onClick={() => void handleOpenFile(node)}
          className="flex-1 min-w-0 flex items-center gap-1.5 text-left truncate cursor-pointer text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />
          <span className="truncate">{node.name}</span>
        </button>
        <div className="flex items-center gap-0.5 shrink-0 opacity-80 sm:opacity-0 sm:group-hover:opacity-100">
          <button
            type="button"
            onClick={() => openVisualPreview(node)}
            title="可视化预览"
            className="p-1 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
          </button>
          <a
            href={`/api/vault/download?path=${encodeURIComponent(node.path)}`}
            title="下载"
            className="p-1 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <Download className="w-3.5 h-3.5" />
          </a>
          <button
            type="button"
            onClick={() => void handleDelete(node.path)}
            title="删除"
            className="p-1 rounded-lg hover:bg-rose-500/10 text-rose-500 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md h-full bg-[var(--bg-main)] border-l border-[var(--border-subtle)] flex flex-col shadow-2xl"
      >
        <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-sm font-semibold">StudyVault 学习工作区</h2>
            <p className="text-[11px] text-[var(--text-muted)] truncate max-w-[260px]">
              Obsidian 兼容 Markdown 知识库
            </p>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void loadTree()}
              title="刷新"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center flex-wrap gap-2 text-xs shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            onChange={(e) => void handleUpload(e.target.files)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => void handleCreateQuickNote()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[var(--text-primary)] text-[var(--bg-main)] font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> 新建笔记
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> 上传课件到 {uploadFolder.split('/').pop()}
          </button>
          <a
            href="/api/vault/export-zip"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] ml-auto"
          >
            <Archive className="w-3.5 h-3.5" /> 导出 ZIP
          </a>
        </div>

        {notice && (
          <div className="px-4 py-2 text-xs bg-[var(--bg-surface)] text-[var(--text-secondary)] border-b border-[var(--border-subtle)]">
            {notice}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-2.5">
          {loading && entries.length === 0 ? (
            <div className="py-12 flex justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-[var(--text-muted)]" />
            </div>
          ) : (
            entries.map((ent) => renderNode(ent, 0))
          )}
        </div>

        {vaultRoot && (
          <div className="px-4 py-2 border-t border-[var(--border-subtle)] space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
              <span className="truncate">
                {indexStats
                  ? `已建库 ${indexStats.indexedFiles} 份资料 · ${indexStats.totalPages} 页 · 0 费本地索引`
                  : '0 费本地逐页教材索引'}
              </span>
              <button
                type="button"
                disabled={syncingIndex}
                onClick={async () => {
                  setSyncingIndex(true);
                  try {
                    const stats = await api.syncVaultIndex('');
                    setIndexStats({
                      indexedFiles: stats.indexedFiles,
                      totalChunks: stats.totalChunks,
                      totalPages: stats.totalPages,
                    });
                    setNotice(
                      `索引更新完成：新增/更新 ${stats.updatedFiles} 份，共 ${stats.totalPages} 页`
                    );
                  } catch (err) {
                    setNotice(err instanceof Error ? err.message : '索引同步失败');
                  } finally {
                    setSyncingIndex(false);
                  }
                }}
                className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer shrink-0 disabled:opacity-40"
              >
                <RefreshCw className={`w-3 h-3 ${syncingIndex ? 'animate-spin' : ''}`} />
                <span>重建索引</span>
              </button>
            </div>
            <div className="text-[10px] font-mono text-[var(--text-muted)] truncate opacity-75">
              沙箱目录：{vaultRoot}
            </div>
          </div>
        )}
      </div>

      <AppDialog config={dialog} onClose={() => setDialog(null)} />
    </div>
  );
}
