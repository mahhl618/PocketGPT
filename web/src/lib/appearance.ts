import type {
  AppearanceConfig,
  AppearanceContentWidth,
  AppearanceFontFamily,
  AppearanceLineHeight,
  AppearancePresetId,
} from '../types';

export const DEFAULT_APPEARANCE: AppearanceConfig = {
  preset: 'paper',
  customBgLight: '',
  customBgDark: '',
  customTextLight: '',
  customTextDark: '',
  accentColor: '',
  fontFamily: 'sans',
  fontSize: 15.5,
  lineHeight: 'comfortable',
  contentWidth: 'standard',
};

interface PaletteTokens {
  bgMain: string;
  bgSidebar: string;
  bgSurface: string;
  bgElevated: string;
  bgHover: string;
  textPrimary: string;
  textStrong: string;
  textSecondary: string;
  textMuted: string;
  borderSubtle: string;
  borderStrong: string;
  accent: string;
}

export interface AppearancePresetMeta {
  id: AppearancePresetId;
  name: string;
  tagline: string;
  lightSwatch: string;
  darkSwatch: string;
  light: PaletteTokens;
  dark: PaletteTokens;
}

export const APPEARANCE_PRESETS: AppearancePresetMeta[] = [
  {
    id: 'paper',
    name: '暖纸阅读',
    tagline: '温润纸感 · 柔和护眼',
    lightSwatch: '#fcfbf9',
    darkSwatch: '#212121',
    light: {
      bgMain: '#fcfbf9',
      bgSidebar: '#f5f4f0',
      bgSurface: '#f0eee8',
      bgElevated: '#ffffff',
      bgHover: '#e8e5dd',
      textPrimary: '#262522',
      textStrong: '#111110',
      textSecondary: '#5b5852',
      textMuted: '#8a867e',
      borderSubtle: 'rgba(24, 23, 20, 0.075)',
      borderStrong: 'rgba(24, 23, 20, 0.145)',
      accent: '#2563eb',
    },
    dark: {
      bgMain: '#212121',
      bgSidebar: '#171717',
      bgSurface: '#2b2b2b',
      bgElevated: '#262626',
      bgHover: '#343434',
      textPrimary: '#e4e4e2',
      textStrong: '#ffffff',
      textSecondary: '#a4a4a0',
      textMuted: '#7a7a76',
      borderSubtle: 'rgba(255, 255, 255, 0.08)',
      borderStrong: 'rgba(255, 255, 255, 0.15)',
      accent: '#60a5fa',
    },
  },
  {
    id: 'pure',
    name: '纯白极简',
    tagline: '极简清爽 · 高对比度',
    lightSwatch: '#ffffff',
    darkSwatch: '#181818',
    light: {
      bgMain: '#ffffff',
      bgSidebar: '#f9f9f9',
      bgSurface: '#f3f3f4',
      bgElevated: '#ffffff',
      bgHover: '#ebebec',
      textPrimary: '#222224',
      textStrong: '#09090b',
      textSecondary: '#55555a',
      textMuted: '#83838a',
      borderSubtle: 'rgba(15, 23, 42, 0.075)',
      borderStrong: 'rgba(15, 23, 42, 0.145)',
      accent: '#111827',
    },
    dark: {
      bgMain: '#181819',
      bgSidebar: '#111112',
      bgSurface: '#232326',
      bgElevated: '#1f1f22',
      bgHover: '#2e2e32',
      textPrimary: '#e5e5e7',
      textStrong: '#ffffff',
      textSecondary: '#a1a1aa',
      textMuted: '#76767e',
      borderSubtle: 'rgba(255, 255, 255, 0.08)',
      borderStrong: 'rgba(255, 255, 255, 0.16)',
      accent: '#e4e4e7',
    },
  },
  {
    id: 'sepia',
    name: '护眼羊皮',
    tagline: '暖黄纸感 · 久读不累',
    lightSwatch: '#f6f0e2',
    darkSwatch: '#1d1a16',
    light: {
      bgMain: '#f6f0e2',
      bgSidebar: '#efe7d5',
      bgSurface: '#e8dec8',
      bgElevated: '#fbf7ee',
      bgHover: '#dfd3b9',
      textPrimary: '#362d24',
      textStrong: '#1c150f',
      textSecondary: '#66594b',
      textMuted: '#8f8171',
      borderSubtle: 'rgba(68, 52, 34, 0.095)',
      borderStrong: 'rgba(68, 52, 34, 0.17)',
      accent: '#b45309',
    },
    dark: {
      bgMain: '#1d1a16',
      bgSidebar: '#161410',
      bgSurface: '#28241e',
      bgElevated: '#24201b',
      bgHover: '#332e26',
      textPrimary: '#e3dacb',
      textStrong: '#faf3e8',
      textSecondary: '#a89d8c',
      textMuted: '#7e7466',
      borderSubtle: 'rgba(245, 230, 205, 0.09)',
      borderStrong: 'rgba(245, 230, 205, 0.17)',
      accent: '#d97706',
    },
  },
  {
    id: 'bamboo',
    name: '青竹柔绿',
    tagline: '经典护眼 · 清雅沉静',
    lightSwatch: '#eef4ee',
    darkSwatch: '#161e18',
    light: {
      bgMain: '#eef4ee',
      bgSidebar: '#e5ede5',
      bgSurface: '#dce7dc',
      bgElevated: '#f6faf6',
      bgHover: '#d2dfd3',
      textPrimary: '#212e24',
      textStrong: '#0f1b12',
      textSecondary: '#4d6051',
      textMuted: '#768a7a',
      borderSubtle: 'rgba(24, 52, 32, 0.09)',
      borderStrong: 'rgba(24, 52, 32, 0.16)',
      accent: '#0f766e',
    },
    dark: {
      bgMain: '#161e18',
      bgSidebar: '#101612',
      bgSurface: '#202b23',
      bgElevated: '#1c261f',
      bgHover: '#29372d',
      textPrimary: '#dce7de',
      textStrong: '#f3faf4',
      textSecondary: '#99ad9d',
      textMuted: '#6f8474',
      borderSubtle: 'rgba(215, 240, 220, 0.09)',
      borderStrong: 'rgba(215, 240, 220, 0.17)',
      accent: '#2dd4bf',
    },
  },
  {
    id: 'midnight',
    name: '深海静谧',
    tagline: '冷灰蓝调 · 清晰专注',
    lightSwatch: '#f5f8fc',
    darkSwatch: '#141923',
    light: {
      bgMain: '#f5f8fc',
      bgSidebar: '#ecf1f8',
      bgSurface: '#e4ebf5',
      bgElevated: '#ffffff',
      bgHover: '#dae3f0',
      textPrimary: '#1f2937',
      textStrong: '#0b1220',
      textSecondary: '#4e5d73',
      textMuted: '#7b8a9f',
      borderSubtle: 'rgba(15, 28, 52, 0.08)',
      borderStrong: 'rgba(15, 28, 52, 0.16)',
      accent: '#2563eb',
    },
    dark: {
      bgMain: '#141923',
      bgSidebar: '#0e121a',
      bgSurface: '#1d2433',
      bgElevated: '#1a202d',
      bgHover: '#273044',
      textPrimary: '#dbe3f0',
      textStrong: '#f8fafc',
      textSecondary: '#94a3b8',
      textMuted: '#677790',
      borderSubtle: 'rgba(220, 234, 255, 0.09)',
      borderStrong: 'rgba(220, 234, 255, 0.17)',
      accent: '#60a5fa',
    },
  },
  {
    id: 'oled',
    name: '纯粹墨黑',
    tagline: 'OLED 省电 · 暗夜专注',
    lightSwatch: '#faf9f7',
    darkSwatch: '#0a0a0b',
    light: {
      bgMain: '#faf9f7',
      bgSidebar: '#f3f1ed',
      bgSurface: '#eceae4',
      bgElevated: '#ffffff',
      bgHover: '#e3e0d8',
      textPrimary: '#242321',
      textStrong: '#0c0c0b',
      textSecondary: '#585652',
      textMuted: '#86837d',
      borderSubtle: 'rgba(20, 20, 18, 0.08)',
      borderStrong: 'rgba(20, 20, 18, 0.16)',
      accent: '#3b82f6',
    },
    dark: {
      bgMain: '#0a0a0b',
      bgSidebar: '#050506',
      bgSurface: '#161619',
      bgElevated: '#121215',
      bgHover: '#202025',
      textPrimary: '#e3e3e6',
      textStrong: '#ffffff',
      textSecondary: '#9c9ca4',
      textMuted: '#6e6e77',
      borderSubtle: 'rgba(255, 255, 255, 0.085)',
      borderStrong: 'rgba(255, 255, 255, 0.16)',
      accent: '#60a5fa',
    },
  },
];

export const ACCENT_SWATCHES: Array<{ name: string; color: string }> = [
  { name: '跟随皮肤', color: '' },
  { name: '钴蓝', color: '#2563eb' },
  { name: '深苔绿', color: '#0f766e' },
  { name: '暖陶橙', color: '#c25e28' },
  { name: '鸢尾紫', color: '#6d28d9' },
  { name: '玫瑰绯', color: '#be123c' },
  { name: '松烟墨', color: '#3f3f46' },
];

export const BG_QUICK_SWATCHES_LIGHT = [
  { name: '默认', color: '' },
  { name: '暖纸', color: '#fcfbf9' },
  { name: '纯白', color: '#ffffff' },
  { name: '米杏', color: '#f6f0e2' },
  { name: '竹青', color: '#eef4ee' },
  { name: '雾蓝', color: '#f2f6fb' },
  { name: '浅樱', color: '#fbf5f6' },
];

export const BG_QUICK_SWATCHES_DARK = [
  { name: '默认', color: '' },
  { name: '石墨', color: '#212121' },
  { name: '暖炭', color: '#1d1a16' },
  { name: '深林', color: '#161e18' },
  { name: '深海', color: '#141923' },
  { name: '纯黑', color: '#0a0a0b' },
];

export const TEXT_QUICK_SWATCHES_LIGHT = [
  { name: '默认', color: '' },
  { name: '浓墨', color: '#18181b' },
  { name: '暖炭', color: '#2b2824' },
  { name: '古褐', color: '#3b2f23' },
  { name: '青灰', color: '#243430' },
  { name: '蓝灰', color: '#1e293b' },
];

export const TEXT_QUICK_SWATCHES_DARK = [
  { name: '默认', color: '' },
  { name: '柔白', color: '#e4e4e2' },
  { name: '暖米', color: '#e6dccb' },
  { name: '薄荷', color: '#d8e7dc' },
  { name: '冷银', color: '#dce4f2' },
  { name: '低眩灰', color: '#c8c8cc' },
];

export const FONT_FAMILY_MAP: Record<AppearanceFontFamily, { label: string; desc: string; css: string }> = {
  sans: {
    label: '现代无衬线',
    desc: '清晰现代，通用阅读默认',
    css: '"Inter", "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Segoe UI Variable", "Segoe UI", "Microsoft YaHei UI", "Noto Sans SC", system-ui, -apple-system, sans-serif',
  },
  serif: {
    label: '书卷宋体',
    desc: '经典衬线字体，适合长文阅读',
    css: '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "SimSun", Georgia, "Times New Roman", serif',
  },
  kai: {
    label: '雅致楷体',
    desc: '柔和手写质感，适合笔记批注',
    css: '"LXGW WenKai", "Kaiti SC", "STKaiti", "KaiTi", "FangSong", Georgia, serif',
  },
  mono: {
    label: '等宽极客',
    desc: '代码与公式对齐分明',
    css: '"JetBrains Mono", "Cascadia Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", "Microsoft YaHei UI", monospace',
  },
};

const LINE_HEIGHT_MAP: Record<AppearanceLineHeight, string> = {
  compact: '1.66',
  comfortable: '1.82',
  relaxed: '1.96',
};

const CONTENT_WIDTH_MAP: Record<AppearanceContentWidth, string> = {
  focused: '680px',
  standard: '756px',
  wide: '920px',
};

function parseHex(hex: string): [number, number, number] | null {
  const clean = (hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function toHex(r: number, g: number, b: number): string {
  const c = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function mixHex(a: string, b: string, weightB: number): string {
  const pa = parseHex(a);
  const pb = parseHex(b);
  if (!pa || !pb) return a;
  const w = Math.max(0, Math.min(1, weightB));
  return toHex(
    pa[0] * (1 - w) + pb[0] * w,
    pa[1] * (1 - w) + pb[1] * w,
    pa[2] * (1 - w) + pb[2] * w
  );
}

function relativeLuminance(hex: string): number {
  const p = parseHex(hex);
  if (!p) return 0.5;
  return (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255;
}

function hexToRgba(hex: string, alpha: number): string {
  const p = parseHex(hex);
  if (!p) return `rgba(37, 99, 235, ${alpha})`;
  return `rgba(${p[0]}, ${p[1]}, ${p[2]}, ${alpha})`;
}

export function normalizeAppearance(raw?: Partial<AppearanceConfig> | null): AppearanceConfig {
  const validPresets = new Set<AppearancePresetId>([
    'paper',
    'pure',
    'sepia',
    'bamboo',
    'midnight',
    'oled',
  ]);
  const validFonts = new Set<AppearanceFontFamily>(['sans', 'serif', 'kai', 'mono']);
  const validLines = new Set<AppearanceLineHeight>(['compact', 'comfortable', 'relaxed']);
  const validWidths = new Set<AppearanceContentWidth>(['focused', 'standard', 'wide']);

  const fontSizeNum = Number(raw?.fontSize);
  return {
    preset: raw?.preset && validPresets.has(raw.preset) ? raw.preset : DEFAULT_APPEARANCE.preset,
    customBgLight: typeof raw?.customBgLight === 'string' ? raw.customBgLight : '',
    customBgDark: typeof raw?.customBgDark === 'string' ? raw.customBgDark : '',
    customTextLight: typeof raw?.customTextLight === 'string' ? raw.customTextLight : '',
    customTextDark: typeof raw?.customTextDark === 'string' ? raw.customTextDark : '',
    accentColor: typeof raw?.accentColor === 'string' ? raw.accentColor : '',
    fontFamily:
      raw?.fontFamily && validFonts.has(raw.fontFamily)
        ? raw.fontFamily
        : DEFAULT_APPEARANCE.fontFamily,
    fontSize:
      Number.isFinite(fontSizeNum) && fontSizeNum >= 13 && fontSizeNum <= 20
        ? Number(fontSizeNum.toFixed(1))
        : DEFAULT_APPEARANCE.fontSize,
    lineHeight:
      raw?.lineHeight && validLines.has(raw.lineHeight)
        ? raw.lineHeight
        : DEFAULT_APPEARANCE.lineHeight,
    contentWidth:
      raw?.contentWidth && validWidths.has(raw.contentWidth)
        ? raw.contentWidth
        : DEFAULT_APPEARANCE.contentWidth,
  };
}

export function applyAppearanceToDocument(config: AppearanceConfig, isDark: boolean): void {
  if (typeof document === 'undefined') return;
  const presetMeta =
    APPEARANCE_PRESETS.find((p) => p.id === config.preset) || APPEARANCE_PRESETS[0];
  const base = isDark ? { ...presetMeta.dark } : { ...presetMeta.light };

  const customBg = isDark ? config.customBgDark : config.customBgLight;
  if (customBg && parseHex(customBg)) {
    const bgLum = relativeLuminance(customBg);
    const bgIsLight = bgLum > 0.5;
    base.bgMain = customBg;
    if (bgIsLight) {
      base.bgSidebar = mixHex(customBg, '#000000', 0.035);
      base.bgSurface = mixHex(customBg, '#000000', 0.055);
      base.bgElevated = mixHex(customBg, '#ffffff', 0.65);
      base.bgHover = mixHex(customBg, '#000000', 0.095);
      base.borderSubtle = 'rgba(18, 18, 16, 0.085)';
      base.borderStrong = 'rgba(18, 18, 16, 0.16)';
    } else {
      base.bgSidebar = mixHex(customBg, '#000000', 0.24);
      base.bgSurface = mixHex(customBg, '#ffffff', 0.065);
      base.bgElevated = mixHex(customBg, '#ffffff', 0.04);
      base.bgHover = mixHex(customBg, '#ffffff', 0.115);
      base.borderSubtle = 'rgba(255, 255, 255, 0.085)';
      base.borderStrong = 'rgba(255, 255, 255, 0.16)';
    }
  }

  const customText = isDark ? config.customTextDark : config.customTextLight;
  if (customText && parseHex(customText)) {
    const bgRef = base.bgMain;
    const textIsLight = relativeLuminance(customText) > 0.5;
    base.textPrimary = customText;
    base.textStrong = textIsLight
      ? mixHex(customText, '#ffffff', 0.45)
      : mixHex(customText, '#000000', 0.48);
    base.textSecondary = mixHex(customText, bgRef, 0.28);
    base.textMuted = mixHex(customText, bgRef, 0.48);
  }

  const accent =
    config.accentColor && parseHex(config.accentColor) ? config.accentColor : base.accent;
  const accentSoft = hexToRgba(accent, isDark ? 0.14 : 0.075);

  const root = document.documentElement.style;
  root.setProperty('--bg-main', base.bgMain);
  root.setProperty('--bg-sidebar', base.bgSidebar);
  root.setProperty('--bg-surface', base.bgSurface);
  root.setProperty('--bg-elevated', base.bgElevated);
  root.setProperty('--bg-hover', base.bgHover);
  root.setProperty('--text-primary', base.textPrimary);
  root.setProperty('--text-strong', base.textStrong);
  root.setProperty('--text-secondary', base.textSecondary);
  root.setProperty('--text-muted', base.textMuted);
  root.setProperty('--border-subtle', base.borderSubtle);
  root.setProperty('--border-strong', base.borderStrong);
  root.setProperty('--accent', accent);
  root.setProperty('--accent-soft', accentSoft);

  root.setProperty('--pgpt-font-family', FONT_FAMILY_MAP[config.fontFamily].css);
  root.setProperty('--pgpt-font-size', `${config.fontSize}px`);
  root.setProperty('--pgpt-line-height', LINE_HEIGHT_MAP[config.lineHeight]);
  root.setProperty('--pgpt-content-max-w', CONTENT_WIDTH_MAP[config.contentWidth]);

  window.dispatchEvent(new CustomEvent('pgpt-appearance-change'));
}
