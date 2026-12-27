import {
  Check,
  CheckSquare,
  Edit3,
  Folder,
  FolderInput,
  FolderKanban,
  FolderPlus,
  MessageSquarePlus,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  Pin,
  Search,
  Settings,
  Square,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { ConversationItem, ProjectItem, ThemeMode } from '../types';

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  projects: ProjectItem[];
  activeProjectId: string | null;
  onSelectProject: (id: string | null) => void;
  onCreateProject: () => void;
  onDeleteProject: (id: string) => void;
  conversations: ConversationItem[];
  activeId: string | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  onRename: (id: string, title: string) => void;
  onTogglePin: (id: string, pinned: boolean) => void;
  onDelete: (id: string) => void;
  onBatchMove: (ids: string[], projectId: string | null) => Promise<void> | void;
  onBatchDelete: (ids: string[]) => Promise<void> | void;
  onOpenVault: () => void;
  onOpenSettings: () => void;
  theme: ThemeMode;
  onCycleTheme: () => void;
}

function groupConversations(items: ConversationItem[]) {
  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();
  const sevenDaysMs = now - 7 * 24 * 60 * 60 * 1000;

  const pinned: ConversationItem[] = [];
  const today: ConversationItem[] = [];
  const week: ConversationItem[] = [];
  const earlier: ConversationItem[] = [];

  for (const c of items) {
    if (c.pinned) pinned.push(c);
    else if (c.updatedAt >= todayMs) today.push(c);
    else if (c.updatedAt >= sevenDaysMs) week.push(c);
    else earlier.push(c);
  }

  return [
    { label: '置顶', items: pinned },
    { label: '今天', items: today },
    { label: '近 7 天', items: week },
    { label: '更早', items: earlier },
  ].filter((g) => g.items.length > 0);
}

export function Sidebar({
  open,
  onClose,
  searchInputRef,
  projects,
  activeProjectId,
  onSelectProject,
  onCreateProject,
  onDeleteProject,
  conversations,
  activeId,
  searchQuery,
  onSearchChange,
  onSelect,
  onNewChat,
  onRename,
  onTogglePin,
  onDelete,
  onBatchMove,
  onBatchDelete,
  onOpenVault,
  onOpenSettings,
  theme,
  onCycleTheme,
}: SidebarProps) {
  const [menuId, setMenuId] = useState<string | null>(null);
  const [moveMenuId, setMoveMenuId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  // Batch selection mode state
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchMoveOpen, setBatchMoveOpen] = useState(false);
  const [batchConfirmDelete, setBatchConfirmDelete] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);

  const groups = useMemo(() => groupConversations(conversations), [conversations]);

  // Keep selectedIds synced with currently visible conversations
  useEffect(() => {
    if (!batchMode) return;
    const valid = new Set(conversations.map((c) => c.id));
    setSelectedIds((prev) => {
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [conversations, batchMode]);

  useEffect(() => {
    if (!menuId && !batchMoveOpen) return;
    const close = () => {
      setMenuId(null);
      setMoveMenuId(null);
      setBatchMoveOpen(false);
    };
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [menuId, batchMoveOpen]);

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds(new Set());
    setBatchMoveOpen(false);
    setBatchConfirmDelete(false);
  };

  const toggleSelect = (id: string) => {
    setBatchConfirmDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelected =
    conversations.length > 0 && selectedIds.size === conversations.length;

  const toggleSelectAll = () => {
    setBatchConfirmDelete(false);
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(conversations.map((c) => c.id)));
    }
  };

  const handleConfirmBatchMove = async (targetProjectId: string | null) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBatchBusy(true);
    setBatchMoveOpen(false);
    try {
      await onBatchMove(ids, targetProjectId);
      exitBatchMode();
    } finally {
      setBatchBusy(false);
    }
  };

  const handleConfirmBatchDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBatchBusy(true);
    try {
      await onBatchDelete(ids);
      exitBatchMode();
    } finally {
      setBatchBusy(false);
    }
  };

  const commitRename = (id: string) => {
    const trimmed = editingTitle.trim();
    if (trimmed) onRename(id, trimmed);
    setEditingId(null);
  };

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-30 bg-black/40 backdrop-blur-[1px] md:hidden"
          onClick={onClose}
        />
      )}

      <aside
        className={`fixed md:static inset-y-0 left-0 z-40 flex flex-col bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)] transition-all duration-200 ease-out overflow-hidden shrink-0 ${
          open ? 'w-[260px] translate-x-0' : 'w-[260px] -translate-x-full md:w-0 md:border-r-0'
        }`}
      >
        <div className="flex items-center justify-between px-3 pt-3 pb-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            title="收起侧边栏"
            className="p-2 rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <PanelLeftClose className="w-[18px] h-[18px]" />
          </button>

          <button
            type="button"
            onClick={() => {
              exitBatchMode();
              onNewChat();
              if (window.innerWidth < 768) onClose();
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          >
            <MessageSquarePlus className="w-[17px] h-[17px]" />
            <span>新对话</span>
          </button>
        </div>

        {/* Minimal FTS5 Search */}
        <div className="px-3 pb-2 shrink-0">
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索对话... (Ctrl+K)"
              className="w-full rounded-xl bg-[var(--bg-surface)] pl-8 pr-7 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:ring-1 focus:ring-[var(--border-strong)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="absolute right-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Batch Mode Header Bar */}
        {batchMode && (
          <div className="mx-3 mb-2 px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-between text-[11px] shrink-0">
            <button
              type="button"
              onClick={toggleSelectAll}
              className="inline-flex items-center gap-1 text-[var(--text-primary)] font-medium hover:underline cursor-pointer"
            >
              {allSelected ? (
                <CheckSquare className="w-3.5 h-3.5 text-sky-500" />
              ) : (
                <Square className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              )}
              <span>{allSelected ? '取消全选' : '全选'}</span>
            </button>
            <span className="text-[var(--text-muted)] tabular-nums">
              已选 {selectedIds.size}/{conversations.length}
            </span>
            <button
              type="button"
              onClick={exitBatchMode}
              className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              完成
            </button>
          </div>
        )}

        {/* Scrollable macOS-style Nav + Projects + Conversations */}
        <div className="flex-1 overflow-y-auto px-2 py-1 space-y-5">
          {/* Primary Library Navigation */}
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => {
                onOpenVault();
                if (window.innerWidth < 768) onClose();
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]/70 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />
              <span className="truncate">工作区</span>
            </button>
          </div>

          {/* Compact Projects (K01) */}
          <div>
            <div className="px-2.5 pb-1.5 flex items-center justify-between text-[10.5px] font-medium tracking-wider uppercase text-[var(--text-muted)] select-none">
              <span>学科空间</span>
              <button
                type="button"
                onClick={onCreateProject}
                title="新建学科空间"
                className="p-0.5 rounded hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => onSelectProject(null)}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[13px] transition-colors cursor-pointer ${
                  activeProjectId === null
                    ? 'bg-[var(--bg-hover)] text-[var(--text-primary)] font-medium'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]/70'
                }`}
              >
                <FolderKanban className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">全部对话</span>
              </button>
              {projects.map((proj) => {
                const active = activeProjectId === proj.id;
                return (
                  <div
                    key={proj.id}
                    className={`group flex items-center rounded-xl transition-colors ${
                      active
                        ? 'bg-[var(--bg-hover)] text-[var(--text-primary)] font-medium'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]/70 hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectProject(proj.id)}
                      className="flex-1 min-w-0 flex items-center gap-2 px-2.5 py-1.5 text-[13px] text-left cursor-pointer"
                    >
                      <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />
                      <span className="truncate">{proj.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteProject(proj.id)}
                      title="删除学科空间（保留笔记与对话）"
                      className="p-1 mr-1 rounded-lg opacity-0 group-hover:opacity-100 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Conversation Groups */}
          {groups.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
              {searchQuery ? '没有找到匹配的对话' : '还没有历史对话'}
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.label}>
                <div className="px-2.5 pb-1.5 text-[10.5px] font-medium tracking-wider uppercase text-[var(--text-muted)] select-none">
                  {group.label}
                </div>
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const isActive = item.id === activeId;
                    const isEditing = editingId === item.id;
                    const isSelected = selectedIds.has(item.id);
                    return (
                      <div
                        key={item.id}
                        className={`group relative flex items-center rounded-xl transition-colors ${
                          batchMode && isSelected
                            ? 'bg-sky-500/14 text-[var(--text-primary)] ring-1 ring-sky-500/35'
                            : isActive
                              ? 'bg-[var(--bg-hover)] text-[var(--text-primary)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]/70 hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {batchMode ? (
                          <button
                            type="button"
                            onClick={() => toggleSelect(item.id)}
                            className="flex-1 min-w-0 text-left px-2.5 py-2 text-[13px] truncate cursor-pointer flex items-center gap-2"
                          >
                            {isSelected ? (
                              <CheckSquare className="w-4 h-4 text-sky-500 shrink-0" />
                            ) : (
                              <Square className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                            )}
                            <span className="truncate">{item.title}</span>
                          </button>
                        ) : isEditing ? (
                          <div className="flex items-center gap-1 w-full px-2 py-1">
                            <input
                              type="text"
                              value={editingTitle}
                              onChange={(e) => setEditingTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitRename(item.id);
                                if (e.key === 'Escape') setEditingId(null);
                              }}
                              autoFocus
                              className="flex-1 min-w-0 bg-[var(--bg-main)] rounded-lg px-2 py-1 text-xs outline-none border border-[var(--border-strong)]"
                            />
                            <button
                              type="button"
                              onClick={() => commitRename(item.id)}
                              className="p-1 text-emerald-600 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                onSelect(item.id);
                                if (window.innerWidth < 768) onClose();
                              }}
                              className="flex-1 min-w-0 text-left px-2.5 py-2 text-[13.5px] truncate cursor-pointer flex items-center gap-1.5"
                            >
                              {item.unread && (
                                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                              )}
                              {item.pinned && (
                                <Pin className="w-3 h-3 shrink-0 text-[var(--text-muted)]" />
                              )}
                              <span className="truncate">{item.title}</span>
                            </button>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMoveMenuId(null);
                                setMenuId((cur) => (cur === item.id ? null : item.id));
                              }}
                              className={`p-1.5 mr-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-opacity cursor-pointer ${
                                menuId === item.id || isActive
                                  ? 'opacity-100'
                                  : 'opacity-0 group-hover:opacity-100'
                              }`}
                            >
                              <MoreHorizontal className="w-4 h-4" />
                            </button>

                            {menuId === item.id && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="absolute right-2 top-9 z-50 w-40 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] shadow-lg py-1.5 text-xs"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    onTogglePin(item.id, !item.pinned);
                                    setMenuId(null);
                                  }}
                                  className="w-full px-3 py-2 flex items-center gap-2 hover:bg-[var(--bg-surface)] cursor-pointer text-left"
                                >
                                  <Pin className="w-3.5 h-3.5" />
                                  <span>{item.pinned ? '取消置顶' : '置顶对话'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingId(item.id);
                                    setEditingTitle(item.title);
                                    setMenuId(null);
                                  }}
                                  className="w-full px-3 py-2 flex items-center gap-2 hover:bg-[var(--bg-surface)] cursor-pointer text-left"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>重命名</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setMoveMenuId((cur) => (cur === item.id ? null : item.id))
                                  }
                                  className="w-full px-3 py-2 flex items-center gap-2 hover:bg-[var(--bg-surface)] cursor-pointer text-left"
                                >
                                  <FolderInput className="w-3.5 h-3.5" />
                                  <span>移动到空间...</span>
                                </button>
                                {moveMenuId === item.id && (
                                  <div className="mx-1.5 my-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 p-1 space-y-0.5 max-h-36 overflow-y-auto">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setMenuId(null);
                                        setMoveMenuId(null);
                                        void onBatchMove([item.id], null);
                                      }}
                                      className="w-full px-2 py-1 rounded-lg hover:bg-[var(--bg-main)] text-left truncate cursor-pointer flex items-center justify-between"
                                    >
                                      <span>未分组（全部）</span>
                                      {item.projectId === null && (
                                        <Check className="w-3 h-3 text-emerald-500 shrink-0" />
                                      )}
                                    </button>
                                    {projects.map((p) => (
                                      <button
                                        key={p.id}
                                        type="button"
                                        onClick={() => {
                                          setMenuId(null);
                                          setMoveMenuId(null);
                                          void onBatchMove([item.id], p.id);
                                        }}
                                        className="w-full px-2 py-1 rounded-lg hover:bg-[var(--bg-main)] text-left truncate cursor-pointer flex items-center justify-between"
                                      >
                                        <span className="truncate">{p.name}</span>
                                        {item.projectId === p.id && (
                                          <Check className="w-3 h-3 text-emerald-500 shrink-0" />
                                        )}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuId(null);
                                    setBatchMode(true);
                                    setSelectedIds(new Set([item.id]));
                                  }}
                                  className="w-full px-3 py-2 flex items-center gap-2 hover:bg-[var(--bg-surface)] cursor-pointer text-left"
                                >
                                  <CheckSquare className="w-3.5 h-3.5" />
                                  <span>多选管理</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuId(null);
                                    onDelete(item.id);
                                  }}
                                  className="w-full px-3 py-2 flex items-center gap-2 text-red-500 hover:bg-red-500/10 cursor-pointer text-left"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>删除</span>
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Batch Action Footer OR Minimal Default Footer */}
        {batchMode ? (
          <div className="p-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-main)] shrink-0 relative space-y-2">
            {batchMoveOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-full left-2 right-2 mb-2 z-50 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-main)] shadow-2xl p-1.5 text-xs space-y-0.5 max-h-56 overflow-y-auto"
              >
                <div className="px-2.5 py-1 text-[10px] font-medium text-[var(--text-muted)]">
                  将选中的 {selectedIds.size} 个对话移动到：
                </div>
                <button
                  type="button"
                  onClick={() => void handleConfirmBatchMove(null)}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-surface)] text-left cursor-pointer"
                >
                  <FolderKanban className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
                  <span>未分组（全部对话）</span>
                </button>
                {projects.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => void handleConfirmBatchMove(p.id)}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-surface)] text-left cursor-pointer"
                  >
                    <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="truncate">{p.name}</span>
                  </button>
                ))}
                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  type="button"
                  onClick={() => {
                    setBatchMoveOpen(false);
                    onCreateProject();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl hover:bg-[var(--bg-surface)] text-sky-600 dark:text-sky-400 text-left cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>新建学科空间...</span>
                </button>
              </div>
            )}

            {batchConfirmDelete ? (
              <div className="flex items-center justify-between gap-1.5 text-xs">
                <span className="text-rose-500 font-medium truncate">
                  删 {selectedIds.size} 个对话？
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={batchBusy}
                    onClick={() => setBatchConfirmDelete(false)}
                    className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={batchBusy}
                    onClick={() => void handleConfirmBatchDelete()}
                    className="px-3 py-1.5 rounded-xl bg-rose-500 text-white font-medium hover:opacity-90 cursor-pointer disabled:opacity-40"
                  >
                    确认删除
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-xs">
                <button
                  type="button"
                  disabled={selectedIds.size === 0 || batchBusy}
                  onClick={(e) => {
                    e.stopPropagation();
                    setBatchConfirmDelete(false);
                    setBatchMoveOpen((v) => !v);
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] font-medium text-[var(--text-primary)] disabled:opacity-35 cursor-pointer"
                >
                  <FolderInput className="w-3.5 h-3.5" />
                  <span>移动 ({selectedIds.size})</span>
                </button>
                <button
                  type="button"
                  disabled={selectedIds.size === 0 || batchBusy}
                  onClick={() => {
                    setBatchMoveOpen(false);
                    setBatchConfirmDelete(true);
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-rose-500/12 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 font-medium disabled:opacity-35 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>删除 ({selectedIds.size})</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="p-2.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-1 shrink-0">
            <button
              type="button"
              onClick={onOpenSettings}
              className="flex-1 flex items-center justify-start gap-2 px-2.5 py-2 rounded-xl text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <Settings className="w-4 h-4" />
              <span>设置</span>
            </button>

            <button
              type="button"
              onClick={onCycleTheme}
              title={`当前主题：${theme === 'system' ? '跟随系统' : theme === 'dark' ? '深色' : '浅色'}`}
              className="p-2 rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              {theme === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
          </div>
        )}
      </aside>
    </>
  );
}
