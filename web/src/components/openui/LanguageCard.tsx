import { defineComponent } from '@openuidev/react-lang';
import { BookOpen, Check, Download, Eye, EyeOff, Languages, Loader2, Volume2 } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod/v4';
import { api } from '../../api';

const LANG_META: Record<string, { bcp47: string; label: string; badge: string }> = {
  en: { bcp47: 'en-US', label: '英语 English', badge: 'EN' },
  fr: { bcp47: 'fr-FR', label: '法语 Français', badge: 'FR' },
  de: { bcp47: 'de-DE', label: '德语 Deutsch', badge: 'DE' },
  ru: { bcp47: 'ru-RU', label: '俄语 Русский', badge: 'RU' },
  es: { bcp47: 'es-ES', label: '西班牙语 Español', badge: 'ES' },
  ja: { bcp47: 'ja-JP', label: '日语 日本語', badge: 'JA' },
  ko: { bcp47: 'ko-KR', label: '韩语 한국어', badge: 'KO' },
  zh: { bcp47: 'zh-CN', label: '中文', badge: 'ZH' },
};

export function resolveSpeechLang(code?: string): { bcp47: string; label: string; badge: string } {
  const key = String(code || 'en').trim().toLowerCase().slice(0, 2);
  return LANG_META[key] || { bcp47: code || 'en-US', label: code || '外语', badge: key.toUpperCase() };
}

export function speakText(text: string, langCode?: string, rate = 1.0): void {
  if (typeof window === 'undefined' || !window.speechSynthesis || !text.trim()) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text.trim());
  utter.lang = resolveSpeechLang(langCode).bcp47;
  utter.rate = Math.max(0.5, Math.min(1.5, rate));
  window.speechSynthesis.speak(utter);
}

const LanguageCardSchema = z.object({
  word: z.string(),
  lang: z.string(),
  phonetic: z.string().optional(),
  meaning: z.string().optional(),
  partOfSpeech: z.string().optional(),
  notes: z.string().optional(),
  examples: z
    .array(
      z.object({
        text: z.string(),
        translation: z.string().optional(),
        reading: z.string().optional(),
      })
    )
    .optional(),
});

function LanguageCardInner(props: z.infer<typeof LanguageCardSchema>) {
  const [hideMeaning, setHideMeaning] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [savedPath, setSavedPath] = useState('');

  const meta = resolveSpeechLang(props.lang);
  const examples = Array.isArray(props.examples) ? props.examples : [];

  const handleSaveAnki = async () => {
    setSaving(true);
    try {
      const cards = [
        {
          front: `${props.word}${props.phonetic ? ` (${props.phonetic})` : ''}`,
          back: `${props.meaning || ''}${props.notes ? `\n\n${props.notes}` : ''}`,
          tag: meta.badge,
        },
        ...examples.map((ex) => ({
          front: `${ex.text}${ex.reading ? `\n(${ex.reading})` : ''}`,
          back: ex.translation || '',
          tag: `${meta.badge}-例句`,
        })),
      ];
      const res = await api.vaultExportAnki(`${meta.badge}_${props.word}`, cards);
      setSavedPath(res.ankiTsvPath);
    } catch {
      // ignore non-fatal
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="pgpt-card my-2">
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="px-2 py-0.5 rounded-md bg-[var(--bg-surface)] text-[var(--text-secondary)] text-[11px] font-mono font-semibold tracking-wide shrink-0">
            {meta.badge}
          </span>
          <span className="text-base sm:text-lg font-semibold text-[var(--text-strong)] tracking-tight truncate">
            {props.word}
          </span>
          {props.partOfSpeech && (
            <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)] text-[var(--text-muted)] shrink-0">
              {props.partOfSpeech}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => speakText(props.word, props.lang, 1.0)}
            title="正常语速朗读 (1.0x)"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--text-strong)] text-[var(--bg-main)] hover:opacity-90 text-[11px] font-medium cursor-pointer transition-opacity"
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>朗读</span>
          </button>
          <button
            type="button"
            onClick={() => speakText(props.word, props.lang, 0.7)}
            title="慢速跟读 (0.7x)"
            className="px-2 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] cursor-pointer"
          >
            0.7x
          </button>
          <button
            type="button"
            onClick={() => {
              setHideMeaning((v) => !v);
              setRevealed({});
            }}
            title={hideMeaning ? '显示全部释义' : '开启自测遮罩（隐藏中文释义）'}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] cursor-pointer ${
              hideMeaning
                ? 'border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                : 'border-[var(--border-subtle)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            {hideMeaning ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
            <span>{hideMeaning ? '自测中' : '遮罩自测'}</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveAnki()}
            title="保存为 Anki 闪卡到 StudyVault"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] cursor-pointer disabled:opacity-40"
          >
            {saving ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : savedPath ? (
              <Check className="w-3 h-3 text-emerald-500" />
            ) : (
              <Download className="w-3 h-3" />
            )}
            <span className="hidden sm:inline">{savedPath ? '已存 Anki' : '存 Anki'}</span>
          </button>
        </div>
      </div>

      <div className="p-4 space-y-3">
        {(props.phonetic || props.meaning) && (
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            {props.phonetic && (
              <span className="font-mono text-xs text-[var(--text-muted)]">{props.phonetic}</span>
            )}
            {props.meaning && (
              <button
                type="button"
                onClick={() => setRevealed((r) => ({ ...r, main: !r.main }))}
                className={`text-sm text-left font-medium transition-all ${
                  hideMeaning && !revealed.main
                    ? 'blur-xs select-none opacity-45 cursor-pointer bg-[var(--bg-surface)] px-2 py-0.5 rounded'
                    : 'text-[var(--text-strong)]'
                }`}
              >
                {props.meaning}
              </button>
            )}
          </div>
        )}

        {props.notes && (
          <div className="rounded-xl bg-[var(--bg-surface)]/55 px-3.5 py-2.5 text-xs text-[var(--text-secondary)] leading-relaxed flex items-start gap-2">
            <BookOpen className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 mt-0.5" />
            <span>{props.notes}</span>
          </div>
        )}

        {examples.length > 0 && (
          <div className="space-y-2">
            {examples.map((ex, i) => {
              const isHidden = hideMeaning && !revealed[`ex-${i}`];
              return (
                <div
                  key={i}
                  className="rounded-xl bg-[var(--bg-main)] border border-[var(--border-subtle)] px-3.5 py-2.5 flex items-start justify-between gap-2.5"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-[13.5px] font-medium text-[var(--text-strong)] leading-relaxed">
                      {ex.text}
                    </div>
                    {ex.reading && (
                      <div className="text-[11.5px] font-mono text-[var(--text-muted)]">
                        {ex.reading}
                      </div>
                    )}
                    {ex.translation && (
                      <div
                        onClick={() => setRevealed((r) => ({ ...r, [`ex-${i}`]: !r[`ex-${i}`] }))}
                        className={`text-xs leading-relaxed transition-all ${
                          isHidden
                            ? 'blur-xs select-none opacity-45 cursor-pointer inline-block bg-[var(--bg-surface)] px-1.5 rounded'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {ex.translation}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => speakText(ex.text, props.lang, 1.0)}
                      title="朗读例句"
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-strong)] cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => speakText(ex.text, props.lang, 0.72)}
                      title="慢速跟读例句"
                      className="px-1.5 py-0.5 rounded-md hover:bg-[var(--bg-hover)] text-[10px] text-[var(--text-muted)] cursor-pointer"
                    >
                      慢
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export const LanguageCard = defineComponent({
  name: 'LanguageCard',
  props: LanguageCardSchema,
  description:
    'Interactive multi-language study card (en/fr/de/ru/es/ja/ko) with native 1.0x/0.7x pronunciation TTS, self-test meaning mask, grammar notes, examples, and 1-click Anki export.',
  component: ({ props }) => <LanguageCardInner {...props} />,
});

const ConjugationGridSchema = z.object({
  title: z.string(),
  lang: z.string(),
  headers: z.array(z.string()),
  rows: z.array(z.object({ label: z.string(), forms: z.array(z.string()) })),
  note: z.string().optional(),
});

function ConjugationGridInner(props: z.infer<typeof ConjugationGridSchema>) {
  const meta = resolveSpeechLang(props.lang);
  const headers = Array.isArray(props.headers) ? props.headers : [];
  const rows = Array.isArray(props.rows) ? props.rows : [];

  return (
    <div className="pgpt-card my-2">
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Languages className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <span className="text-[14px] font-semibold text-[var(--text-strong)] tracking-tight truncate">
            {props.title}
          </span>
        </div>
        <span className="text-[10.5px] text-[var(--text-muted)] shrink-0">
          {meta.label} · 点击任意词形发音
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs sm:text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-main)]/75">
              <th className="px-3 py-2 font-bold text-[var(--text-secondary)] whitespace-nowrap">
                人称 / 格
              </th>
              {headers.map((h, i) => (
                <th key={i} className="px-3 py-2 font-bold text-[var(--text-strong)] whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {rows.map((r, rIdx) => (
              <tr key={rIdx} className="hover:bg-[var(--bg-main)]/40">
                <td className="px-3 py-2 font-semibold text-[var(--text-secondary)] whitespace-nowrap">
                  {r.label}
                </td>
                {(r.forms || []).map((form, cIdx) => (
                  <td key={cIdx} className="px-2 py-1.5">
                    <button
                      type="button"
                      onClick={() => speakText(form, props.lang, 0.9)}
                      title="点击发音"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-indigo-500/12 text-[var(--text-strong)] font-medium transition-colors cursor-pointer text-left"
                    >
                      <span>{form}</span>
                      <Volume2 className="w-3 h-3 opacity-35 hover:opacity-90 shrink-0" />
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {props.note && (
        <div className="px-3.5 py-2 border-t border-[var(--border-subtle)] text-[11.5px] text-[var(--text-muted)]">
          {props.note}
        </div>
      )}
    </div>
  );
}

export const ConjugationGrid = defineComponent({
  name: 'ConjugationGrid',
  props: ConjugationGridSchema,
  description:
    'Interactive click-to-pronounce verb conjugation or noun declension table (German cases, Russian cases, French/Spanish conjugations, Japanese/Korean forms).',
  component: ({ props }) => <ConjugationGridInner {...props} />,
});
