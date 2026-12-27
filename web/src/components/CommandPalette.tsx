import {
  Clock,
  Cpu,
  EyeOff,
  FolderOpen,
  MessageSquare,
  MessageSquarePlus,
  Search,
  Settings,
  SunMoon,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import type { ConversationItem, MessageSearchHit, ProviderConfig } from '../types';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  conversations: ConversationItem[];
  providers: ProviderConfig[];
  selectedProviderId: string | null;
  selectedModelId: string | null;
  onSelectConversation: (convId: string, targetMessageId?: string) => void;
  onSelectModel: (providerId: string, modelId: string) => void;
  onNewChat: (temporary?: boolean) => void;
  onOpenVault: () => void;
  onOpenSettings: () => void;
  onCycleTheme: () => void;
}

interface PaletteEntry {
  id: string;
  section: string;
  title: string;
  subtitle?: string;
  badge?: string;
  icon: 'conv' | 'msg' | 'model' | 'new' | 'temp' | 'vault' | 'settings' | 'theme';
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  conversations,
  providers,
  selectedProviderId,
  selectedModelId,
  onSelectConversation,
  onSelectModel,
  onNewChat,
  onOpenVault,
  onOpenSettings,
  onCycleTheme,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [msgHits, setMsgHits] = useState<MessageSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setMsgHits([]);
    setActiveIdx(0);
    window.setTimeout(() => inputRef.current?.focus(), 30);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setMsgHits([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.searchMessages(trimmed, 12);
        if (!cancelled) setMsgHits(res.results || []);
      } catch {
        if (!cancelled) setMsgHits([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteEntry[] = [];

    // 1. Quick actions
    const actions: PaletteEntry[] = [
      {
        id: 'act-new',
        section: '快捷操作',
        title: '新建对话',
        subtitle: 'Ctrl+Shift+O',
        icon: 'new',
        run: () => onNewChat(false),
      },
      {
        id: 'act-temp',
        section: '快捷操作',
        title: '新建临时无痕对话',
        subtitle: '不保存历史与长期记忆',
        icon: 'temp',
        run: () => onNewChat(true),
      },
      {
        id: 'act-vault',
        section: '快捷操作',
        title: '打开 StudyVault 工作区',
        subtitle: '管理笔记、课件与导出文档',
        icon: 'vault',
        run: onOpenVault,
      },
      {
        id: 'act-settings',
        section: '快捷操作',
        title: '打开系统设置',
        subtitle: '模型供应、搜索源、辅助模型与用量',
        icon: 'settings',
        run: onOpenSettings,
      },
      {
        id: 'act-theme',
        section: '快捷操作',
        title: '切换浅色 / 深色外观',
        icon: 'theme',
        run: onCycleTheme,
      },
    ];

    const matchedActions = q
      ? actions.filter(
          (a) =>
            a.title.toLowerCase().includes(q) || (a.subtitle || '').toLowerCase().includes(q)
        )
      : actions;

    // 2. Full-text message hits (when searching)
    if (q && msgHits.length > 0) {
      for (const hit of msgHits.slice(0, 8)) {
        list.push({
          id: `msg-${hit.messageId}`,
          section: '历史消息全文匹配',
          title: hit.conversationTitle,
          subtitle: hit.snippet,
          badge: hit.role === 'user' ? '提问' : '回答',
          icon: 'msg',
          run: () => onSelectConversation(hit.conversationId, hit.messageId),
        });
      }
    }

    // 3. Conversations
    const matchedConvs = (
      q
        ? conversations.filter((c) => c.title.toLowerCase().includes(q))
        : conversations.slice(0, 6)
    ).slice(0, 8);
    for (const c of matchedConvs) {
      list.push({
        id: `conv-${c.id}`,
        section: q ? '匹配对话' : '最近对话',
        title: c.title,
        subtitle: new Date(c.updatedAt).toLocaleString('zh-CN', {
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }),
        icon: 'conv',
        run: () => onSelectConversation(c.id),
      });
    }

    // 4. Models (when searching or quick switch)
    const enabledProvs = providers.filter((p) => p.enabled && p.models.length > 0);
    const matchedModels: PaletteEntry[] = [];
    for (const p of enabledProvs) {
      for (const m of p.models) {
        if (
          q &&
          !m.id.toLowerCase().includes(q) &&
          !(m.name || '').toLowerCase().includes(q) &&
          !p.name.toLowerCase().includes(q)
        ) {
          continue;
        }
        const isCurrent = p.id === selectedProviderId && m.id === selectedModelId;
        matchedModels.push({
          id: `model-${p.id}-${m.id}`,
          section: '快速切换模型',
          title: m.name || m.id,
          subtitle: p.name,
          badge: isCurrent ? '当前' : undefined,
          icon: 'model',
          run: () => onSelectModel(p.id, m.id),
        });
        if (matchedModels.length >= (q ? 8 : 4)) break;
      }
      if (matchedModels.length >= (q ? 8 : 4)) break;
    }
    list.push(...matchedModels);
    list.push(...matchedActions);
    return list;
  }, [
    query,
    msgHits,
    conversations,
    providers,
    selectedProviderId,
    selectedModelId,
    onSelectConversation,
    onSelectModel,
    onNewChat,
    onOpenVault,
    onOpenSettings,
    onCycleTheme,
  ]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, msgHits.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((i) => (entries.length > 0 ? (i + 1) % entries.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((i) => (entries.length > 0 ? (i - 1 + entries.length) % entries.length : 0));
      } else if (e.key === 'Enter' && entries[activeIdx]) {
        e.preventDefault();
        const item = entries[activeIdx];
        onClose();
        item.run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, entries, activeIdx, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const renderIcon = (kind: PaletteEntry['icon']) => {
    switch (kind) {
      case 'msg':
        return <MessageSquare className="w-4 h-4 text-[var(--text-muted)] shrink-0" />;
      case 'conv':
        return <Clock className="w-4 h-4 text-[var(--text-muted)] shrink-0" />;
      case 'model':
        return <Cpu className="w-4 h-4 text-[var(--text-muted)] shrink-0" />;
      case 'new':
        return <MessageSquarePlus className="w-4 h-4 text-[var(--text-muted)] shrink-0" />;
      case 'temp':
        return <EyeOff className="w-4 h-4 text-[var(--text-muted)] shrink-0" />;
      case 'vault':
        return <FolderOpen className="w-4 h-4 text-[var(--text-muted)] shrink-0" />;
      case 'settings':
        return <Settings className="w-4 h-4 text-[var(--text-muted)] shrink-0" />;
      case 'theme':
        return <SunMoon className="w-4 h-4 text-[var(--text-muted)] shrink-0" />;
    }
  };

  let lastSection = '';

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center pt-[10vh] sm:pt-[14vh] px-3 bg-black/48 backdrop-blur-xs pgpt-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="全局快捷命令面板"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-main)] shadow-2xl overflow-hidden flex flex-col max-h-[72vh] pgpt-pop"
      >
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center gap-2.5 shrink-0">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索历史对话与消息全文、切换模型或执行操作..."
            className="flex-1 min-w-0 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="p-1 rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-surface)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10px] font-mono text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {searching && entries.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              正在检索历史消息...
            </div>
          ) : entries.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              没有找到匹配结果
            </div>
          ) : (
            entries.map((item, idx) => {
              const showHeader = item.section !== lastSection;
              lastSection = item.section;
              const active = idx === activeIdx;
              return (
                <div key={item.id}>
                  {showHeader && (
                    <div className="px-2.5 pt-2 pb-1 text-[10.5px] font-medium text-[var(--text-muted)] select-none">
                      {item.section}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => {
                      onClose();
                      item.run();
                    }}
                    className={`w-full px-3 py-2 rounded-xl flex items-center gap-3 text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--bg-surface)] text-[var(--text-strong)]'
                        : 'text-[var(--text-primary)] hover:bg-[var(--bg-surface)]/70'
                    }`}
                  >
                    {renderIcon(item.icon)}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-medium truncate">{item.title}</span>
                        {item.badge && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-[var(--bg-hover)] text-[var(--text-secondary)] shrink-0">
                            {item.badge}
                          </span>
                        )}
                      </div>
                      {item.subtitle && (
                        <div className="text-[11.5px] text-[var(--text-muted)] truncate mt-0.5">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center justify-between text-[10.5px] text-[var(--text-muted)] shrink-0">
          <span>↑↓ 选择 · Enter 直达</span>
          <span>支持历史正文 FTS5 全文检索</span>
        </div>
      </div>
    </div>,
    document.body
  );
}
