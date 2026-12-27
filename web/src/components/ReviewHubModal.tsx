import {
  BookOpenCheck,
  CheckCircle2,
  Layers,
  Loader2,
  Plus,
  RotateCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import type { StudyCardItem } from '../types';
import { MarkdownContent } from './MarkdownContent';

interface ReviewHubModalProps {
  open: boolean;
  onClose: () => void;
  activeConvId: string | null;
  activeConvTitle?: string;
  onDueCountChange: (count: number) => void;
  onToast: (msg: string) => void;
}

function formatDueRelative(dueAt: number): string {
  const diff = dueAt - Date.now();
  if (diff <= 0) return '现在到期';
  const mins = Math.round(diff / 60000);
  if (mins < 60) return `${mins} 分钟后`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} 小时后`;
  const days = Math.round(hours / 24);
  return `${days} 天后`;
}

export function ReviewHubModal({
  open,
  onClose,
  activeConvId,
  activeConvTitle,
  onDueCountChange,
  onToast,
}: ReviewHubModalProps) {
  const [tab, setTab] = useState<'review' | 'library'>('review');
  const [cards, setCards] = useState<StudyCardItem[]>([]);
  const [decks, setDecks] = useState<string[]>([]);
  const [selectedDeck, setSelectedDeck] = useState<string>('');
  const [loading, setLoading] = useState(false);

  // Review session state
  const [flipped, setFlipped] = useState(false);
  const [submittingRating, setSubmittingRating] = useState(false);
  const [reviewedToday, setReviewedToday] = useState(0);

  // Manual add & AI distill state
  const [adding, setAdding] = useState(false);
  const [newFront, setNewFront] = useState('');
  const [newBack, setNewBack] = useState('');
  const [newDeck, setNewDeck] = useState('');
  const [distilling, setDistilling] = useState(false);
  const [drafts, setDrafts] = useState<
    Array<{ front: string; back: string; deck: string; tags: string[] }>
  >([]);

  const loadCards = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listStudyCards();
      setCards(res.cards);
      setDecks(res.decks);
      onDueCountChange(res.dueCount);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [onDueCountChange]);

  useEffect(() => {
    if (!open) return;
    setFlipped(false);
    void loadCards();
  }, [open, loadCards]);

  const filteredCards = useMemo(
    () => (selectedDeck ? cards.filter((c) => c.deck === selectedDeck) : cards),
    [cards, selectedDeck]
  );

  const dueCards = useMemo(() => {
    const now = Date.now();
    return filteredCards.filter((c) => c.dueAt <= now);
  }, [filteredCards]);

  const currentCard = dueCards[0] || null;

  const handleRate = useCallback(
    async (rating: 'again' | 'hard' | 'good' | 'easy') => {
      if (!currentCard || submittingRating) return;
      setSubmittingRating(true);
      try {
        const res = await api.reviewStudyCard(currentCard.id, rating);
        setFlipped(false);
        setReviewedToday((n) => n + 1);
        onToast(`已记录 · ${res.nextLabel}`);
        await loadCards();
      } catch (err) {
        onToast(err instanceof Error ? err.message : '提交评分失败');
      } finally {
        setSubmittingRating(false);
      }
    },
    [currentCard, submittingRating, loadCards, onToast]
  );

  // Keyboard shortcuts during review: Space = flip, 1/2/3/4 = rate, Esc = close
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (tab !== 'review' || !currentCard) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((v) => !v);
      } else if (flipped) {
        if (e.key === '1') void handleRate('again');
        else if (e.key === '2') void handleRate('hard');
        else if (e.key === '3') void handleRate('good');
        else if (e.key === '4') void handleRate('easy');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, tab, currentCard, flipped, handleRate, onClose]);

  const handleCreateManual = async (e: FormEvent) => {
    e.preventDefault();
    if (!newFront.trim() || !newBack.trim()) return;
    try {
      await api.createStudyCards({
        front: newFront.trim(),
        back: newBack.trim(),
        deck: newDeck.trim() || selectedDeck || '默认卡组',
      });
      setNewFront('');
      setNewBack('');
      setAdding(false);
      onToast('已加入复习本');
      await loadCards();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '添加失败');
    }
  };

  const handleDistillCurrentConv = async () => {
    if (!activeConvId || distilling) return;
    setDistilling(true);
    setDrafts([]);
    try {
      const res = await api.aiGenerateStudyCards({
        conversationId: activeConvId,
        deck: activeConvTitle?.slice(0, 22) || '对话提炼',
        autoSave: false,
      });
      if (res.ok && res.drafts && res.drafts.length > 0) {
        setDrafts(res.drafts);
        setTab('library');
        onToast(`已从当前对话提炼出 ${res.drafts.length} 张闪卡，可一键入库`);
      } else {
        onToast(res.error || '未能提炼出有效闪卡');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '提炼闪卡失败');
    } finally {
      setDistilling(false);
    }
  };

  const handleImportDrafts = async () => {
    if (drafts.length === 0) return;
    try {
      const res = await api.createStudyCards({
        cards: drafts,
        sourceConvId: activeConvId,
      });
      setDrafts([]);
      onToast(`已导入 ${res.addedCount} 张复习卡${res.skippedDupes ? `（跳过 ${res.skippedDupes} 张重复）` : ''}`);
      await loadCards();
      setTab('review');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '导入失败');
    }
  };

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center bg-black/48 backdrop-blur-xs p-2.5 sm:p-5 pgpt-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="间隔重复复习本"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] shadow-2xl overflow-hidden pgpt-pop"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookOpenCheck className="w-4.5 h-4.5 text-[var(--accent)] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-[var(--text-strong)] truncate">
                间隔重复复习本
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                待复习 {dueCards.length} 张 · 总计 {filteredCards.length} 张 · 今日已刷 {reviewedToday} 张
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {activeConvId && (
              <button
                type="button"
                disabled={distilling}
                onClick={() => void handleDistillCurrentConv()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-medium hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                {distilling ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {distilling ? '正在提炼...' : '从本场对话 AI 制卡'}
                </span>
                <span className="sm:hidden">{distilling ? '提炼中' : 'AI制卡'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub-toolbar: Tabs + Deck filter */}
        <div className="px-5 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between flex-wrap gap-2 shrink-0 bg-[var(--bg-sidebar)]/60">
          <div className="inline-flex rounded-xl bg-[var(--bg-surface)] p-0.5 gap-0.5 text-xs">
            <button
              type="button"
              onClick={() => setTab('review')}
              className={`px-3 py-1 rounded-lg font-medium cursor-pointer transition-colors ${
                tab === 'review'
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-strong)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              今日复习 ({dueCards.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('library')}
              className={`px-3 py-1 rounded-lg font-medium cursor-pointer transition-colors ${
                tab === 'library'
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-strong)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              全部卡片 ({filteredCards.length})
            </button>
          </div>

          <div className="flex items-center gap-2">
            {decks.length > 0 && (
              <select
                value={selectedDeck}
                onChange={(e) => {
                  setSelectedDeck(e.target.value);
                  setFlipped(false);
                }}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs outline-none"
              >
                <option value="">全部卡组 ({cards.length})</option>
                {decks.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => {
                setTab('library');
                setAdding((v) => !v);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> 手动建卡
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {loading && cards.length === 0 ? (
            <div className="py-16 flex items-center justify-center text-xs text-[var(--text-muted)] gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> 正在加载复习本...
            </div>
          ) : tab === 'review' ? (
            currentCard ? (
              <div className="max-w-xl mx-auto space-y-5">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span className="inline-flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" />
                    <span>{currentCard.deck}</span>
                  </span>
                  <span className="tabular-nums">
                    剩余 {dueCards.length} 张 · 已记忆 {currentCard.reps} 次
                  </span>
                </div>

                {/* Flipping Editorial Card */}
                <div
                  onClick={() => setFlipped((v) => !v)}
                  className="min-h-[260px] rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-sm p-6 sm:p-8 flex flex-col justify-between cursor-pointer select-text transition-all hover:border-[var(--border-strong)]"
                >
                  <div>
                    <div className="text-[10.5px] font-medium uppercase tracking-wider text-[var(--text-muted)] mb-3">
                      {flipped ? '答案与解析' : '回忆提示 · 点击或按空格翻面'}
                    </div>
                    <div className="prose-chat">
                      <MarkdownContent content={currentCard.front} compact />
                    </div>

                    {flipped && (
                      <div className="mt-5 pt-5 border-t border-[var(--border-subtle)] prose-chat pgpt-fade-in">
                        <MarkdownContent content={currentCard.back} compact />
                      </div>
                    )}
                  </div>

                  <div className="pt-5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <div className="flex flex-wrap gap-1">
                      {currentCard.tags.map((t) => (
                        <span
                          key={t}
                          className="px-2 py-0.5 rounded-full bg-[var(--bg-surface)] text-[10.5px]"
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                    <span className="inline-flex items-center gap-1 shrink-0">
                      <RotateCw className="w-3 h-3" /> {flipped ? '点击收起' : '翻转看答案 (Space)'}
                    </span>
                  </div>
                </div>

                {/* SM-2 Rating Controls */}
                {flipped ? (
                  <div className="grid grid-cols-4 gap-2 pgpt-fade-in">
                    {(
                      [
                        { id: 'again', key: '1', label: '重来', sub: '10分钟', cls: 'hover:border-rose-500/50 hover:bg-rose-500/10 text-rose-600 dark:text-rose-400' },
                        { id: 'hard', key: '2', label: '困难', sub: '1天', cls: 'hover:border-amber-500/50 hover:bg-amber-500/10 text-amber-600 dark:text-amber-400' },
                        { id: 'good', key: '3', label: '记住', sub: currentCard.reps === 0 ? '1天' : currentCard.reps === 1 ? '3天' : `${Math.max(4, Math.round(currentCard.intervalDays * currentCard.easeFactor))}天`, cls: 'hover:border-emerald-500/50 hover:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
                        { id: 'easy', key: '4', label: '秒杀', sub: currentCard.reps === 0 ? '4天' : `${Math.max(6, Math.round(currentCard.intervalDays * currentCard.easeFactor * 1.3))}天`, cls: 'hover:border-sky-500/50 hover:bg-sky-500/10 text-sky-600 dark:text-sky-400' },
                      ] as const
                    ).map((btn) => (
                      <button
                        key={btn.id}
                        type="button"
                        disabled={submittingRating}
                        onClick={() => void handleRate(btn.id)}
                        className={`py-2.5 px-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-center transition-colors cursor-pointer disabled:opacity-40 ${btn.cls}`}
                      >
                        <div className="text-xs font-semibold">
                          {btn.label} <span className="opacity-45 font-mono text-[10px]">[{btn.key}]</span>
                        </div>
                        <div className="text-[10.5px] opacity-75 mt-0.5 tabular-nums">{btn.sub}</div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setFlipped(true)}
                    className="w-full py-2.5 rounded-full bg-[var(--text-strong)] text-[var(--bg-main)] text-xs font-medium hover:opacity-90 cursor-pointer"
                  >
                    显示答案（空格键）
                  </button>
                )}
              </div>
            ) : (
              <div className="py-14 text-center space-y-3 max-w-md mx-auto">
                <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto opacity-85" />
                <div className="text-base font-semibold text-[var(--text-strong)]">
                  {cards.length === 0 ? '复习本还是空的' : '今日到期卡片已全部刷完！'}
                </div>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  {cards.length === 0
                    ? '你可以划选任意 AI 回答点「制闪卡」、在测验错题/闪卡组件里点「入复习本」，或点右上角让 AI 从当前对话一键提炼闪卡。'
                    : '间隔重复算法会在最佳遗忘临界点再次唤醒这些卡片，侧边栏会自动亮起待复习提醒。'}
                </p>
              </div>
            )
          ) : (
            <div className="space-y-4">
              {/* AI Distilled Drafts Preview */}
              {drafts.length > 0 && (
                <div className="rounded-2xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text-strong)]">
                      AI 刚提炼出 {drafts.length} 张闪卡草稿（确认后一键入库）
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDrafts([])}
                        className="px-2.5 py-1 rounded-full text-xs text-[var(--text-muted)] hover:bg-[var(--bg-surface)] cursor-pointer"
                      >
                        丢弃
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleImportDrafts()}
                        className="px-3.5 py-1 rounded-full bg-[var(--text-strong)] text-[var(--bg-main)] text-xs font-medium cursor-pointer"
                      >
                        全部加入复习本
                      </button>
                    </div>
                  </div>
                  <div className="space-y-2 max-h-60 overflow-y-auto">
                    {drafts.map((d, i) => (
                      <div
                        key={i}
                        className="rounded-xl bg-[var(--bg-main)] border border-[var(--border-subtle)] p-3 text-xs space-y-1 flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="font-semibold text-[var(--text-strong)]">Q: {d.front}</div>
                          <div className="text-[var(--text-secondary)]">A: {d.back}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setDrafts((prev) => prev.filter((_, idx) => idx !== i))}
                          className="p-1 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Manual Add Form */}
              {adding && (
                <form
                  onSubmit={handleCreateManual}
                  className="rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/50 p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">新建复习闪卡（支持 LaTeX 公式）</span>
                    <input
                      type="text"
                      value={newDeck}
                      onChange={(e) => setNewDeck(e.target.value)}
                      placeholder="卡组名（默认：默认卡组）"
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2.5 py-1 text-xs outline-none w-44"
                    />
                  </div>
                  <textarea
                    required
                    rows={2}
                    value={newFront}
                    onChange={(e) => setNewFront(e.target.value)}
                    placeholder="正面：问题 / 概念 / 单词 / 公式提示..."
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-2.5 text-xs outline-none"
                  />
                  <textarea
                    required
                    rows={2}
                    value={newBack}
                    onChange={(e) => setNewBack(e.target.value)}
                    placeholder="背面：精炼答案、推导关键步或记忆口诀..."
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-2.5 text-xs outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setAdding(false)}
                      className="px-3 py-1.5 rounded-full text-xs text-[var(--text-muted)] cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-1.5 rounded-full bg-[var(--text-strong)] text-[var(--bg-main)] text-xs font-medium cursor-pointer"
                    >
                      保存卡片
                    </button>
                  </div>
                </form>
              )}

              {/* Cards List */}
              {filteredCards.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  暂无卡片
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredCards.map((c) => {
                    const isDue = c.dueAt <= Date.now();
                    return (
                      <div
                        key={c.id}
                        className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-center gap-2 text-[10.5px] text-[var(--text-muted)]">
                            <span className="px-2 py-0.5 rounded-full bg-[var(--bg-surface)]">
                              {c.deck}
                            </span>
                            <span
                              className={
                                isDue
                                  ? 'text-[var(--accent)] font-medium'
                                  : 'text-[var(--text-muted)]'
                              }
                            >
                              {formatDueRelative(c.dueAt)}
                            </span>
                            <span>· 已记 {c.reps} 次</span>
                          </div>
                          <div className="text-xs font-medium text-[var(--text-strong)]">
                            <MarkdownContent content={c.front} compact />
                          </div>
                          <div className="text-xs text-[var(--text-secondary)] pt-1 border-t border-[var(--border-subtle)]/60">
                            <MarkdownContent content={c.back} compact />
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteStudyCard(c.id);
                            await loadCards();
                          }}
                          title="删除卡片"
                          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
