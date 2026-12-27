import {
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  Layers,
  Loader2,
  RotateCw,
  Volume2,
} from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api';
import type { FlashcardWidget } from '../../types';
import { MarkdownContent } from '../MarkdownContent';

interface FlashcardDeckProps {
  widget: FlashcardWidget;
  onUpdate: (next: FlashcardWidget) => void;
}

function detectSpeechLang(text: string): string {
  if (/[\u3040-\u30ff]/.test(text)) return 'ja-JP';
  if (/[\uac00-\ud7af]/.test(text)) return 'ko-KR';
  if (/[\u0400-\u04ff]/.test(text)) return 'ru-RU';
  if (/[äöüßÄÖÜ]/.test(text)) return 'de-DE';
  if (/[éèêëàâçùûôîïœæ]/i.test(text)) return 'fr-FR';
  if (/[ñáíóúü¿¡]/i.test(text)) return 'es-ES';
  if (/[\u4e00-\u9fa5]/.test(text)) return 'zh-CN';
  return 'en-US';
}

export function FlashcardDeck({ widget, onUpdate }: FlashcardDeckProps) {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [ratings, setRatings] = useState<Record<string, 'easy' | 'mid' | 'hard'>>(
    () => widget.ratings || {}
  );
  const [exporting, setExporting] = useState(false);
  const [savingHub, setSavingHub] = useState(false);
  const [exportMsg, setExportMsg] = useState('');

  const cards = widget.cards || [];
  if (cards.length === 0) return null;

  const current = cards[index] || cards[0];
  const mastered = Object.values(ratings).filter((r) => r === 'easy').length;

  const go = (nextIdx: number) => {
    setIndex(Math.max(0, Math.min(cards.length - 1, nextIdx)));
    setFlipped(false);
  };

  const rate = (level: 'easy' | 'mid' | 'hard') => {
    const nextRatings = { ...ratings, [String(index)]: level };
    setRatings(nextRatings);
    onUpdate({ ...widget, ratings: nextRatings });
    if (index < cards.length - 1) {
      setTimeout(() => go(index + 1), 180);
    }
  };

  const speakCurrent = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (typeof window === 'undefined' || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const raw = (flipped ? current.back : current.front)
      .replace(/\$[^$]+\$/g, ' ')
      .replace(/[#*`>_]/g, ' ')
      .trim();
    if (!raw) return;
    const u = new SpeechSynthesisUtterance(raw);
    u.lang = detectSpeechLang(raw);
    window.speechSynthesis.speak(u);
  };

  const handleSaveToReviewHub = async () => {
    setSavingHub(true);
    setExportMsg('');
    try {
      const res = await api.createStudyCards({
        deck: widget.title.slice(0, 32) || '闪卡复习',
        cards: cards.map((c) => ({
          front: c.front,
          back: c.back,
          tags: c.tag ? [c.tag] : [],
        })),
      });
      window.dispatchEvent(new CustomEvent('pgpt-cards-changed'));
      setExportMsg(
        `已加入内置间隔重复复习本：新增 ${res.addedCount} 张${
          res.skippedDupes ? `（跳过 ${res.skippedDupes} 张重复）` : ''
        }`
      );
    } catch (err) {
      setExportMsg(err instanceof Error ? err.message : '加入复习本失败');
    } finally {
      setSavingHub(false);
    }
  };

  const handleExportAnki = async () => {
    setExporting(true);
    setExportMsg('');
    try {
      const res = await api.vaultExportAnki(widget.title, cards);
      onUpdate({
        ...widget,
        exportedAnkiPath: res.ankiTsvPath,
        exportedMdPath: res.mdPath,
      });
      setExportMsg(`已保存至 ${res.ankiTsvPath}（可直接导入 Anki / AnkiDroid）`);
    } catch (err) {
      setExportMsg(err instanceof Error ? err.message : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="pgpt-card my-3">
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <span className="text-[14px] font-semibold text-[var(--text-strong)] tracking-tight truncate">
            {widget.title}
          </span>
          <span className="text-[11px] text-[var(--text-muted)] shrink-0 tabular-nums">
            {index + 1}/{cards.length} · 熟记 {mastered}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={savingHub}
            onClick={() => void handleSaveToReviewHub()}
            title="导入内置间隔重复复习本（按遗忘曲线自动提醒复习）"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-medium hover:opacity-90 cursor-pointer disabled:opacity-40"
          >
            {savingHub ? <Loader2 className="w-3 h-3 animate-spin" /> : <BookOpenCheck className="w-3 h-3" />}
            <span>入复习本</span>
          </button>
          {widget.exportedAnkiPath && (
            <a
              href={`/api/vault/download?path=${encodeURIComponent(widget.exportedAnkiPath)}`}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium"
            >
              <Download className="w-3 h-3" /> 下载 Anki
            </a>
          )}
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportAnki()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-main)] text-[11px] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-40"
          >
            {exporting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
            <span>存库 & 导 Anki</span>
          </button>
        </div>
      </div>

      <div className="p-4">
        <div
          onClick={() => setFlipped((f) => !f)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') {
              e.preventDefault();
              setFlipped((f) => !f);
            }
          }}
          className="min-h-[152px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5 flex flex-col justify-between cursor-pointer hover:border-[var(--border-strong)] transition-colors select-none"
        >
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] mb-2">
            <span className="font-medium">{flipped ? '背面 · 答案' : '正面 · 问题'}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={speakCurrent}
                title="朗读当前卡面（自动识别多语种）"
                className="p-1 rounded-md hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-strong)] cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" />
              </button>
              <span className="inline-flex items-center gap-1">
                <RotateCw className="w-3 h-3" /> 点击翻转
              </span>
            </div>
          </div>

          <div className="my-auto py-2 text-center">
            <MarkdownContent content={flipped ? current.back : current.front} compact />
          </div>

          {current.tag && (
            <div className="text-right text-[10.5px] text-[var(--text-muted)] mt-2">
              #{current.tag}
            </div>
          )}
        </div>

        <div className="mt-3 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={index === 0}
              onClick={() => go(index - 1)}
              className="p-1.5 rounded-xl border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] disabled:opacity-30 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={index === cards.length - 1}
              onClick={() => go(index + 1)}
              className="p-1.5 rounded-xl border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] disabled:opacity-30 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            {(
              [
                { id: 'hard', label: '忘了', cls: 'text-rose-600 dark:text-rose-400 border-rose-500/30 bg-rose-500/10' },
                { id: 'mid', label: '模糊', cls: 'text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10' },
                { id: 'easy', label: '熟记', cls: 'text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => rate(btn.id)}
                className={`px-3 py-1 rounded-full border transition-all cursor-pointer ${
                  ratings[String(index)] === btn.id
                    ? `${btn.cls} font-semibold`
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {exportMsg && (
          <p className="mt-2.5 text-[11px] text-[var(--text-secondary)]">{exportMsg}</p>
        )}
      </div>
    </div>
  );
}
