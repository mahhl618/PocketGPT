import { ThemeProvider } from '@openuidev/intelligent-ui-library';
import { Renderer, type ParseResult } from '@openuidev/react-lang';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  MoreHorizontal,
  Save,
} from 'lucide-react';
import {
  Component,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { api } from '../../api';
import { PocketUIHostContext } from './InlineSandboxView';
import { speakText } from './LanguageCard';
import { pocketLibrary } from './pocketLibrary';

class OpenUIErrorBoundary extends Component<
  { children: ReactNode; fallbackCode: string },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode; fallbackCode: string }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || '组件渲染异常' };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Handled gracefully by fallback UI
  }

  componentDidUpdate(prevProps: { fallbackCode: string }) {
    if (prevProps.fallbackCode !== this.props.fallbackCode && this.state.hasError) {
      this.setState({ hasError: false, message: '' });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="pgpt-card my-2.5 p-3.5 text-xs space-y-2">
          <div className="text-amber-600 dark:text-amber-400 font-medium">
            交互组件遇到局部语法异常（{this.state.message}），已降级显示源码：
          </div>
          <pre className="p-3 rounded-xl bg-[#0d0f13] text-neutral-300 font-mono overflow-x-auto max-h-60">
            {this.props.fallbackCode}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

export interface OpenUISurfaceProps {
  code: string;
  blockKey: string;
  isStreaming?: boolean;
  initialState?: Record<string, unknown>;
  onPersistState?: (blockKey: string, state: Record<string, unknown>) => void;
}

function readDynamicOpenUITheme(dark: boolean) {
  const fallback = dark
    ? {
        background: '#212121',
        foreground: '#2b2b2b',
        elevated: '#262626',
        textNeutralPrimary: '#e4e4e2',
        textNeutralSecondary: '#a4a4a0',
        textNeutralTertiary: '#7a7a76',
        borderDefault: 'rgba(255, 255, 255, 0.08)',
        borderInteractive: 'rgba(255, 255, 255, 0.15)',
        intelligentChart1: '#60a5fa',
        intelligentChart2: '#34d399',
        intelligentChart3: '#a78bfa',
        intelligentChart4: '#fbbf24',
        intelligentChart5: '#f472b6',
        intelligentChart6: '#22d3ee',
      }
    : {
        background: '#fcfbf9',
        foreground: '#f0eee8',
        elevated: '#ffffff',
        textNeutralPrimary: '#262522',
        textNeutralSecondary: '#5b5852',
        textNeutralTertiary: '#8a867e',
        borderDefault: 'rgba(24, 23, 20, 0.075)',
        borderInteractive: 'rgba(24, 23, 20, 0.145)',
        intelligentChart1: '#2563eb',
        intelligentChart2: '#059669',
        intelligentChart3: '#7c3aed',
        intelligentChart4: '#d97706',
        intelligentChart5: '#db2777',
        intelligentChart6: '#0891b2',
      };
  if (typeof document === 'undefined') return fallback;
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string, fb: string) => cs.getPropertyValue(name).trim() || fb;
  return {
    ...fallback,
    background: v('--bg-main', fallback.background),
    foreground: v('--bg-surface', fallback.foreground),
    elevated: v('--bg-elevated', fallback.elevated),
    textNeutralPrimary: v('--text-primary', fallback.textNeutralPrimary),
    textNeutralSecondary: v('--text-secondary', fallback.textNeutralSecondary),
    textNeutralTertiary: v('--text-muted', fallback.textNeutralTertiary),
    borderDefault: v('--border-subtle', fallback.borderDefault),
    borderInteractive: v('--border-strong', fallback.borderInteractive),
    intelligentChart1: v('--accent', fallback.intelligentChart1),
  };
}

export default function OpenUISurface({
  code,
  blockKey,
  isStreaming = false,
  initialState,
  onPersistState,
}: OpenUISurfaceProps) {
  const hostBridge = useContext(PocketUIHostContext);
  const [isDark, setIsDark] = useState(
    () => typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );
  const [themeRev, setThemeRev] = useState(0);
  const [showSource, setShowSource] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savedVault, setSavedVault] = useState(false);
  const [hasRoot, setHasRoot] = useState(true);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  const latestStateRef = useRef<Record<string, unknown>>(initialState || {});
  const persistTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const syncTheme = () => {
      setIsDark(document.documentElement.classList.contains('dark'));
      setThemeRev((r) => r + 1);
    };
    const obs = new MutationObserver(syncTheme);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('pgpt-appearance-change', syncTheme);
    return () => {
      obs.disconnect();
      window.removeEventListener('pgpt-appearance-change', syncTheme);
    };
  }, []);

  const lightTheme = useMemo(() => readDynamicOpenUITheme(false), [themeRev, isDark]);
  const darkTheme = useMemo(() => readDynamicOpenUITheme(true), [themeRev, isDark]);

  useEffect(() => {
    return () => {
      if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
    };
  }, []);

  const handleStateUpdate = useCallback(
    (nextState: Record<string, unknown>) => {
      latestStateRef.current = nextState;
      if (!onPersistState || isStreaming) return;
      if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = window.setTimeout(() => {
        onPersistState(blockKey, nextState);
      }, 500);
    },
    [blockKey, onPersistState, isStreaming]
  );

  const handleParseResult = useCallback((res: ParseResult | null) => {
    setHasRoot(Boolean(res?.root));
  }, []);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleAction = useCallback(
    (event: any) => {
      const type = String(event?.type || '');
      const params = (event?.params || {}) as Record<string, unknown>;

      if (type === 'CopyToClipboard') {
        const text = String(params.text ?? '');
        if (text) {
          void navigator.clipboard.writeText(text).then(() => {
            hostBridge.onToast?.('已复制到剪贴板');
          });
        }
        return;
      }

      if (type === 'Speak') {
        const text = String(params.text ?? '');
        const lang = typeof params.lang === 'string' ? params.lang : 'en';
        const rate = typeof params.rate === 'number' ? params.rate : 1.0;
        speakText(text, lang, rate);
        return;
      }

      if (type === 'SaveToVault') {
        const title = String(params.title || '学习笔记').replace(/[\\/:*?"<>|\s]+/g, '_');
        const content = String(params.content || '');
        if (content) {
          const target = `00-Inbox/${title}.md`;
          void api
            .vaultWriteFile(target, content)
            .then(() => hostBridge.onToast?.(`已保存到 StudyVault/${target}`))
            .catch((err) => hostBridge.onToast?.(err instanceof Error ? err.message : '保存失败'));
        }
        return;
      }

      if (type === 'open_url' && typeof params.url === 'string') {
        if (/^https?:\/\//i.test(params.url)) {
          window.open(params.url, '_blank', 'noopener,noreferrer');
        }
        return;
      }

      // Default / continue_conversation (@ToAssistant) -> attach A2UI dataModel state snapshot!
      const msg = String(event?.humanFriendlyMessage || params.message || '').trim();
      if (msg && hostBridge.onSendToAssistant) {
        const stateSnapshot =
          event?.formState && Object.keys(event.formState).length > 0
            ? (event.formState as Record<string, unknown>)
            : latestStateRef.current;
        hostBridge.onSendToAssistant(msg, stateSnapshot);
      }
    },
    [hostBridge]
  );

  const handleCopySource = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  const handleSaveSnapshot = async () => {
    try {
      const titleMatch = code.match(/Title\(\s*"([^"]{2,40})"/);
      const rawName = (titleMatch?.[1] || '交互学习卡片').replace(/[\\/:*?"<>|\s]+/g, '_');
      const target = `00-Inbox/${rawName}_${Date.now().toString().slice(-4)}.md`;
      const stateJson =
        Object.keys(latestStateRef.current).length > 0
          ? `\n\n## 当前交互参数状态\n\`\`\`json\n${JSON.stringify(latestStateRef.current, null, 2)}\n\`\`\`\n`
          : '';
      const md = `# ${titleMatch?.[1] || 'PocketGPT 交互学习卡片'}\n\n\`\`\`openui\n${code}\n\`\`\`${stateJson}`;
      await api.vaultWriteFile(target, md);
      setSavedVault(true);
      hostBridge.onToast?.(`已保存卡片笔记至 StudyVault/${target}`);
      setTimeout(() => setSavedVault(false), 2000);
    } catch (err) {
      hostBridge.onToast?.(err instanceof Error ? err.message : '保存失败');
    }
  };

  const trimmed = useMemo(() => code.trim(), [code]);
  // Detect if the OpenUI block already uses self-framed top-level primitives so we NEVER double-box!
  const selfFramed = useMemo(
    () =>
      /\b(MediaGallery|Timeline|BentoGrid|Card|MathCanvas|MermaidView|LanguageCard|ConjugationGrid|CodeStepper|HtmlView)\s*\(/.test(
        trimmed
      ),
    [trimmed]
  );

  if (!trimmed) return null;

  return (
    <div className="pgpt-openui-shell group/oui relative my-3.5">
      {/* Unobtrusive corner micro-menu (invisible until hovered on desktop, tiny icon on mobile) */}
      {!isStreaming && (
        <div
          ref={menuRef}
          className={`absolute top-1 right-1 z-20 transition-opacity duration-150 ${
            menuOpen || showSource || collapsed
              ? 'opacity-100'
              : 'opacity-50 sm:opacity-0 sm:group-hover/oui:opacity-100'
          }`}
        >
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            title="组件选项"
            className="p-1.5 rounded-lg bg-[var(--bg-elevated)]/90 backdrop-blur-sm border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-strong)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-full mt-1 w-40 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] shadow-lg p-1 text-xs z-30 pgpt-pop">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void handleSaveSnapshot();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer text-left"
              >
                {savedVault ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Save className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
                <span>{savedVault ? '已存至工作区' : '保存到工作区'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setShowSource((v) => !v);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer text-left"
              >
                <Code2 className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <span>{showSource ? '返回渲染视图' : '查看组件定义'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void handleCopySource();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer text-left"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
                <span>{copied ? '已复制' : '复制定义'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setCollapsed((v) => !v);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer text-left"
              >
                {collapsed ? <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" /> : <ChevronUp className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
                <span>{collapsed ? '展开视图' : '折叠视图'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 hover:bg-[var(--bg-surface)] px-3.5 py-2.5 flex items-center justify-between text-xs text-[var(--text-secondary)] hover:text-[var(--text-strong)] cursor-pointer transition-colors"
        >
          <span>已折叠交互视图 · 点击展开</span>
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      ) : showSource ? (
        <pre className="p-3.5 rounded-2xl border border-white/10 bg-[#0d0f13] text-neutral-200 text-xs font-mono leading-relaxed overflow-x-auto max-h-96">
          {trimmed}
        </pre>
      ) : (
        <OpenUIErrorBoundary fallbackCode={trimmed}>
          <ThemeProvider
            mode={isDark ? 'dark' : 'light'}
            lightTheme={lightTheme}
            darkTheme={darkTheme}
          >
            <div
              className={
                selfFramed
                  ? 'pgpt-openui-canvas'
                  : 'pgpt-openui-canvas rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3.5 sm:px-5 sm:py-4'
              }
            >
              {isStreaming && !hasRoot && (
                <div className="flex items-center gap-2 py-2.5 text-xs text-[var(--text-muted)] pgpt-thinking-shimmer">
                  <span>正在构建视图...</span>
                </div>
              )}
              <Renderer
                response={trimmed}
                library={pocketLibrary}
                isStreaming={isStreaming}
                initialState={initialState}
                onStateUpdate={handleStateUpdate}
                onAction={handleAction}
                onParseResult={handleParseResult}
                publishObservability={false}
              />
              {!isStreaming && !hasRoot && (
                <div className="mt-2 space-y-2 text-xs">
                  <div className="text-amber-600 dark:text-amber-400">
                    组件定义不完整，已显示原始代码：
                  </div>
                  <pre className="p-3 rounded-xl bg-[#0d0f13] text-neutral-300 font-mono overflow-x-auto max-h-60">
                    {trimmed}
                  </pre>
                </div>
              )}
            </div>
          </ThemeProvider>
        </OpenUIErrorBoundary>
      )}
    </div>
  );
}
