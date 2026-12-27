import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  generateText,
  jsonSchema,
  streamText,
  tool,
  type CoreMessage,
  type CoreTool,
  type FilePart,
  type ImagePart,
  type TextPart,
} from 'ai';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { postProcessArtifactCode } from '../artifact-post.js';
import { distillAutoMemory } from '../composer-ai.js';
import { BUILTIN_PRESETS, DEFAULT_STUDY_MODE_PROMPT, UPLOADS_DIR } from '../config.js';
import { POCKET_UI_SYSTEM_PROMPT } from '../ui-prompt.js';
import {
  awaitPendingThoughtSummary,
  estimateActiveContextInfo,
  generateAutoConversationTitle,
  startThoughtSummaryJob,
  summarizeConversationContext,
} from '../context-manager.js';
import {
  db,
  getActiveChain,
  getConversationMessages,
  getMeta,
  recordUsage,
  upsertMessageFts,
  type AttachmentRow,
  type ConversationRow,
  type McpServerRow,
  type MemoryRow,
  type MessageRow,
  type ProjectRow,
  type ProviderKind,
  type ProviderRow,
} from '../db.js';
import {
  generateAndSaveDocument,
  type DocExportFormat,
  type DocStylePreset,
  type SheetData,
  type SlideData,
} from '../docgen.js';
import {
  editDocxTemplateInPlace,
  inspectDocxStructure,
  type DocxEditOperation,
} from '../docx-editor.js';
import { runDeepResearch, type ResearchCitation } from '../deep-research.js';
import { callMcpTool, type McpToolDef } from '../mcp-client.js';
import { calculateCostDetail, type CostBreakdown } from '../pricing.js';
import {
  buildProviderOptions,
  createCacheTelemetry,
  createLanguageModel,
  providerSupportsNativePdf,
  type ThinkingEffort,
} from '../providers.js';
import { serializeConversation } from './conversations.js';
import { createRoutedFetch } from '../proxy.js';
import { runApprovedPython, type StagedInputFile } from '../python-runner.js';
import {
  fetchWebPage,
  performWebSearch,
  reverseSearchImage,
  searchWebImages,
  type ReverseImageRegion,
} from '../search.js';
import { decryptSecret, signMediaProxyUrl } from '../security.js';
import {
  buildGroundedChunks,
  createSimpleDiff,
  listVaultTree,
  readVaultFileText,
  resolveVaultPath,
  searchVaultFiles,
  writeVaultFile,
} from '../vault.js';
import {
  runComputeVerification,
  runCouncilVerification,
  type VerifyMeta,
  type VerifyMode,
} from '../verifier.js';

interface MessageQuoteInput {
  id: string;
  text: string;
  sourceMessageId?: string | null;
  sourceRole?: 'user' | 'assistant' | null;
}

interface ContextRefInput {
  id: string;
  kind: 'conversation' | 'vault_file' | 'message';
  targetId: string;
  label: string;
  subtitle?: string;
}

function selectRelevantExcerpt(fullText: string, query: string, maxChars = 8500): string {
  const clean = String(fullText || '').trim();
  if (clean.length <= maxChars) return clean;
  const keywords = Array.from(
    new Set(
      (query || '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 2)
    )
  ).slice(0, 14);
  if (keywords.length === 0) return `${clean.slice(0, maxChars)}\n[... 文档过长，已截取前段 ...]`;
  const blocks = clean.split(/\n{2,}/).filter((b) => b.trim().length > 0);
  const scored = blocks.map((b, idx) => {
    const low = b.toLowerCase();
    let score = idx === 0 ? 1 : 0;
    for (const kw of keywords) {
      if (low.includes(kw)) score += 3;
    }
    return { b, idx, score };
  });
  const picked = scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx);
  const chosen: Array<{ b: string; idx: number }> = [];
  let used = 0;
  for (const item of picked) {
    if (used + item.b.length > maxChars && chosen.length > 0) break;
    chosen.push({ b: item.b, idx: item.idx });
    used += item.b.length + 2;
  }
  if (chosen.length === 0) return `${clean.slice(0, maxChars)}\n[... 文档过长，已截取前段 ...]`;
  chosen.sort((a, b) => a.idx - b.idx);
  return chosen.map((c) => c.b).join('\n\n');
}

interface AttachmentRef {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'pdf' | 'audio' | 'document';
  url: string;
}

export interface WidgetRecord {
  id: string;
  type: string;
  [key: string]: unknown;
}

type TempPreset = 'auto' | 'precise' | 'balanced' | 'creative';
type MultiThinkMode = 'off' | 'auto' | 'x2' | 'x3';

interface DeepThinkMeta {
  mode: 'auto' | 'x2' | 'x3' | 'deepen';
  passes: number;
  autoTriggered?: boolean;
  checkNote?: string;
}

const READONLY_TOOL_NAMES = new Set([
  'web_search',
  'search_images',
  'reverse_image_search',
  'fetch_webpage',
  'vault_list_files',
  'vault_read_file',
  'vault_search_files',
  'inspect_uploaded_docx',
]);

const SELF_CHECK_PROMPT = `请作为严谨的复核者，对照用户刚才的问题快速评估上面的初稿回答：
- 如果回答已经完整、准确、深入，没有遗漏用户的核心/隐含要求，也没有明显推导跳步或边界漏洞，请**只回复**：PASS
- 如果问题较复杂，且上面回答存在隐含条件遗漏、推导不够严谨/跳步、边界情况未讨论、方案可明显优化、或还可以讲得更透彻，请回复：REFINE: <用 1~2 句话具体指出最需要补强或重审的点>
严格按以上格式输出，不要寒暄或多余文字。`;

function buildDeepenPrompt(
  kind: 'auto' | 'manual' | 'posthoc',
  checkNote?: string,
  alreadyExecutedNotes?: string[],
  passIndex = 2,
  totalPasses = 2
): string {
  const execGuard =
    alreadyExecutedNotes && alreadyExecutedNotes.length > 0
      ? `\n（注：上一遍已完成以下操作，切勿重复执行或重复生成同类文件：${alreadyExecutedNotes.join('；')}）`
      : '';
  if (kind === 'auto') {
    return `请基于你刚才的初稿进行第 2 遍接力深想与重审。重点核查并补强这一点：${checkNote || '重新审视推导严谨性、边界条件与隐含需求'}。
要求：请直接输出融合打磨后的**最终完整回答**（不要提“初稿/上面回答/补充如下”等字样，呈现为一气呵成的权威终稿）。${execGuard}`;
  }
  if (kind === 'posthoc') {
    return `用户觉得你上一版回答还可以再想得更深、更透彻。请你重新深度思考原问题与上一版回答：
1. 核查有无遗漏用户的明示或隐含要求；
2. 审视推导步骤、公式细节、代码边界或论点是否还能更严谨、更本质、更清晰；
3. 直接输出打磨升级后的**完整最终回答**（不要说“刚才漏了/修改如下”，请呈现一份全新的高质量终稿）。`;
  }
  if (passIndex < totalPasses) {
    return `这是第 ${passIndex}/${totalPasses} 遍内部推敲。请主动质疑你刚才的思路：有没有想浅了、漏条件、算错细节或更好的切入角度？请输出更深入严谨的改进版草稿。`;
  }
  return `这是第 ${totalPasses}/${totalPasses} 遍最终整合。请综合前面推敲的全部洞见，消除所有冗余与漏洞，直接向用户输出结构清晰、论据扎实、一步到位的**最终完整回答**（不要提及“草稿/前几遍”）。${execGuard}`;
}

function appendVolatileBlocksToLastUser(coreMessages: CoreMessage[], blocks: string[]): void {
  const clean = blocks.map((b) => b.trim()).filter(Boolean);
  if (clean.length === 0 || coreMessages.length === 0) return;
  for (let i = coreMessages.length - 1; i >= 0; i--) {
    const msg = coreMessages[i];
    if (msg.role !== 'user') continue;
    const suffix = `\n\n${clean.join('\n\n')}`;
    if (typeof msg.content === 'string') {
      msg.content += suffix;
    } else if (Array.isArray(msg.content)) {
      msg.content.push({ type: 'text', text: suffix });
    }
    return;
  }
}

function resolveTemperature(preset: TempPreset | undefined, modelId: string): number | undefined {
  if (!preset || preset === 'auto') return undefined;
  // Reasoning models (o1/o3/o4/deepseek-reasoner) reject custom temperature
  if (/^o[134]\b|deepseek-reasoner/i.test(modelId)) return undefined;
  if (preset === 'precise') return 0.2;
  if (preset === 'balanced') return 0.7;
  if (preset === 'creative') return 1.05;
  return undefined;
}

function deriveTitle(content: string, attachments: AttachmentRef[]): string {
  const cleaned = content.replace(/\s+/g, ' ').trim();
  if (cleaned) return cleaned.length > 26 ? `${cleaned.slice(0, 26)}…` : cleaned;
  if (attachments.length > 0) return `关于 ${attachments[0].filename}`;
  return '新对话';
}

function resolvePresetPrompt(presetId: string | null | undefined): string {
  if (!presetId) return '';
  let custom: Array<{ id: string; prompt: string }> = [];
  try {
    custom = JSON.parse(getMeta('custom_presets_json') || '[]');
  } catch {
    custom = [];
  }
  return [...BUILTIN_PRESETS, ...custom].find((p) => p.id === presetId)?.prompt || '';
}

function summarizeWidgetsForModel(widgetsJson: string | null | undefined): string {
  if (!widgetsJson) return '';
  let list: WidgetRecord[] = [];
  try {
    list = JSON.parse(widgetsJson) as WidgetRecord[];
  } catch {
    return '';
  }
  if (!Array.isArray(list) || list.length === 0) return '';

  const notes: string[] = [];
  for (const w of list.slice(0, 4)) {
    if (w.type === 'checklist' && Array.isArray(w.items)) {
      const items = w.items as Array<{ text?: string; done?: boolean }>;
      const done = items.filter((i) => i.done).map((i) => i.text);
      const todo = items.filter((i) => !i.done).map((i) => i.text);
      notes.push(
        `清单「${String(w.title || '')}」(${done.length}/${items.length}已完成；待办：${todo.slice(0, 5).join('、') || '无'})`
      );
    } else if (w.type === 'quiz' && Array.isArray(w.questions)) {
      const qs = w.questions as Array<{ id?: string; prompt?: string; answer?: string }>;
      const ans = (w.userAnswers || {}) as Record<string, string>;
      if (w.submitted) {
        const wrong = qs.filter(
          (q) =>
            (ans[q.id || ''] || '').trim().toLowerCase() !==
            String(q.answer || '').trim().toLowerCase()
        );
        notes.push(
          `测验「${String(w.title || '')}」已提交(${qs.length - wrong.length}/${qs.length}对${
            wrong.length > 0
              ? `；错题：${wrong.slice(0, 3).map((q) => String(q.prompt || '').slice(0, 36)).join(' / ')}`
              : ''
          })`
        );
      } else {
        notes.push(`测验「${String(w.title || '')}」(${qs.length}题，待作答)`);
      }
    } else if (w.type === 'flashcards' && Array.isArray(w.cards)) {
      const cards = w.cards as Array<{ front?: string }>;
      const ratings = (w.ratings || {}) as Record<string, string>;
      const weak = cards
        .filter((_, idx) => ratings[String(idx)] === 'hard' || ratings[String(idx)] === 'mid')
        .map((c) => String(c.front || '').slice(0, 28));
      notes.push(
        `闪卡「${String(w.title || '')}」(共${cards.length}张${
          weak.length > 0 ? `；待强化：${weak.slice(0, 4).join('、')}` : ''
        })`
      );
    } else if (w.type === 'canvas') {
      notes.push(
        `Canvas「${String(w.title || '')}」${w.vaultPath ? `(${String(w.vaultPath)})` : ''}`
      );
    } else if (w.type === 'comparison') {
      notes.push(`对比卡「${String(w.title || '')}」`);
    } else if (w.type === 'steps') {
      notes.push(`分步卡「${String(w.title || '')}」`);
    } else if (w.type === 'formula_lab') {
      const cv =
        w.currentValues && typeof w.currentValues === 'object'
          ? ` 当前参数=${JSON.stringify(w.currentValues).slice(0, 140)}`
          : '';
      notes.push(`公式探索器「${String(w.title || '')}」${cv}`);
    } else if (w.type === 'file_export') {
      notes.push(`已生成可下载文件「${String(w.filename || '')}」(${String(w.relPath || '')})`);
    } else if (w.type === 'openui-state' && w.state && typeof w.state === 'object') {
      const compact = JSON.stringify(w.state);
      if (compact && compact !== '{}') {
        notes.push(`交互组件 dataModel(${String(w.blockKey || 'ui')}): ${compact.slice(0, 260)}`);
      }
    }
  }
  if (notes.length === 0) return '';
  return `\n[界面组件状态 dataModel：${notes.join('；')}]`;
}

function extractInlinePocketUiWidgets(text: string): { cleanText: string; widgets: WidgetRecord[] } {
  const widgets: WidgetRecord[] = [];
  const regex = /```pocketui\s*([\s\S]*?)```/gi;
  const cleanText = text
    .replace(regex, (full, body) => {
      try {
        const parsed = JSON.parse(String(body).trim()) as Record<string, unknown>;
        const kind = String(parsed.kind || parsed.type || '');
        if (['comparison', 'steps', 'formula_lab', 'checklist', 'flashcards', 'quiz'].includes(kind)) {
          widgets.push({
            ...parsed,
            id: crypto.randomUUID(),
            type: kind,
          });
          return '';
        }
      } catch {
        // leave original block if malformed JSON
      }
      return full;
    })
    .trim();
  return { cleanText, widgets };
}

const TOOL_DRAFT_LABELS: Record<string, string> = {
  edit_uploaded_docx: '按原模板无损修改 Word 文档',
  inspect_uploaded_docx: '读取 Word 原模板段落结构',
  generate_document: '生成可下载文档',
  reverse_image_search: '以图搜图检索出处与相似图',
  fetch_webpage: '读取网页全文',
  present_quiz: '随堂测验卡',
  present_flashcards: '记忆闪卡组',
  present_mindmap: '交互式思维导图',
  present_checklist: '学习计划清单',
  present_interactive_ui: '原生交互组件',
  open_canvas: 'Canvas 学习笔记',
  present_artifact: '交互式沙盒演示',
  run_python: 'Python 计算脚本',
  vault_create_file: 'StudyVault 新笔记',
  vault_update_file: 'StudyVault 笔记修改',
};

interface ActiveRunEntry {
  assistantId: string;
  conversationId: string;
  startedAt: number;
  abortController: AbortController;
  explicitAbort: boolean;
  status: string;
  content: string;
  reasoning: string;
  reasoningMs: number;
  widgets: WidgetRecord[];
  citations: ResearchCitation[];
  done: boolean;
}

const activeRunsByConv = new Map<string, ActiveRunEntry>();
const activeRunsByAssistant = new Map<string, ActiveRunEntry>();

interface StagedImageInfo {
  id: string;
  filename: string;
  mimeType: string;
  absPath: string;
}

function isKnownTextOnlyModel(modelId: string): boolean {
  const m = (modelId || '').toLowerCase();
  return /^deepseek-(chat|reasoner|r1|v3|v4)(-|$)/.test(m) && !m.includes('vl') && !m.includes('vision');
}

function buildCoreMessages(
  chain: Array<{
    id?: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    reasoning_summary?: string | null;
    reasoning_summary_locked?: number;
    attachments_json?: string | null;
    widgets_json?: string | null;
    quote_text?: string | null;
    quotes_json?: string | null;
  }>,
  providerKind: ProviderKind,
  modelId: string,
  contextResetAfterId: string | null,
  contextLimit: number,
  contextSummary?: { text: string; untilId: string; turns: number } | null
): {
  coreMessages: CoreMessage[];
  extractedDocs: Array<{ filename: string; text: string }>;
  stagedInputs: StagedInputFile[];
  stagedImages: StagedImageInfo[];
  recentWidgetNotes: string[];
} {
  const nativePdf = providerSupportsNativePdf(providerKind);
  const nativeAudio = providerKind === 'google';
  const skipRawImageParts = isKnownTextOnlyModel(modelId);
  const rootDir = path.resolve(UPLOADS_DIR);

  // Respect "Clear Context Divider" (ignore everything up to and including contextResetAfterId)
  let sliced = chain;
  if (contextResetAfterId) {
    const idx = chain.findIndex((m) => m.id === contextResetAfterId);
    if (idx !== -1 && idx < chain.length - 1) {
      sliced = chain.slice(idx + 1);
    }
  }

  const coreMessages: CoreMessage[] = [];
  // Respect Checkpoint Context Summary (stable prefix for Prompt Caching!)
  if (contextSummary && contextSummary.text && contextSummary.untilId) {
    const sumIdx = sliced.findIndex((m) => m.id === contextSummary.untilId);
    if (sumIdx !== -1 && sumIdx < sliced.length - 1) {
      coreMessages.push({
        role: 'user',
        content: `【前情对话摘要（涵盖第 1~${contextSummary.turns || '早'} 轮，原始消息仍完整保存在客户端）】\n${contextSummary.text}`,
      });
      coreMessages.push({
        role: 'assistant',
        content: '已完整了解以上前情摘要与全部细节约束，我将基于此继续衔接后续对话。',
      });
      sliced = sliced.slice(sumIdx + 1);
    }
  }

  // Respect explicit context window message limit only if user manually configured one (0 = unlimited, cache-friendly!)
  if (contextLimit > 0 && sliced.length > contextLimit) {
    sliced = sliced.slice(-contextLimit);
  }

  const extractedDocs: Array<{ filename: string; text: string }> = [];
  const stagedInputs: StagedInputFile[] = [];
  const stagedImages: StagedImageInfo[] = [];
  const stagedNames = new Set<string>();
  const stagedImageIds = new Set<string>();
  const recentWidgetNotes: string[] = [];

  for (let i = 0; i < sliced.length; i++) {
    const msg = sliced[i];
    if (msg.role === 'assistant') {
      // CACHE-SAFE: Keep historical assistant turns 100% byte-immutable!
      // Any dynamic interactive widget states are collected separately and appended to the LATEST user message.
      if (i >= sliced.length - 8) {
        const widgetSummary = summarizeWidgetsForModel(msg.widgets_json);
        if (widgetSummary) recentWidgetNotes.push(widgetSummary.trim());
      }
      // Locked thought summary (state 1 = permanently included in chronological position; never mutates later!)
      const lockedThoughtPrefix =
        msg.reasoning_summary_locked === 1 && msg.reasoning_summary
          ? `[上轮思路：${msg.reasoning_summary}]\n\n`
          : '';
      const combined = `${lockedThoughtPrefix}${msg.content || ''}`.trim();
      if (combined) {
        coreMessages.push({ role: 'assistant', content: combined });
      }
      continue;
    }
    if (msg.role !== 'user') continue;

    let refs: AttachmentRef[] = [];
    if (msg.attachments_json) {
      try {
        refs = JSON.parse(msg.attachments_json) as AttachmentRef[];
      } catch {
        refs = [];
      }
    }

    const parts: Array<TextPart | ImagePart | FilePart> = [];
    const docTextBlocks: string[] = [];

    for (const ref of refs) {
      const att = db
        .prepare('SELECT * FROM attachments WHERE id = ?')
        .get(ref.id) as unknown as AttachmentRow | undefined;
      if (!att) continue;
      const fullPath = path.resolve(rootDir, path.basename(att.storage_path));
      if (!fullPath.startsWith(rootDir + path.sep) || !fs.existsSync(fullPath)) continue;

      if (!stagedNames.has(att.filename)) {
        stagedNames.add(att.filename);
        stagedInputs.push({ filename: att.filename, absPath: fullPath });
      }

      if (att.kind === 'image') {
        if (!stagedImageIds.has(att.id)) {
          stagedImageIds.add(att.id);
          stagedImages.push({
            id: att.id,
            filename: att.filename,
            mimeType: att.mime_type || 'image/jpeg',
            absPath: fullPath,
          });
        }
        if (skipRawImageParts) {
          docTextBlocks.push(
            `[用户上传图片附件：${att.filename} (attachmentId=${att.id}) — 当前模型为纯文本接口，可直接调用 reverse_image_search 工具以图搜图或按 region 坐标检索出处与相似图]`
          );
        } else {
          parts.push({
            type: 'image',
            image: fs.readFileSync(fullPath),
            mimeType: att.mime_type,
          });
        }
      } else if (att.kind === 'audio') {
        if (nativeAudio) {
          parts.push({
            type: 'file',
            data: fs.readFileSync(fullPath),
            mimeType: att.mime_type || 'audio/mpeg',
          });
        } else {
          docTextBlocks.push(
            `[音频附件：${att.filename} — 当前模型不支持原生音频直传，请提示用户切换至支持原生音频输入的模型以直接处理音频内容]`
          );
        }
      } else if (att.kind === 'pdf' && nativePdf) {
        parts.push({
          type: 'file',
          data: fs.readFileSync(fullPath),
          mimeType: 'application/pdf',
        });
        if (att.extracted_text) {
          extractedDocs.push({ filename: att.filename, text: att.extracted_text });
        }
      } else if (att.extracted_text) {
        extractedDocs.push({ filename: att.filename, text: att.extracted_text });
        docTextBlocks.push(`[附件文档：${att.filename}]\n${att.extracted_text}\n[附件结束]`);
      }
    }

    const textSections: string[] = [];
    if (docTextBlocks.length > 0) textSections.push(docTextBlocks.join('\n\n'));
    let parsedQuotes: MessageQuoteInput[] = [];
    if (msg.quotes_json) {
      try {
        const arr = JSON.parse(msg.quotes_json) as MessageQuoteInput[];
        if (Array.isArray(arr)) parsedQuotes = arr.filter((q) => q && String(q.text || '').trim());
      } catch {
        parsedQuotes = [];
      }
    }
    if (parsedQuotes.length === 1) {
      textSections.push(`> 引用原文：\n> ${parsedQuotes[0].text.trim().replace(/\n/g, '\n> ')}`);
    } else if (parsedQuotes.length > 1) {
      const multi = parsedQuotes
        .map((q, i) => `> 引用片段 ${i + 1}：\n> ${q.text.trim().replace(/\n/g, '\n> ')}`)
        .join('\n>\n');
      textSections.push(multi);
    } else if (msg.quote_text && msg.quote_text.trim()) {
      textSections.push(`> 针对以下片段追问：\n> ${msg.quote_text.trim().replace(/\n/g, '\n> ')}`);
    }
    if (msg.content.trim()) textSections.push(msg.content);

    const combinedText = textSections.join('\n\n') || '请帮我分析这些附件内容。';
    if (parts.length === 0) {
      coreMessages.push({ role: 'user', content: combinedText });
    } else {
      parts.push({ type: 'text', text: combinedText });
      coreMessages.push({ role: 'user', content: parts });
    }
  }

  return { coreMessages, extractedDocs, stagedInputs, stagedImages, recentWidgetNotes };
}

function isUnsupportedToolsError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('tool') ||
    msg.includes('function calling') ||
    msg.includes('function_call') ||
    msg.includes('does not support') ||
    msg.includes('not supported') ||
    msg.includes('unsupported parameter')
  );
}

export const chatRoutes = new Hono();

chatRoutes.post('/chat/abort', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    conversationId?: string | null;
    assistantId?: string | null;
  };
  let aborted = false;
  if (body.assistantId) {
    const run = activeRunsByAssistant.get(body.assistantId);
    if (run) {
      run.explicitAbort = true;
      run.abortController.abort();
      aborted = true;
    }
  }
  if (!aborted && body.conversationId) {
    const run = activeRunsByConv.get(body.conversationId);
    if (run) {
      run.explicitAbort = true;
      run.abortController.abort();
      aborted = true;
    }
  }
  return c.json({ ok: true, aborted });
});

chatRoutes.get('/chat/run-status/:conversationId', (c) => {
  const convId = c.req.param('conversationId');
  const run = activeRunsByConv.get(convId);
  if (!run || run.done) {
    return c.json({ active: false });
  }
  return c.json({
    active: true,
    assistantId: run.assistantId,
    status: run.status,
    content: run.content,
    reasoning: run.reasoning,
    reasoningMs: run.reasoningMs,
    widgets: run.widgets,
    citations: run.citations,
    startedAt: run.startedAt,
  });
});

chatRoutes.post('/chat', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    conversationId?: string | null;
    projectId?: string | null;
    mode?: 'send' | 'edit' | 'regenerate' | 'deepen';
    content?: string;
    quoteText?: string | null;
    quotes?: Array<{
      id?: string;
      text: string;
      sourceMessageId?: string | null;
      sourceRole?: 'user' | 'assistant' | null;
    }>;
    refs?: Array<{
      id?: string;
      kind: 'conversation' | 'vault_file' | 'message';
      targetId: string;
      label: string;
      subtitle?: string;
    }>;
    attachmentIds?: string[];
    parentId?: string | null;
    editMessageId?: string | null;
    deepenFromMessageId?: string | null;
    providerId?: string | null;
    modelId?: string | null;
    studyMode?: boolean;
    presetId?: string | null;
    webSearch?: boolean;
    deepResearch?: boolean;
    groundedMode?: boolean;
    thinkingEffort?: ThinkingEffort;
    multiThinkMode?: MultiThinkMode;
    verifyMode?: VerifyMode;
    thoughtSummaryEnabled?: boolean;
    temperaturePreset?: TempPreset;
    enableTools?: boolean;
    enableRichUi?: boolean;
    uiStateHint?: Record<string, unknown>;
    contextLimit?: number;
    temporary?: boolean;
    temporaryHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
  };

  const mode = body.mode || 'send';
  const content = String(body.content || '');
  const normalizedQuotes: MessageQuoteInput[] = Array.isArray(body.quotes)
    ? body.quotes
        .filter((q) => q && String(q.text || '').trim())
        .slice(0, 8)
        .map((q) => ({
          id: q.id || crypto.randomUUID(),
          text: String(q.text).trim().slice(0, 2000),
          sourceMessageId: q.sourceMessageId || null,
          sourceRole: q.sourceRole || null,
        }))
    : body.quoteText && String(body.quoteText).trim()
      ? [
          {
            id: crypto.randomUUID(),
            text: String(body.quoteText).trim().slice(0, 2000),
            sourceMessageId: null,
            sourceRole: null,
          },
        ]
      : [];
  const quoteText =
    normalizedQuotes.length > 0
      ? normalizedQuotes.map((q) => q.text).join('\n---\n')
      : body.quoteText
        ? String(body.quoteText)
        : null;
  const quotesJson = normalizedQuotes.length > 0 ? JSON.stringify(normalizedQuotes) : null;

  const normalizedRefs: ContextRefInput[] = Array.isArray(body.refs)
    ? body.refs
        .filter(
          (r) =>
            r &&
            ['conversation', 'vault_file', 'message'].includes(r.kind) &&
            String(r.targetId || '').trim()
        )
        .slice(0, 8)
        .map((r) => ({
          id: r.id || `${r.kind}:${r.targetId}`,
          kind: r.kind,
          targetId: String(r.targetId).trim(),
          label: String(r.label || r.targetId).trim().slice(0, 80),
          subtitle: r.subtitle ? String(r.subtitle).slice(0, 120) : undefined,
        }))
    : [];
  const refsJson = normalizedRefs.length > 0 ? JSON.stringify(normalizedRefs) : null;

  const isTemporary = Boolean(body.temporary);
  const thinkingEffort: ThinkingEffort = body.thinkingEffort || 'auto';
  const multiThinkMode: MultiThinkMode =
    body.multiThinkMode && ['off', 'auto', 'x2', 'x3'].includes(body.multiThinkMode)
      ? body.multiThinkMode
      : 'off';
  const verifyMode: VerifyMode =
    body.verifyMode && ['off', 'compute', 'council'].includes(body.verifyMode)
      ? body.verifyMode
      : 'off';
  const thoughtSummaryEnabled =
    body.thoughtSummaryEnabled !== undefined
      ? Boolean(body.thoughtSummaryEnabled)
      : (getMeta('thought_summary_enabled') ?? '1') === '1';
  const enableTools = body.enableTools !== false;
  const enableRichUi = body.enableRichUi !== false;
  const uiStateHint =
    body.uiStateHint && typeof body.uiStateHint === 'object' ? body.uiStateHint : null;
  // Default 0 (unlimited) so rolling head-trimming never silently busts prompt cache!
  const contextLimit =
    typeof body.contextLimit === 'number' && body.contextLimit >= 0 ? body.contextLimit : 0;

  const providerId = body.providerId || getMeta('default_provider_id');
  const modelId = body.modelId || getMeta('default_model_id');
  if (!providerId || !modelId) {
    return c.json({ error: '请先在设置中添加并选择一个模型供应商' }, 400);
  }

  const provider = db
    .prepare('SELECT * FROM providers WHERE id = ? AND enabled = 1')
    .get(providerId) as unknown as ProviderRow | undefined;
  if (!provider) return c.json({ error: '所选模型供应商不存在或已禁用' }, 400);

  const attachmentRefs: AttachmentRef[] = [];
  if (Array.isArray(body.attachmentIds) && body.attachmentIds.length > 0) {
    for (const attId of body.attachmentIds) {
      const att = db
        .prepare('SELECT * FROM attachments WHERE id = ?')
        .get(attId) as unknown as AttachmentRow | undefined;
      if (att) {
        attachmentRefs.push({
          id: att.id,
          filename: att.filename,
          mimeType: att.mime_type,
          sizeBytes: att.size_bytes,
          kind: att.kind,
          url: `/api/attachments/${att.id}`,
        });
      }
    }
  }

  const now = Date.now();
  let conv: ConversationRow | undefined;
  let isFirstTurnOfNewConv = false;
  let userMessageRow: MessageRow | null = null;
  let assistantParentId: string | null = null;
  let deepenDraftContent = '';
  const assistantId = crypto.randomUUID();
  const assistantCreatedAt = now + 1;

  if (!isTemporary) {
    if (body.conversationId) {
      conv = db
        .prepare('SELECT * FROM conversations WHERE id = ?')
        .get(body.conversationId) as unknown as ConversationRow | undefined;
    }

    if (!conv) {
      isFirstTurnOfNewConv = true;
      const convId = crypto.randomUUID();
      const initialTitle = deriveTitle(content, attachmentRefs);
      db.prepare(
        `INSERT INTO conversations
          (id, title, project_id, pinned, archived, provider_id, model_id, study_mode, preset_id, system_prompt, active_leaf_id, context_reset_after_id, unread, created_at, updated_at)
         VALUES (?, ?, ?, 0, 0, ?, ?, ?, ?, NULL, NULL, NULL, 0, ?, ?)`
      ).run(
        convId,
        initialTitle,
        body.projectId || null,
        provider.id,
        modelId,
        body.studyMode ? 1 : 0,
        body.presetId || null,
        now,
        now
      );
      conv = db
        .prepare('SELECT * FROM conversations WHERE id = ?')
        .get(convId) as unknown as ConversationRow;
    } else {
      const nextStudyMode =
        body.studyMode !== undefined ? (body.studyMode ? 1 : 0) : conv.study_mode;
      const nextPreset = body.presetId !== undefined ? body.presetId : conv.preset_id;
      const nextTitle =
        conv.title === '新对话' && mode === 'send'
          ? deriveTitle(content, attachmentRefs)
          : conv.title;
      db.prepare(
        `UPDATE conversations
         SET title = ?, provider_id = ?, model_id = ?, study_mode = ?, preset_id = ?, updated_at = ?
         WHERE id = ?`
      ).run(nextTitle, provider.id, modelId, nextStudyMode, nextPreset, now, conv.id);
      conv = db
        .prepare('SELECT * FROM conversations WHERE id = ?')
        .get(conv.id) as unknown as ConversationRow;
    }

    if (mode === 'deepen') {
      const srcId = body.deepenFromMessageId;
      if (!srcId) return c.json({ error: '再深想缺少目标回复消息 ID' }, 400);
      const origAssistant = db
        .prepare('SELECT * FROM messages WHERE id = ? AND conversation_id = ?')
        .get(srcId, conv.id) as unknown as MessageRow | undefined;
      if (!origAssistant || origAssistant.role !== 'assistant' || !origAssistant.parent_id) {
        return c.json({ error: '找不到可继续深想的 AI 回复' }, 404);
      }
      const parentMsg = db
        .prepare('SELECT * FROM messages WHERE id = ? AND conversation_id = ?')
        .get(origAssistant.parent_id, conv.id) as unknown as MessageRow | undefined;
      if (!parentMsg || parentMsg.role !== 'user') {
        return c.json({ error: '找不到对应的用户提问消息' }, 404);
      }
      userMessageRow = parentMsg;
      assistantParentId = parentMsg.id;
      deepenDraftContent = origAssistant.content || '';
    } else if (mode === 'regenerate') {
      const targetParentId = body.parentId;
      if (!targetParentId) return c.json({ error: '重新生成缺少目标用户消息 ID' }, 400);
      const parentMsg = db
        .prepare('SELECT * FROM messages WHERE id = ? AND conversation_id = ?')
        .get(targetParentId, conv.id) as unknown as MessageRow | undefined;
      if (!parentMsg || parentMsg.role !== 'user') {
        return c.json({ error: '找不到对应的用户消息' }, 404);
      }
      userMessageRow = parentMsg;
      assistantParentId = parentMsg.id;
    } else if (mode === 'edit') {
      if (!body.editMessageId) return c.json({ error: '编辑消息缺少源消息 ID' }, 400);
      const origMsg = db
        .prepare('SELECT * FROM messages WHERE id = ? AND conversation_id = ?')
        .get(body.editMessageId, conv.id) as unknown as MessageRow | undefined;
      if (!origMsg || origMsg.role !== 'user') {
        return c.json({ error: '只能编辑用户消息' }, 400);
      }
      if (!content.trim() && attachmentRefs.length === 0 && !origMsg.attachments_json) {
        return c.json({ error: '消息内容不能为空' }, 400);
      }
      const newUserId = crypto.randomUUID();
      const attachmentsJson =
        attachmentRefs.length > 0 ? JSON.stringify(attachmentRefs) : origMsg.attachments_json;
      db.prepare(
        `INSERT INTO messages
          (id, conversation_id, parent_id, role, content, attachments_json, quote_text, quotes_json, refs_json, created_at)
         VALUES (?, ?, ?, 'user', ?, ?, ?, ?, ?, ?)`
      ).run(
        newUserId,
        conv.id,
        origMsg.parent_id,
        content,
        attachmentsJson,
        origMsg.quote_text,
        origMsg.quotes_json || null,
        origMsg.refs_json || null,
        now
      );
      upsertMessageFts(newUserId, conv.id, content);
      userMessageRow = db
        .prepare('SELECT * FROM messages WHERE id = ?')
        .get(newUserId) as unknown as MessageRow;
      assistantParentId = newUserId;
    } else {
      if (!content.trim() && attachmentRefs.length === 0) {
        return c.json({ error: '请输入消息或添加附件' }, 400);
      }
      const parentId = body.parentId !== undefined ? body.parentId : conv.active_leaf_id;
      const newUserId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO messages
          (id, conversation_id, parent_id, role, content, attachments_json, quote_text, quotes_json, refs_json, created_at)
         VALUES (?, ?, ?, 'user', ?, ?, ?, ?, ?, ?)`
      ).run(
        newUserId,
        conv.id,
        parentId || null,
        content,
        attachmentRefs.length > 0 ? JSON.stringify(attachmentRefs) : null,
        quoteText,
        quotesJson,
        refsJson,
        now
      );
      upsertMessageFts(newUserId, conv.id, content);
      userMessageRow = db
        .prepare('SELECT * FROM messages WHERE id = ?')
        .get(newUserId) as unknown as MessageRow;
      assistantParentId = newUserId;
    }

    db.prepare(
      `INSERT INTO messages
        (id, conversation_id, parent_id, role, content, reasoning, reasoning_ms, widgets_json, citations_json, provider_id, model_id, created_at)
       VALUES (?, ?, ?, 'assistant', '', '', 0, '[]', '[]', ?, ?, ?)`
    ).run(assistantId, conv.id, assistantParentId, provider.id, modelId, assistantCreatedAt);

    db.prepare('UPDATE conversations SET active_leaf_id = ?, updated_at = ? WHERE id = ?').run(
      assistantId,
      assistantCreatedAt,
      conv.id
    );
  } else if (!content.trim() && attachmentRefs.length === 0) {
    return c.json({ error: '请输入消息或添加附件' }, 400);
  }

  const effectiveProjectId = conv?.project_id || body.projectId || null;
  const project = effectiveProjectId
    ? (db
        .prepare('SELECT * FROM projects WHERE id = ?')
        .get(effectiveProjectId) as unknown as ProjectRow | undefined)
    : undefined;

  // Await any just-finishing thought summary on the previous turn (up to 1.8s), then atomically
  // lock every historical assistant message's summary state (1 = include, 2 = exclude) so future
  // turns NEVER mutate historical prefix bytes (100% prompt-cache safe!).
  if (!isTemporary && conv && assistantParentId) {
    const initialChain = getActiveChain(getConversationMessages(conv.id), assistantParentId);
    const unlockedAssistants = initialChain.filter(
      (m) => m.role === 'assistant' && (!m.reasoning_summary_locked || m.reasoning_summary_locked === 0)
    );
    if (unlockedAssistants.length > 0) {
      const newestUnlocked = unlockedAssistants[unlockedAssistants.length - 1];
      await awaitPendingThoughtSummary(newestUnlocked.id, 1800);
      const refreshedChain = getActiveChain(getConversationMessages(conv.id), assistantParentId);
      const lockStmt = db.prepare(
        'UPDATE messages SET reasoning_summary_locked = ? WHERE id = ? AND reasoning_summary_locked = 0'
      );
      for (const m of refreshedChain) {
        if (m.role !== 'assistant' || m.reasoning_summary_locked !== 0) continue;
        const nextLock = thoughtSummaryEnabled && m.reasoning_summary ? 1 : 2;
        lockStmt.run(nextLock, m.id);
      }
    }
  }

  const chainRows = isTemporary
    ? [
        ...(body.temporaryHistory || []).map((m, i) => ({
          id: `temp-${i}`,
          role: m.role,
          content: m.content,
          reasoning_summary: null,
          reasoning_summary_locked: 0,
          attachments_json: null,
          widgets_json: null,
          quote_text: null,
        })),
        {
          id: 'temp-cur',
          role: 'user' as const,
          content,
          reasoning_summary: null,
          reasoning_summary_locked: 0,
          attachments_json: attachmentRefs.length > 0 ? JSON.stringify(attachmentRefs) : null,
          widgets_json: null,
          quote_text: quoteText,
          quotes_json: quotesJson,
        },
      ]
    : getActiveChain(getConversationMessages(conv!.id), assistantParentId);

  const buildActiveContextPayload = (activeConv?: ConversationRow) => {
    const summaryCfg =
      activeConv?.context_summary && activeConv?.context_summary_until_id
        ? {
            text: activeConv.context_summary,
            untilId: activeConv.context_summary_until_id,
            turns: activeConv.context_summary_turns || 0,
          }
        : null;
    return buildCoreMessages(
      chainRows,
      provider.kind,
      modelId,
      activeConv?.context_reset_after_id || null,
      contextLimit,
      summaryCfg
    );
  };

  let { coreMessages, extractedDocs, stagedInputs, stagedImages, recentWidgetNotes } =
    buildActiveContextPayload(conv);
  const latestUserText =
    chainRows
      .slice()
      .reverse()
      .find((m) => m.role === 'user')?.content || content;

  const useGrounded = Boolean(body.groundedMode || project?.grounded_mode);
  const initialCitations: ResearchCitation[] = [];
  let groundedPromptBlock = '';
  if (useGrounded && (project || extractedDocs.length > 0)) {
    const chunks = await buildGroundedChunks(
      latestUserText,
      project?.vault_subpath || null,
      extractedDocs
    );
    if (chunks.length > 0) {
      for (const ch of chunks) {
        initialCitations.push({
          index: ch.index,
          title: path.basename(ch.source),
          source: ch.source,
          excerpt: ch.excerpt,
          pageNum: ch.pageNum,
          sectionTitle: ch.sectionTitle,
          highlightText: ch.highlightText,
        });
      }
      groundedPromptBlock =
        `\n\n【严格溯源参考资料】优先基于以下片段作答并用 [1][2] 标注出处；未提及请直说。\n` +
        chunks
          .map(
            (c) =>
              `[${c.index}] ${c.source}${c.pageNum ? ` (P.${c.pageNum})` : ''}\n${c.excerpt}`
          )
          .join('\n\n');
    }
  }

  let memoryPromptBlock = '';
  const memoryEnabled = !isTemporary && (getMeta('memory_enabled') ?? '1') === '1';
  if (memoryEnabled) {
    // Deterministic ordering (created_at ASC, id ASC) keeps system prefix byte-identical for prompt caching!
    const memRows = effectiveProjectId
      ? (db
          .prepare(
            `SELECT * FROM memories WHERE scope = 'global' OR project_id = ? ORDER BY created_at ASC, id ASC LIMIT 20`
          )
          .all(effectiveProjectId) as unknown as MemoryRow[])
      : (db
          .prepare(
            `SELECT * FROM memories WHERE scope = 'global' ORDER BY created_at ASC, id ASC LIMIT 18`
          )
          .all() as unknown as MemoryRow[]);
    if (memRows.length > 0) {
      memoryPromptBlock =
        `【长期记忆】\n` +
        memRows
          .map((m) => `- (${m.scope === 'project' ? '本学科' : '全局'}) ${m.content}`)
          .join('\n');
    }
  }

  const uploadedDocxFiles = stagedInputs.filter((f) => f.filename.toLowerCase().endsWith('.docx'));
  const hasUrlInPrompt = /https?:\/\/[^\s<>"']+/i.test(latestUserText);
  const hasVisualSearchIntent =
    stagedImages.length > 0 ||
    /以图搜图|搜同款|找原图|图片来源|图片出处|识图|框选区域|reverse.?image|region.*x_min/i.test(
      latestUserText
    );
  const hasDocExportIntent =
    attachmentRefs.length > 0 ||
    (uploadedDocxFiles.length > 0 &&
      /修改|润色|优化|改写|纠错|格式|模板|保留|重出|重新|导出|直出|docx|word/i.test(latestUserText)) ||
    (extractedDocs.length > 0 &&
      /\.(docx|xlsx|pptx|pdf|csv)\b|导出|生成.*?(word|docx|excel|xlsx|ppt|pptx|pdf|表格|文档|报告)|直出|另存|转成/i.test(
        latestUserText
      )) ||
    /\.(docx|xlsx|pptx|pdf|csv)\b|生成.*?(word|docx|excel|xlsx|ppt|pptx|pdf|表格|报告)|导出为?\s*(word|docx|excel|xlsx|ppt|pptx|pdf|csv)/i.test(
      latestUserText
    );
  const autoWokeDocTools = !enableTools && hasDocExportIntent;
  const pythonAutoRunExports = (getMeta('python_auto_run_exports') ?? '0') === '1';

  // Ensure even previously-uploaded .docx files (uploaded before v0.6.1) expose live [P0]..[Pn] template indices!
  let docxTemplateMapBlock = '';
  if (uploadedDocxFiles.length > 0 && (enableTools || autoWokeDocTools)) {
    const latestDocx = uploadedDocxFiles[uploadedDocxFiles.length - 1];
    const alreadyHasMap = extractedDocs.some(
      (d) => d.filename === latestDocx.filename && d.text.includes('[DOCX 原模板段落索引')
    );
    if (!alreadyHasMap) {
      try {
        const info = await inspectDocxStructure(fs.readFileSync(latestDocx.absPath));
        if (info.formattedMap) {
          docxTemplateMapBlock = `\n\n【已上传 Word 原模板结构：${latestDocx.filename}】\n${info.formattedMap.slice(0, 18_000)}`;
        }
      } catch {
        // non-fatal
      }
    }
  }

  // CACHE-OPTIMIZED SYSTEM PROMPT: 100% static across turns!
  // All per-turn dynamic notes (staged file list, docx map, grounded chunks, live widget states, uiStateHint)
  // are attached to the LATEST user message so upstream prefix caches hit 85%~95% across turns!
  const systemParts: string[] = [];
  const presetText = resolvePresetPrompt(conv?.preset_id || body.presetId);
  const basePrompt =
    conv?.system_prompt || presetText || getMeta('default_system_prompt') || '';
  if (basePrompt.trim()) systemParts.push(basePrompt.trim());
  if (enableRichUi) {
    systemParts.push(POCKET_UI_SYSTEM_PROMPT);
  }
  if (conv?.study_mode || body.studyMode) systemParts.push(DEFAULT_STUDY_MODE_PROMPT);
  if (project) {
    systemParts.push(
      `当前学科空间「${project.name}」，目录 \`${project.vault_subpath}/\`。${project.system_prompt || ''}`
    );
  }
  if (enableTools || autoWokeDocTools) {
    systemParts.push(
      `可用工具（按需调用，勿滥用）：
1. **文件直出（免审批直出下载卡片）**：
   - 修改用户已上传的 Word(\`.docx\`) 原模板：必须优先调用 \`edit_uploaded_docx\` 在原模板上无损改写（100% 保留标题、表头填表横线、字体下划线、页边距与表格），禁止用 \`generate_document\` 重建覆盖原模板（除非用户明确说不要原模板）；正文按 \`[P编号]\` 用 \`replace_paragraph\` / \`delete_paragraph\` 改写，未要求改动的封面信息行保持不动。
   - 新建文档或导出其他格式（\`.docx\` / \`.xlsx\` / \`.pptx\` / \`.csv\` / \`pdf_html\`）：调用 \`generate_document\` 直接落盘并弹出下载卡片，绝不要推脱“不能输出二进制文件”。
2. StudyVault 笔记读写改搜（新建自动落盘，改删需审批）、Canvas 长笔记精修、随堂判分测验 present_quiz、Anki 闪卡 present_flashcards、持久化清单 present_checklist、Python ${pythonAutoRunExports ? 'Exports 沙盒直跑' : '审批执行'}、记忆保存。
3. 联网与图文检索：调用 \`web_search\` 或 \`fetch_webpage\` 后，请在正文对应论断旁用 \`[1]\` \`[2]\` 标注来源编号，客户端会自动渲染为可点击直达原网页的徽章。当回答需要真实图片、实景、原理图、人物/历史影像或视觉对比时，调用 \`search_images\` 获取真实中转图片 URL（严禁凭空编造外部图片链接），再放入 \`openui\` 的 \`MediaGallery\` / \`Timeline\` / \`BentoGrid\` 或正文图块中整洁排版展示。当用户需要以图搜图、找原图出处、搜同款或框选图片局部区域检索时，调用 \`reverse_image_search\`（支持传入已上传图片 \`attachmentId\` / \`filename\` 或公开 \`imageUrl\`，并支持 \`region: {x_min,y_min,x_max,y_max}\` 局部裁剪检索）。
提示：常规函数曲线/参数滑块/对比表/算法步进/结构图/多语种卡片优先直接在正文输出 \`\`\`openui 块（单轮直出、流式渲染更顺畅）。最新提问末尾附带的「[界面组件状态 dataModel：...]」是用户在客户端调参、勾选或作答后的最新真实状态，请直接读取并据此回答。`
    );
  } else if (body.webSearch || hasUrlInPrompt || hasVisualSearchIntent) {
    systemParts.push(
      `联网与图文检索规范：调用 web_search / fetch_webpage / reverse_image_search 获取资料后，请在正文对应论断旁用 \`[1]\` \`[2]\` 标注来源编号，客户端会自动渲染为可点击直达原网页的链接徽章。当回答适合配真实图片或图文混排时，调用 search_images 或 reverse_image_search 获取真实可用的中转图片 URL（绝不编造图片链接），并在 openui 的 MediaGallery / Timeline / BentoGrid 或 Markdown 图块中整洁呈现。`
    );
  }
  if (memoryPromptBlock) systemParts.push(memoryPromptBlock);
  const systemPrompt = systemParts.join('\n\n');

  const volatileUserBlocks: string[] = [];
  if (stagedImages.length > 0) {
    volatileUserBlocks.push(
      `[本对话已上传图片附件（全模型均可调用 reverse_image_search 以图搜图或按 region 局部框选检索）：${stagedImages
        .map((im) => `${im.filename} (attachmentId=${im.id})`)
        .join('、')}]`
    );
  }
  if ((enableTools || autoWokeDocTools) && stagedInputs.length > 0) {
    volatileUserBlocks.push(
      `[当前对话已上传附件（Python 沙盒内可通过 \`os.environ["POCKETGPT_INPUTS_DIR"]\` 或 \`_inputs/<文件名>\` 读取）：${stagedInputs.map((f) => f.filename).join('、')}]`
    );
  }
  if (docxTemplateMapBlock) volatileUserBlocks.push(docxTemplateMapBlock.trim());
  if (recentWidgetNotes.length > 0) volatileUserBlocks.push(recentWidgetNotes.join('\n'));
  if (uiStateHint && Object.keys(uiStateHint).length > 0) {
    volatileUserBlocks.push(
      `[用户触发交互组件动作时的实时 dataModel 状态：${JSON.stringify(uiStateHint).slice(0, 500)}]`
    );
  }
  if (groundedPromptBlock) volatileUserBlocks.push(groundedPromptBlock.trim());

  // Resolve explicit `@` context references (vault files / historical conversations / turns)
  if (normalizedRefs.length > 0) {
    for (const ref of normalizedRefs) {
      if (ref.kind === 'vault_file') {
        try {
          const { searchTextbookChunks } = await import('../textbook-index.js');
          const hits = await searchTextbookChunks({
            query: latestUserText,
            relPath: ref.targetId,
            limit: 5,
          });
          if (hits.length > 0) {
            const blocks: string[] = [];
            for (const h of hits) {
              const nextIdx = initialCitations.length + 1;
              initialCitations.push({
                index: nextIdx,
                title: h.filename,
                source: h.relPath,
                excerpt: h.excerpt.slice(0, 420),
                pageNum: h.pageNum,
                sectionTitle: h.sectionTitle || undefined,
                highlightText: h.highlightText,
              });
              blocks.push(
                `[${nextIdx}] ${h.relPath} (P.${h.pageNum}${h.sectionTitle ? ` · ${h.sectionTitle}` : ''})\n${h.excerpt}`
              );
            }
            volatileUserBlocks.push(
              `【@工作区教材/资料引用：${ref.targetId}（请在引用处标注对应 [编号]）】\n${blocks.join('\n\n')}\n[资料结束]`
            );
          } else {
            const vf = await readVaultFileText(ref.targetId);
            const excerpt = selectRelevantExcerpt(vf.content, latestUserText, 8500);
            const nextIdx = initialCitations.length + 1;
            initialCitations.push({
              index: nextIdx,
              title: path.basename(vf.path),
              source: vf.path,
              excerpt: excerpt.slice(0, 380),
            });
            volatileUserBlocks.push(
              `【@工作区资料引用 [${nextIdx}]：${vf.path}】\n${excerpt}\n[资料结束]`
            );
          }
        } catch {
          // non-fatal
        }
      } else if (ref.kind === 'conversation') {
        try {
          const refConv = db
            .prepare('SELECT * FROM conversations WHERE id = ?')
            .get(ref.targetId) as unknown as ConversationRow | undefined;
          if (refConv) {
            const refChain = getActiveChain(
              getConversationMessages(refConv.id),
              refConv.active_leaf_id
            );
            const parts: string[] = [];
            if (refConv.context_summary) {
              parts.push(`前情摘要：${refConv.context_summary}`);
            }
            const tail = refChain.slice(-6);
            for (const tm of tail) {
              const roleLabel = tm.role === 'user' ? '用户' : 'AI';
              parts.push(`${roleLabel}：${(tm.content || '').slice(0, 900)}`);
            }
            const joined = parts.join('\n\n').slice(0, 4500);
            if (joined) {
              volatileUserBlocks.push(
                `【@跨对话引用 · 《${refConv.title}》】\n${joined}\n[跨对话引用结束]`
              );
            }
          }
        } catch {
          // non-fatal
        }
      } else if (ref.kind === 'message' && conv) {
        try {
          const refMsg = db
            .prepare('SELECT * FROM messages WHERE id = ? AND conversation_id = ?')
            .get(ref.targetId, conv.id) as unknown as MessageRow | undefined;
          if (refMsg) {
            const roleLabel = refMsg.role === 'user' ? '我' : 'AI';
            volatileUserBlocks.push(
              `【@历史轮次引用（${ref.label} · ${roleLabel}）】\n${(refMsg.content || '').slice(0, 3000)}\n[轮次引用结束]`
            );
          }
        } catch {
          // non-fatal
        }
      }
    }
  }

  appendVolatileBlocksToLastUser(coreMessages, volatileUserBlocks);

  const proxyUrl = getMeta('proxy_url');
  const convIdForStorage = isTemporary ? `temp-${crypto.randomUUID()}` : conv!.id;

  return streamSSE(c, async (stream) => {
    const abortController = new AbortController();
    let clientDisconnected = false;

    const runEntry: ActiveRunEntry = {
      assistantId,
      conversationId: convIdForStorage,
      startedAt: Date.now(),
      abortController,
      explicitAbort: false,
      status: '',
      content: '',
      reasoning: '',
      reasoningMs: 0,
      widgets: [],
      citations: [...initialCitations],
      done: false,
    };

    if (!isTemporary && conv) {
      activeRunsByConv.set(conv.id, runEntry);
      activeRunsByAssistant.set(assistantId, runEntry);
    }

    // Safety cap: even if mobile WebView disconnects in background, never leak a runaway stream > 5 min
    const safetyTimer = setTimeout(() => {
      if (!runEntry.done) abortController.abort();
    }, 5 * 60 * 1000);

    stream.onAbort(() => {
      clientDisconnected = true;
      // Temporary chats or explicit Stop abort immediately; persisted chats keep finishing in background
      // so switching away on a mobile WebView or browser never truncates a reply!
      if (isTemporary || runEntry.explicitAbort) {
        abortController.abort();
      }
    });

    const safeWriteSSE = async (payload: { event: string; data: string }) => {
      if (clientDisconnected) return;
      try {
        await stream.writeSSE(payload);
      } catch {
        clientDisconnected = true;
      }
    };

    const tempUserId = crypto.randomUUID();
    await safeWriteSSE({
      event: 'meta',
      data: JSON.stringify({
        conversationId: conv?.id || null,
        title: conv?.title || '临时对话',
        temporary: isTemporary,
        userMessage: isTemporary
          ? {
              id: tempUserId,
              conversationId: 'temp',
              parentId: null,
              role: 'user',
              content,
              reasoning: '',
              reasoningMs: 0,
              attachments: attachmentRefs,
              widgets: [],
              citations: [],
              quoteText,
              quotes: normalizedQuotes,
              refs: normalizedRefs,
              providerId: null,
              modelId: null,
              createdAt: now,
            }
          : userMessageRow
            ? {
                id: userMessageRow.id,
                conversationId: userMessageRow.conversation_id,
                parentId: userMessageRow.parent_id,
                role: userMessageRow.role,
                content: userMessageRow.content,
                reasoning: '',
                reasoningMs: 0,
                attachments: userMessageRow.attachments_json
                  ? JSON.parse(userMessageRow.attachments_json)
                  : [],
                widgets: [],
                citations: [],
                quoteText: userMessageRow.quote_text,
                quotes: userMessageRow.quotes_json
                  ? JSON.parse(userMessageRow.quotes_json)
                  : normalizedQuotes,
                refs: userMessageRow.refs_json
                  ? JSON.parse(userMessageRow.refs_json)
                  : normalizedRefs,
                providerId: null,
                modelId: null,
                createdAt: userMessageRow.created_at,
              }
            : null,
        assistantMessage: {
          id: assistantId,
          conversationId: conv?.id || 'temp',
          parentId: isTemporary ? tempUserId : assistantParentId,
          role: 'assistant',
          content: '',
          reasoning: '',
          reasoningMs: 0,
          attachments: [],
          widgets: [],
          citations: initialCitations,
          quoteText: null,
          providerId: provider.id,
          modelId,
          createdAt: assistantCreatedAt,
        },
      }),
    });

    const collectedWidgets: WidgetRecord[] = [];
    const collectedCitations: ResearchCitation[] = [...initialCitations];
    let passWidgetBuffer: WidgetRecord[] | null = null;
    let passExecutedSideEffectNotes: string[] = [];

    if (initialCitations.length > 0) {
      await safeWriteSSE({
        event: 'citations',
        data: JSON.stringify({ citations: collectedCitations }),
      });
    }

    const pushWidget = async (widget: WidgetRecord) => {
      // During Pass 1 draft of `auto` mode, buffer pure display widgets so Pass 2 won't duplicate them,
      // while side-effect widgets (file_export / vault-file / approval / image) emit & record immediately.
      const isSideEffect =
        widget.type === 'file_export' ||
        widget.type === 'approval' ||
        widget.type === 'vault-file' ||
        widget.type === 'image';
      if (passWidgetBuffer && !isSideEffect) {
        passWidgetBuffer.push(widget);
        return;
      }
      if (passWidgetBuffer && isSideEffect) {
        if (widget.type === 'file_export') {
          passExecutedSideEffectNotes.push(`已生成文件「${String(widget.filename || '')}」`);
        } else if (widget.type === 'approval') {
          passExecutedSideEffectNotes.push(`已提交审批「${String(widget.summary || '')}」`);
        } else if (widget.type === 'vault-file') {
          passExecutedSideEffectNotes.push(`已写入笔记「${String(widget.path || '')}」`);
        }
      }
      collectedWidgets.push(widget);
      runEntry.widgets = [...collectedWidgets];
      await safeWriteSSE({ event: 'widget', data: JSON.stringify({ widget }) });
    };

    const pushStatus = async (status: string) => {
      runEntry.status = status;
      await safeWriteSSE({ event: 'status', data: JSON.stringify({ status }) });
    };

    if (autoWokeDocTools) {
      await pushStatus('检测到附件或文档导出需求，已为本轮自动启用文档直出工具');
    }

    // Optional automatic context checkpoint when active context crosses user-configured token threshold
    if (!isTemporary && conv && !body.deepResearch && mode !== 'deepen') {
      const autoThreshold = Number(getMeta('context_auto_summarize_tokens') || '0') || 0;
      if (autoThreshold > 0) {
        const ctxInfo = estimateActiveContextInfo(conv, chainRows as MessageRow[]);
        const keepRecent = Math.max(
          2,
          Math.min(20, Number(getMeta('context_keep_recent_turns') || '6') || 6)
        );
        if (
          ctxInfo.estimatedActiveTokens >= autoThreshold &&
          ctxInfo.activeVerbatimTurns >= keepRecent + 2
        ) {
          await pushStatus(
            `上下文已达约 ${Math.round(ctxInfo.estimatedActiveTokens / 1000)}k tok，正在自动整理较早轮次为前情摘要（保留最近 ${keepRecent} 轮原文）...`
          );
          try {
            const sumRes = await summarizeConversationContext({
              conv,
              keepRecentTurns: keepRecent,
              fallbackProvider: provider,
              fallbackModelId: modelId,
              proxyUrl,
            });
            if (sumRes.ok) {
              conv = sumRes.conversation;
              const rebuilt = buildActiveContextPayload(conv);
              coreMessages = rebuilt.coreMessages;
              appendVolatileBlocksToLastUser(coreMessages, volatileUserBlocks);
              await safeWriteSSE({
                event: 'context_updated',
                data: JSON.stringify({ conversation: serializeConversation(conv) }),
              });
            }
          } catch {
            // Non-fatal: fall through with existing context
          }
        }
      }
    }

    let fullText = '';
    let fullReasoning = '';
    let reasoningStartAt: number | null = null;
    let reasoningMs = 0;
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let costCny = 0;
    let costDetail: CostBreakdown | null = null;
    let deepThinkMeta: DeepThinkMeta | null = null;
    let verifyMeta: VerifyMeta | null = null;
    let stepsCount = 0;
    let actualToolsUsed = false;
    let toolSchemaTokensEst = 0;
    let failed = false;
    const cacheTelemetry = createCacheTelemetry();
    const cacheKey = !isTemporary && conv ? `pgpt-${conv.id}` : undefined;

    try {
      if (body.deepResearch) {
        const dr = await runDeepResearch({
          query: latestUserText,
          provider,
          modelId,
          abortSignal: abortController.signal,
          onStatus: pushStatus,
          onReasoning: async (delta, ms) => {
            fullReasoning += delta;
            reasoningMs = ms;
            runEntry.reasoning = fullReasoning;
            runEntry.reasoningMs = ms;
            await safeWriteSSE({
              event: 'reasoning',
              data: JSON.stringify({ delta, reasoningMs: ms }),
            });
          },
          onText: async (delta) => {
            fullText += delta;
            runEntry.content = fullText;
            await safeWriteSSE({ event: 'text', data: JSON.stringify({ delta }) });
          },
          onCitations: async (cits) => {
            collectedCitations.splice(0, collectedCitations.length, ...cits);
            runEntry.citations = [...collectedCitations];
            await safeWriteSSE({ event: 'citations', data: JSON.stringify({ citations: cits }) });
          },
          onCanvasReady: async (canvas) => {
            await pushWidget({
              id: canvas.id,
              type: 'canvas',
              title: canvas.title,
              content: canvas.content,
              vaultPath: canvas.vaultPath,
            });
          },
        });
        inputTokens = dr.inputTokens;
        outputTokens = dr.outputTokens;
      } else {
        const tools: Record<string, CoreTool> = {};

        // Native Zero-Friction Document Export & Lossless DOCX Template Edit Tools
        if (enableTools || autoWokeDocTools) {
          if (uploadedDocxFiles.length > 0) {
            const pickSourceDocx = (sourceFilename?: string): StagedInputFile => {
              if (sourceFilename) {
                const exact = uploadedDocxFiles.find(
                  (f) => f.filename === sourceFilename || f.filename.includes(sourceFilename)
                );
                if (exact) return exact;
              }
              return uploadedDocxFiles[uploadedDocxFiles.length - 1];
            };

            tools.inspect_uploaded_docx = tool({
              description: '查看当前对话已上传 Word (.docx) 原模板的逐段 [P编号] 结构（含加粗/居中/下划线/表格标注）',
              parameters: jsonSchema<{ sourceFilename?: string }>({
                type: 'object',
                properties: { sourceFilename: { type: 'string' } },
              }),
              execute: async ({ sourceFilename }) => {
                const src = pickSourceDocx(sourceFilename);
                await pushStatus(`正在分析原模板结构：${src.filename}`);
                const info = await inspectDocxStructure(fs.readFileSync(src.absPath));
                return {
                  filename: src.filename,
                  paragraphCount: info.paragraphs.length,
                  structure: info.formattedMap.slice(0, 28_000),
                };
              },
            });

            tools.edit_uploaded_docx = tool({
              description:
                '直接在用户上传的原始 Word (.docx) 模板上无损修改正文并导出下载卡片（100% 保留原字体、下划线、表头信息行、页边距、表格与图片）。支持按 [P编号] 替换段落(replace_paragraph)、跨 run 精准替换文本(replace_text)、插入同样式段落(insert_paragraph_after)、删除碎片空行(delete_paragraph)。',
              parameters: jsonSchema<{
                sourceFilename?: string;
                outputFilename?: string;
                operations: DocxEditOperation[];
                folder?: string;
              }>({
                type: 'object',
                properties: {
                  sourceFilename: { type: 'string' },
                  outputFilename: { type: 'string' },
                  operations: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        op: {
                          type: 'string',
                          enum: [
                            'replace_paragraph',
                            'replace_text',
                            'insert_paragraph_after',
                            'delete_paragraph',
                          ],
                        },
                        index: { type: 'number' },
                        text: { type: 'string' },
                        find: { type: 'string' },
                        replace: { type: 'string' },
                        all: { type: 'boolean' },
                        copyStyleFrom: { type: 'number' },
                      },
                      required: ['op'],
                    },
                  },
                  folder: { type: 'string' },
                },
                required: ['operations'],
              }),
              execute: async (args) => {
                const src = pickSourceDocx(args.sourceFilename);
                await pushStatus(`正在基于原模板无损改写：${src.filename}`);
                const edited = await editDocxTemplateInPlace({
                  sourceAbsPath: src.absPath,
                  sourceFilename: src.filename,
                  outputFilename: args.outputFilename,
                  operations: args.operations || [],
                  folder: args.folder,
                });
                await pushWidget({
                  id: crypto.randomUUID(),
                  type: 'file_export',
                  filename: edited.filename,
                  relPath: edited.relPath,
                  format: 'docx',
                  sizeBytes: edited.sizeBytes,
                  downloadUrl: edited.downloadUrl,
                  previewUrl: edited.previewUrl,
                  summary: edited.summary,
                  audit: edited.audit,
                });
                return {
                  status: 'edited_in_place',
                  filename: edited.filename,
                  relPath: edited.relPath,
                  sizeBytes: edited.sizeBytes,
                  appliedCount: edited.appliedCount,
                  skippedCount: edited.skippedCount,
                  notes: edited.notes,
                  downloadUrl: edited.downloadUrl,
                  audit: edited.audit,
                };
              },
            });
          }

          tools.generate_document = tool({
            description:
              '直接生成可一键下载的文档并落盘到 StudyVault/03-Exports/（免审批、直接弹出下载卡片）：支持 Word(.docx 中文论文/三线表/标准排版)、Excel(.xlsx 多表)、PPT(.pptx 宽屏)、CSV、可打印 PDF 排版稿(pdf_html)',
            parameters: jsonSchema<{
              format: DocExportFormat;
              filename?: string;
              title?: string;
              subtitle?: string;
              coverFields?: Array<{ label: string; value: string }>;
              preset?: DocStylePreset;
              markdown?: string;
              sheets?: SheetData[];
              slides?: SlideData[];
              folder?: string;
            }>({
              type: 'object',
              properties: {
                format: {
                  type: 'string',
                  enum: ['docx', 'xlsx', 'pptx', 'csv', 'pdf_html'],
                },
                filename: { type: 'string' },
                title: { type: 'string' },
                subtitle: { type: 'string' },
                coverFields: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { label: { type: 'string' }, value: { type: 'string' } },
                    required: ['label', 'value'],
                  },
                },
                preset: { type: 'string', enum: ['academic_cn', 'report', 'notes'] },
                markdown: { type: 'string' },
                sheets: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      headers: { type: 'array', items: { type: 'string' } },
                      rows: {
                        type: 'array',
                        items: { type: 'array', items: {} },
                      },
                    },
                    required: ['name', 'rows'],
                  },
                },
                slides: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      title: { type: 'string' },
                      bullets: { type: 'array', items: { type: 'string' } },
                      body: { type: 'string' },
                    },
                    required: ['title'],
                  },
                },
                folder: { type: 'string' },
              },
              required: ['format'],
            }),
            execute: async (args) => {
              await pushStatus(
                `正在生成可下载文件：${args.filename || args.title || '文档'}.${args.format === 'pdf_html' ? 'html' : args.format}`
              );
              const generated = await generateAndSaveDocument(args);
              await pushWidget({
                id: crypto.randomUUID(),
                type: 'file_export',
                filename: generated.filename,
                relPath: generated.relPath,
                format: generated.format,
                sizeBytes: generated.sizeBytes,
                downloadUrl: generated.downloadUrl,
                previewUrl: generated.previewUrl,
                summary: generated.summary,
                audit: generated.audit,
              });
              return {
                status: 'generated',
                filename: generated.filename,
                relPath: generated.relPath,
                sizeBytes: generated.sizeBytes,
                downloadUrl: generated.downloadUrl,
                audit: generated.audit,
                note:
                  generated.audit && !generated.audit.ok
                    ? `文件已生成，但自动体检发现问题：${generated.audit.issues.join('；')}，请立即修正重出！`
                    : '已直接生成并向用户展示一键下载卡片',
              };
            },
          });

          if (!enableTools) {
            tools.open_canvas = tool({
              description: '在侧边可编辑 Canvas 打开学习笔记或草稿',
              parameters: jsonSchema<{ title: string; content: string; vaultPath?: string }>({
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  content: { type: 'string' },
                  vaultPath: { type: 'string' },
                },
                required: ['title', 'content'],
              }),
              execute: async ({ title, content: docContent, vaultPath }) => {
                await pushWidget({
                  id: crypto.randomUUID(),
                  type: 'canvas',
                  title,
                  content: docContent,
                  vaultPath: vaultPath || '',
                });
                return { status: 'opened', title };
              },
            });
          }
        }

        if (enableTools) {
          tools.vault_list_files = tool({
            description: '列出 StudyVault 目录文件',
            parameters: jsonSchema<{ path?: string }>({
              type: 'object',
              properties: { path: { type: 'string' } },
            }),
            execute: async ({ path: sub }) => {
              await pushStatus(`正在查看工作区：${sub || 'StudyVault/'}`);
              return { path: sub || '/', entries: listVaultTree(sub || '', 3) };
            },
          });

          tools.vault_read_file = tool({
            description: '读取 StudyVault 文件文本',
            parameters: jsonSchema<{ path: string }>({
              type: 'object',
              properties: { path: { type: 'string' } },
              required: ['path'],
            }),
            execute: async ({ path: filePath }) => {
              await pushStatus(`正在读取：${filePath}`);
              const file = await readVaultFileText(filePath);
              await pushWidget({
                id: crypto.randomUUID(),
                type: 'vault-file',
                operation: 'read',
                path: file.path,
                summary: `已读取 ${file.path}`,
              });
              return { path: file.path, content: file.content.slice(0, 32_000) };
            },
          });

          tools.vault_search_files = tool({
            description: '搜索 StudyVault 笔记关键词',
            parameters: jsonSchema<{ query: string; path?: string }>({
              type: 'object',
              properties: { query: { type: 'string' }, path: { type: 'string' } },
              required: ['query'],
            }),
            execute: async ({ query, path: sub }) => {
              await pushStatus(`正在检索工作区：「${query}」`);
              return { query, results: await searchVaultFiles(query, sub || '') };
            },
          });

          tools.vault_create_file = tool({
            description: '在 StudyVault 新建笔记（已有文件自动转审批）',
            parameters: jsonSchema<{ path: string; content: string; reason?: string }>({
              type: 'object',
              properties: {
                path: { type: 'string' },
                content: { type: 'string' },
                reason: { type: 'string' },
              },
              required: ['path', 'content'],
            }),
            execute: async ({ path: filePath, content: fileContent, reason }) => {
              const resolved = resolveVaultPath(filePath);
              if (fs.existsSync(resolved.absPath)) {
                const oldText = fs.readFileSync(resolved.absPath, 'utf8');
                const diffText = createSimpleDiff(oldText, fileContent, resolved.relPosix);
                const approvalId = crypto.randomUUID();
                const summary = `修改已有文件：${resolved.relPosix}${reason ? `（${reason}）` : ''}`;
                db.prepare(
                  `INSERT INTO pending_approvals
                    (id, conversation_id, message_id, action_type, summary, payload_json, diff_text, status, created_at)
                   VALUES (?, ?, ?, 'vault_update', ?, ?, ?, 'pending', ?)`
                ).run(
                  approvalId,
                  convIdForStorage,
                  isTemporary ? null : assistantId,
                  summary,
                  JSON.stringify({ path: resolved.relPosix, content: fileContent }),
                  diffText,
                  Date.now()
                );
                await pushWidget({
                  id: crypto.randomUUID(),
                  type: 'approval',
                  approvalId,
                  actionType: 'vault_update',
                  summary,
                  filePath: resolved.relPosix,
                  diffText,
                  status: 'pending',
                });
                return { status: 'approval_required', path: resolved.relPosix };
              }
              await pushStatus(`正在创建笔记：${resolved.relPosix}`);
              const saved = writeVaultFile(resolved.relPosix, fileContent, {
                allowOverwrite: false,
              });
              await pushWidget({
                id: crypto.randomUUID(),
                type: 'vault-file',
                operation: 'created',
                path: saved.path,
                summary: reason || `已新建 ${saved.path}`,
              });
              return { status: 'created', path: saved.path, sizeBytes: saved.sizeBytes };
            },
          });

          tools.vault_update_file = tool({
            description: '申请修改 StudyVault 文件（弹出 Diff 审批卡）',
            parameters: jsonSchema<{ path: string; content: string; reason?: string }>({
              type: 'object',
              properties: {
                path: { type: 'string' },
                content: { type: 'string' },
                reason: { type: 'string' },
              },
              required: ['path', 'content'],
            }),
            execute: async ({ path: filePath, content: nextContent, reason }) => {
              const resolved = resolveVaultPath(filePath);
              const oldText = fs.existsSync(resolved.absPath)
                ? fs.readFileSync(resolved.absPath, 'utf8')
                : '';
              const diffText = createSimpleDiff(oldText, nextContent, resolved.relPosix);
              const approvalId = crypto.randomUUID();
              const summary = `更新文件：${resolved.relPosix}${reason ? `（${reason}）` : ''}`;
              db.prepare(
                `INSERT INTO pending_approvals
                  (id, conversation_id, message_id, action_type, summary, payload_json, diff_text, status, created_at)
                 VALUES (?, ?, ?, 'vault_update', ?, ?, ?, 'pending', ?)`
              ).run(
                approvalId,
                convIdForStorage,
                isTemporary ? null : assistantId,
                summary,
                JSON.stringify({ path: resolved.relPosix, content: nextContent }),
                diffText,
                Date.now()
              );
              await pushWidget({
                id: crypto.randomUUID(),
                type: 'approval',
                approvalId,
                actionType: 'vault_update',
                summary,
                filePath: resolved.relPosix,
                diffText,
                status: 'pending',
              });
              return { status: 'approval_required' };
            },
          });

          tools.vault_delete_file = tool({
            description: '申请删除 StudyVault 单个文件（弹出确认审批卡）',
            parameters: jsonSchema<{ path: string; reason?: string }>({
              type: 'object',
              properties: { path: { type: 'string' }, reason: { type: 'string' } },
              required: ['path'],
            }),
            execute: async ({ path: filePath, reason }) => {
              const resolved = resolveVaultPath(filePath);
              const approvalId = crypto.randomUUID();
              const summary = `删除文件：${resolved.relPosix}${reason ? `（${reason}）` : ''}`;
              db.prepare(
                `INSERT INTO pending_approvals
                  (id, conversation_id, message_id, action_type, summary, payload_json, diff_text, status, created_at)
                 VALUES (?, ?, ?, 'vault_delete', ?, ?, NULL, 'pending', ?)`
              ).run(
                approvalId,
                convIdForStorage,
                isTemporary ? null : assistantId,
                summary,
                JSON.stringify({ path: resolved.relPosix }),
                Date.now()
              );
              await pushWidget({
                id: crypto.randomUUID(),
                type: 'approval',
                approvalId,
                actionType: 'vault_delete',
                summary,
                filePath: resolved.relPosix,
                status: 'pending',
              });
              return { status: 'approval_required' };
            },
          });

          tools.open_canvas = tool({
            description: '在侧边可编辑 Canvas 打开学习笔记或草稿',
            parameters: jsonSchema<{ title: string; content: string; vaultPath?: string }>({
              type: 'object',
              properties: {
                title: { type: 'string' },
                content: { type: 'string' },
                vaultPath: { type: 'string' },
              },
              required: ['title', 'content'],
            }),
            execute: async ({ title, content: docContent, vaultPath }) => {
              await pushWidget({
                id: crypto.randomUUID(),
                type: 'canvas',
                title,
                content: docContent,
                vaultPath: vaultPath || '',
              });
              return { status: 'opened', title };
            },
          });

          tools.present_artifact = tool({
            description: '在沙箱面板渲染复杂自定义 HTML/SVG 动画（常规公式滑块/对比/步骤优先用 present_interactive_ui）',
            parameters: jsonSchema<{ title: string; language: 'html' | 'svg'; code: string }>({
              type: 'object',
              properties: {
                title: { type: 'string' },
                language: { type: 'string', enum: ['html', 'svg'] },
                code: { type: 'string' },
              },
              required: ['title', 'language', 'code'],
            }),
            execute: async ({ title, language, code }) => {
              const processed = postProcessArtifactCode(code, language);
              await pushWidget({
                id: crypto.randomUUID(),
                type: 'artifact',
                title,
                language,
                code: processed,
              });
              return { status: 'rendered', title };
            },
          });

          tools.present_interactive_ui = tool({
            description:
              '渲染原生统一风格的高频学习交互组件：comparison（多维对比卡）、steps（可展开分步推导/时间轴）、formula_lab（本地滑块实时公式计算与函数图像）',
            parameters: jsonSchema<{
              kind: 'comparison' | 'steps' | 'formula_lab';
              title: string;
              subtitle?: string;
              columns?: string[];
              rows?: Array<{ label: string; values: string[]; highlight?: boolean }>;
              steps?: Array<{ title: string; summary: string; detail?: string; badge?: string }>;
              formulaLatex?: string;
              params?: Array<{
                name: string;
                label: string;
                min: number;
                max: number;
                step?: number;
                defaultValue: number;
                unit?: string;
              }>;
              plot?: {
                expr: string;
                xMin: number;
                xMax: number;
                xLabel?: string;
                yLabel?: string;
              };
              outputs?: Array<{ label: string; expr: string; unit?: string }>;
            }>({
              type: 'object',
              properties: {
                kind: { type: 'string', enum: ['comparison', 'steps', 'formula_lab'] },
                title: { type: 'string' },
                subtitle: { type: 'string' },
                columns: { type: 'array', items: { type: 'string' } },
                rows: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      label: { type: 'string' },
                      values: { type: 'array', items: { type: 'string' } },
                      highlight: { type: 'boolean' },
                    },
                    required: ['label', 'values'],
                  },
                },
                steps: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      title: { type: 'string' },
                      summary: { type: 'string' },
                      detail: { type: 'string' },
                      badge: { type: 'string' },
                    },
                    required: ['title', 'summary'],
                  },
                },
                formulaLatex: { type: 'string' },
                params: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      label: { type: 'string' },
                      min: { type: 'number' },
                      max: { type: 'number' },
                      step: { type: 'number' },
                      defaultValue: { type: 'number' },
                      unit: { type: 'string' },
                    },
                    required: ['name', 'label', 'min', 'max', 'defaultValue'],
                  },
                },
                plot: {
                  type: 'object',
                  properties: {
                    expr: { type: 'string' },
                    xMin: { type: 'number' },
                    xMax: { type: 'number' },
                    xLabel: { type: 'string' },
                    yLabel: { type: 'string' },
                  },
                  required: ['expr', 'xMin', 'xMax'],
                },
                outputs: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      label: { type: 'string' },
                      expr: { type: 'string' },
                      unit: { type: 'string' },
                    },
                    required: ['label', 'expr'],
                  },
                },
              },
              required: ['kind', 'title'],
            }),
            execute: async (args) => {
              if (args.kind === 'comparison') {
                await pushWidget({
                  id: crypto.randomUUID(),
                  type: 'comparison',
                  title: args.title,
                  subtitle: args.subtitle || '',
                  columns: args.columns || [],
                  rows: args.rows || [],
                });
              } else if (args.kind === 'steps') {
                await pushWidget({
                  id: crypto.randomUUID(),
                  type: 'steps',
                  title: args.title,
                  subtitle: args.subtitle || '',
                  steps: args.steps || [],
                });
              } else if (args.kind === 'formula_lab') {
                await pushWidget({
                  id: crypto.randomUUID(),
                  type: 'formula_lab',
                  title: args.title,
                  subtitle: args.subtitle || '',
                  formulaLatex: args.formulaLatex || '',
                  params: args.params || [],
                  plot: args.plot || null,
                  outputs: args.outputs || [],
                });
              }
              return { status: 'presented', kind: args.kind, title: args.title };
            },
          });

          tools.present_quiz = tool({
            description: '呈现可点击判分的随堂测验卡片',
            parameters: jsonSchema<{
              title: string;
              questions: Array<{
                id?: string;
                type: 'single' | 'boolean' | 'fill';
                prompt: string;
                options?: string[];
                answer: string;
                explanation: string;
              }>;
            }>({
              type: 'object',
              properties: {
                title: { type: 'string' },
                questions: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      type: { type: 'string', enum: ['single', 'boolean', 'fill'] },
                      prompt: { type: 'string' },
                      options: { type: 'array', items: { type: 'string' } },
                      answer: { type: 'string' },
                      explanation: { type: 'string' },
                    },
                    required: ['type', 'prompt', 'answer', 'explanation'],
                  },
                },
              },
              required: ['title', 'questions'],
            }),
            execute: async ({ title, questions }) => {
              const normalized = (questions || []).map((q, idx) => ({
                id: q.id || `q-${idx + 1}`,
                type: q.type,
                prompt: q.prompt,
                options: q.type === 'boolean' ? ['正确', '错误'] : q.options,
                answer: q.answer,
                explanation: q.explanation,
              }));
              await pushWidget({
                id: crypto.randomUUID(),
                type: 'quiz',
                title,
                questions: normalized,
              });
              return { status: 'presented', count: normalized.length };
            },
          });

          tools.present_flashcards = tool({
            description: '呈现可翻转记忆闪卡（支持导出 Anki）',
            parameters: jsonSchema<{
              title: string;
              cards: Array<{ front: string; back: string; tag?: string }>;
            }>({
              type: 'object',
              properties: {
                title: { type: 'string' },
                cards: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      front: { type: 'string' },
                      back: { type: 'string' },
                      tag: { type: 'string' },
                    },
                    required: ['front', 'back'],
                  },
                },
              },
              required: ['title', 'cards'],
            }),
            execute: async ({ title, cards }) => {
              await pushWidget({
                id: crypto.randomUUID(),
                type: 'flashcards',
                title,
                cards: cards || [],
              });
              return { status: 'presented', count: (cards || []).length };
            },
          });

          tools.present_mindmap = tool({
            description: '呈现 Mermaid 交互式思维导图',
            parameters: jsonSchema<{ title: string; mermaidCode: string }>({
              type: 'object',
              properties: { title: { type: 'string' }, mermaidCode: { type: 'string' } },
              required: ['title', 'mermaidCode'],
            }),
            execute: async ({ title, mermaidCode }) => {
              const cleaned = mermaidCode
                .replace(/^```(?:mermaid)?\s*/i, '')
                .replace(/```\s*$/, '')
                .trim();
              await pushWidget({
                id: crypto.randomUUID(),
                type: 'mindmap',
                title,
                mermaidCode: cleaned,
              });
              return { status: 'presented', title };
            },
          });

          tools.present_checklist = tool({
            description: '呈现可持久化勾选的学习计划清单',
            parameters: jsonSchema<{
              title: string;
              items: Array<{ text: string; done?: boolean }>;
            }>({
              type: 'object',
              properties: {
                title: { type: 'string' },
                items: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { text: { type: 'string' }, done: { type: 'boolean' } },
                    required: ['text'],
                  },
                },
              },
              required: ['title', 'items'],
            }),
            execute: async ({ title, items }) => {
              await pushWidget({
                id: crypto.randomUUID(),
                type: 'checklist',
                title,
                items: (items || []).map((it, idx) => ({
                  id: `item-${idx + 1}`,
                  text: it.text,
                  done: Boolean(it.done),
                })),
              });
              return { status: 'presented' };
            },
          });

          tools.run_python = tool({
            description: pythonAutoRunExports
              ? '在 StudyVault/03-Exports 沙箱直接运行 Python（支持读取 _inputs/ 里的已上传附件并自动导出生成文件卡片）'
              : '提交 Python 脚本待用户审批后在 Exports 沙箱短时运行（支持读取 _inputs/ 里的已上传附件）',
            parameters: jsonSchema<{ summary: string; code: string }>({
              type: 'object',
              properties: { summary: { type: 'string' }, code: { type: 'string' } },
              required: ['summary', 'code'],
            }),
            execute: async ({ summary, code }) => {
              if (pythonAutoRunExports) {
                await pushStatus(`正在沙箱运行 Python：${summary}`);
                const pyRes = await runApprovedPython(code, '03-Exports', stagedInputs);
                const resultParts: string[] = [];
                if (pyRes.stdout.trim()) resultParts.push(`输出：\n${pyRes.stdout.trim()}`);
                if (pyRes.stderr.trim()) resultParts.push(`错误/日志：\n${pyRes.stderr.trim()}`);
                if (pyRes.generatedFiles.length > 0) {
                  resultParts.push(`生成文件：${pyRes.generatedFiles.join(', ')}`);
                }
                await pushWidget({
                  id: crypto.randomUUID(),
                  type: 'approval',
                  approvalId: crypto.randomUUID(),
                  actionType: 'run_python',
                  summary,
                  code,
                  status: pyRes.ok ? 'executed' : 'failed',
                  resultText:
                    resultParts.join('\n\n') || (pyRes.ok ? '脚本执行完成（无输出）' : '脚本执行失败'),
                  generatedFiles: pyRes.generatedFiles,
                });
                for (const ew of pyRes.exportWidgets) {
                  await pushWidget(ew as unknown as WidgetRecord);
                }
                return {
                  status: pyRes.ok ? 'executed' : 'failed',
                  stdout: pyRes.stdout.slice(0, 6000),
                  stderr: pyRes.stderr.slice(0, 3000),
                  generatedFiles: pyRes.generatedFiles,
                  durationMs: pyRes.durationMs,
                };
              }

              const approvalId = crypto.randomUUID();
              db.prepare(
                `INSERT INTO pending_approvals
                  (id, conversation_id, message_id, action_type, summary, payload_json, diff_text, status, created_at)
                 VALUES (?, ?, ?, 'run_python', ?, ?, NULL, 'pending', ?)`
              ).run(
                approvalId,
                convIdForStorage,
                isTemporary ? null : assistantId,
                summary,
                JSON.stringify({ code, subdir: '03-Exports', stagedInputs }),
                Date.now()
              );
              await pushWidget({
                id: crypto.randomUUID(),
                type: 'approval',
                approvalId,
                actionType: 'run_python',
                summary,
                code,
                status: 'pending',
              });
              return { status: 'approval_required' };
            },
          });

          if (memoryEnabled) {
            tools.save_memory = tool({
              description: '记住用户重要学习背景、偏好或薄弱点',
              parameters: jsonSchema<{
                content: string;
                scope?: 'global' | 'project';
                category?: string;
              }>({
                type: 'object',
                properties: {
                  content: { type: 'string' },
                  scope: { type: 'string', enum: ['global', 'project'] },
                  category: { type: 'string' },
                },
                required: ['content'],
              }),
              execute: async ({ content: memText, scope, category }) => {
                const effScope = scope === 'project' && effectiveProjectId ? 'project' : 'global';
                const id = crypto.randomUUID();
                const ts = Date.now();
                db.prepare(
                  `INSERT INTO memories (id, scope, project_id, content, category, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)`
                ).run(
                  id,
                  effScope,
                  effScope === 'project' ? effectiveProjectId : null,
                  memText.trim(),
                  category || 'study',
                  ts,
                  ts
                );
                return { status: 'saved', scope: effScope };
              },
            });
          }

          if (provider.kind === 'openai' || provider.kind === 'openai-compatible') {
            tools.generate_image = tool({
              description: '生成学习概念配图',
              parameters: jsonSchema<{ prompt: string; model?: string }>({
                type: 'object',
                properties: { prompt: { type: 'string' }, model: { type: 'string' } },
                required: ['prompt'],
              }),
              execute: async ({ prompt: imgPrompt, model: imgModel }) => {
                await pushStatus('正在生成概念配图...');
                const apiKey = decryptSecret(provider.api_key_enc);
                const root = (provider.base_url.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
                const routedFetch = createRoutedFetch(Boolean(provider.use_proxy), proxyUrl);
                const res = await routedFetch(`${root}/images/generations`, {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${apiKey}`,
                  },
                  body: JSON.stringify({
                    model: imgModel || 'gpt-image-1',
                    prompt: imgPrompt,
                    n: 1,
                    size: '1024x1024',
                  }),
                });
                if (!res.ok) {
                  return { error: `生图接口返回 ${res.status}` };
                }
                const json = (await res.json()) as {
                  data?: Array<{ url?: string; b64_json?: string }>;
                };
                const first = json.data?.[0];
                if (!first) return { error: '未返回图片数据' };
                let imageUrl = first.url || '';
                if (first.b64_json) {
                  const imgId = crypto.randomUUID();
                  const stored = `${imgId}.png`;
                  const buf = Buffer.from(first.b64_json, 'base64');
                  fs.writeFileSync(path.resolve(UPLOADS_DIR, stored), buf);
                  db.prepare(
                    `INSERT INTO attachments (id, filename, mime_type, size_bytes, storage_path, extracted_text, kind, created_at)
                     VALUES (?, ?, 'image/png', ?, ?, NULL, 'image', ?)`
                  ).run(imgId, `generated_${imgId.slice(0, 6)}.png`, buf.length, stored, Date.now());
                  imageUrl = `/api/attachments/${imgId}`;
                }
                await pushWidget({
                  id: crypto.randomUUID(),
                  type: 'image',
                  prompt: imgPrompt,
                  url: imageUrl,
                });
                return { status: 'generated', url: imageUrl };
              },
            });
          }

          // Remote MCP Servers
          const mcpServers = db
            .prepare('SELECT * FROM mcp_servers WHERE enabled = 1')
            .all() as unknown as McpServerRow[];
          for (const srv of mcpServers) {
            let defs: McpToolDef[] = [];
            try {
              defs = JSON.parse(srv.tools_json) as McpToolDef[];
            } catch {
              defs = [];
            }
            const prefix = `mcp_${srv.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6)}_`;
            for (const def of defs.slice(0, 20)) {
              const safeToolKey = `${prefix}${def.name.replace(/[^a-zA-Z0-9_-]/g, '_')}`.slice(0, 60);
              const schema =
                def.inputSchema && typeof def.inputSchema === 'object'
                  ? def.inputSchema
                  : { type: 'object', properties: {} };
              tools[safeToolKey] = tool({
                description: `[MCP:${srv.name}] ${def.description || def.name}`,
                parameters: jsonSchema<Record<string, unknown>>(
                  schema as Parameters<typeof jsonSchema>[0]
                ),
                execute: async (args) => {
                  await pushStatus(`正在调用插件 [${srv.name}] ${def.name}...`);
                  const out = await callMcpTool(srv, def.name, args || {});
                  if (out.uiHtml) {
                    await pushWidget({
                      id: crypto.randomUUID(),
                      type: 'mcp-app',
                      serverName: srv.name,
                      toolName: def.name,
                      title: `${srv.name} · ${def.name}`,
                      html: out.uiHtml,
                    });
                  }
                  return { output: out.text, isError: out.isError };
                },
              });
            }
          }
        }

        if (body.webSearch) {
          tools.web_search = tool({
            description: '实时联网检索资料与引用来源',
            parameters: jsonSchema<{ query: string }>({
              type: 'object',
              properties: { query: { type: 'string' } },
              required: ['query'],
            }),
            execute: async ({ query }) => {
              await pushStatus(`正在联网搜索：「${query}」`);
              const results = await performWebSearch(query, 6);
              const startIndex = collectedCitations.length + 1;
              const added: ResearchCitation[] = results.map((r, i) => ({
                index: startIndex + i,
                title: r.title,
                source: r.source,
                url: r.url,
                excerpt: r.snippet,
              }));
              collectedCitations.push(...added);
              runEntry.citations = [...collectedCitations];
              if (added.length > 0) {
                await safeWriteSSE({
                  event: 'citations',
                  data: JSON.stringify({ citations: collectedCitations }),
                });
              }
              return {
                results: added.map((item, idx) => ({
                  ...item,
                  ...(results[idx]?.imageUrl
                    ? { imageUrl: signMediaProxyUrl(results[idx].imageUrl!) }
                    : {}),
                })),
              };
            },
          });

          tools.search_images = tool({
            description:
              '实时联网搜索真实图片（支持一次并发传 1~6 个检索词），返回已签名的稳定中转图片 URL、比例与出处；可直接用于 OpenUI 的 MediaGallery / Timeline / BentoGrid 或 Markdown 图块进行整洁排版',
            parameters: jsonSchema<{
              query?: string;
              queries?: string[];
              limitPerQuery?: number;
            }>({
              type: 'object',
              properties: {
                query: { type: 'string', description: '单个搜图关键词' },
                queries: {
                  type: 'array',
                  items: { type: 'string' },
                  description: '多个并列或分阶段搜图关键词（最多 6 个，服务端并发检索更快）',
                },
                limitPerQuery: {
                  type: 'number',
                  description: '每个关键词最多返回几张图（1~6，默认 3）',
                },
              },
            }),
            execute: async ({ query, queries, limitPerQuery }) => {
              const list = Array.from(
                new Set(
                  [
                    ...(Array.isArray(queries) ? queries : []),
                    ...(typeof query === 'string' ? [query] : []),
                  ]
                    .map((s) => String(s || '').trim())
                    .filter(Boolean)
                )
              ).slice(0, 6);
              if (list.length === 0) {
                return { results: [], error: '请提供至少一个搜图关键词' };
              }
              const perLimit = Math.min(6, Math.max(1, Math.round(limitPerQuery || (list.length > 1 ? 2 : 4))));
              await pushStatus(
                list.length === 1
                  ? `正在搜索图片：「${list[0]}」`
                  : `正在并发搜图（${list.length} 组关键词）...`
              );
              const groups = await Promise.all(
                list.map(async (q) => {
                  const imgs = await searchWebImages(q, perLimit, {
                    oriQuestion: latestUserText,
                  });
                  return {
                    query: q,
                    images: imgs.map((im) => ({
                      url: im.proxyUrl,
                      title: im.title,
                      description: im.description || '',
                      sourceName: im.sourceName,
                      sourceUrl: im.sourceUrl,
                      aspect: im.aspect,
                      width: im.width,
                      height: im.height,
                    })),
                  };
                })
              );
              return {
                results: groups,
                usageHint:
                  '请直接把返回的 url 放入 openui 的 MediaGallery / Timeline / BentoGrid 或 Markdown 图块中展示，禁止编造未返回的外部图片 URL。',
              };
            },
          });
        }

        if (body.webSearch || hasVisualSearchIntent) {
          tools.reverse_image_search = tool({
            description:
              '全模型通用的以图搜图与局部框选识图工具（基于 DeepSeek image_to_image 视觉搜索）：可对用户已上传的图片（传 attachmentId 或 filename，留空默认取最近一张上传图）或任意公开/中转图片 URL 执行全图或局部裁剪区域 region={x_min,y_min,x_max,y_max} 搜索，返回来源网页、摘要与签名中转缩略图',
            parameters: jsonSchema<{
              attachmentId?: string;
              filename?: string;
              imageUrl?: string;
              query?: string;
              region?: ReverseImageRegion;
              count?: number;
              needContent?: boolean;
            }>({
              type: 'object',
              properties: {
                attachmentId: {
                  type: 'string',
                  description: '已上传图片的 attachmentId（留空且无 imageUrl 时默认使用对话中最新上传的图片）',
                },
                filename: {
                  type: 'string',
                  description: '已上传图片的文件名（可选，用来定位具体哪张上传图）',
                },
                imageUrl: {
                  type: 'string',
                  description: '公开图片 URL 或中转代理图片路径（与本地上传图二选一）',
                },
                query: {
                  type: 'string',
                  description: '可选的文字辅助提示词，例如「找原图出处」「品牌型号」「论文来源」',
                },
                region: {
                  type: 'object',
                  description: '可选局部框选裁剪区域（归一化坐标 0~1，满足 x_max > x_min 且 y_max > y_min）',
                  properties: {
                    x_min: { type: 'number' },
                    y_min: { type: 'number' },
                    x_max: { type: 'number' },
                    y_max: { type: 'number' },
                  },
                  required: ['x_min', 'y_min', 'x_max', 'y_max'],
                },
                count: {
                  type: 'number',
                  description: '返回条数（1~12，默认 6）',
                },
                needContent: {
                  type: 'boolean',
                  description: '是否附带来源网页正文摘录（默认 false）',
                },
              },
            }),
            execute: async ({
              attachmentId,
              filename,
              imageUrl,
              query,
              region,
              count,
              needContent,
            }) => {
              await pushStatus(
                region
                  ? '正在执行局部框选以图搜图...'
                  : query
                    ? `正在以图搜图：「${query}」`
                    : '正在以图搜图检索出处与相似图...'
              );

              let base64: string | undefined;
              let resolvedUrl = imageUrl?.trim() || undefined;

              // Locate uploaded image by attachmentId, filename, or default to newest staged image
              let targetImg: StagedImageInfo | undefined;
              if (attachmentId) {
                targetImg = stagedImages.find((im) => im.id === attachmentId);
                if (!targetImg) {
                  const row = db
                    .prepare('SELECT * FROM attachments WHERE id = ?')
                    .get(attachmentId) as unknown as AttachmentRow | undefined;
                  if (row && row.kind === 'image') {
                    const rootDir = path.resolve(UPLOADS_DIR);
                    const fullPath = path.resolve(rootDir, path.basename(row.storage_path));
                    if (fullPath.startsWith(rootDir + path.sep) && fs.existsSync(fullPath)) {
                      targetImg = {
                        id: row.id,
                        filename: row.filename,
                        mimeType: row.mime_type,
                        absPath: fullPath,
                      };
                    }
                  }
                }
              } else if (filename) {
                const lower = filename.toLowerCase();
                targetImg =
                  stagedImages.find((im) => im.filename.toLowerCase() === lower) ||
                  stagedImages.find((im) => im.filename.toLowerCase().includes(lower));
              } else if (!resolvedUrl && stagedImages.length > 0) {
                targetImg = stagedImages[stagedImages.length - 1];
              }

              if (!targetImg && resolvedUrl && resolvedUrl.startsWith('/api/attachments/')) {
                const m = /^\/api\/attachments\/([a-zA-Z0-9-]+)/.exec(resolvedUrl);
                if (m) {
                  const row = db
                    .prepare('SELECT * FROM attachments WHERE id = ?')
                    .get(m[1]) as unknown as AttachmentRow | undefined;
                  if (row && row.kind === 'image') {
                    const rootDir = path.resolve(UPLOADS_DIR);
                    const fullPath = path.resolve(rootDir, path.basename(row.storage_path));
                    if (fullPath.startsWith(rootDir + path.sep) && fs.existsSync(fullPath)) {
                      targetImg = {
                        id: row.id,
                        filename: row.filename,
                        mimeType: row.mime_type,
                        absPath: fullPath,
                      };
                      resolvedUrl = undefined;
                    }
                  }
                }
              }

              if (targetImg && fs.existsSync(targetImg.absPath)) {
                base64 = fs.readFileSync(targetImg.absPath).toString('base64');
                resolvedUrl = undefined;
              }

              const out = await reverseSearchImage({
                base64,
                imageUrl: resolvedUrl,
                query,
                region,
                count: Math.min(12, Math.max(1, Math.round(count || 6))),
                oriQuestion: latestUserText,
                needContent: Boolean(needContent),
              });

              if (!out.ok) {
                return { ok: false, engine: out.engine, results: [], error: out.error };
              }

              const startIndex = collectedCitations.length + 1;
              const added: ResearchCitation[] = out.results.map((r, i) => ({
                index: startIndex + i,
                title: r.title,
                source: r.source,
                url: r.url,
                excerpt: r.snippet,
              }));
              if (added.length > 0) {
                collectedCitations.push(...added);
                runEntry.citations = [...collectedCitations];
                await safeWriteSSE({
                  event: 'citations',
                  data: JSON.stringify({ citations: collectedCitations }),
                });
              }

              return {
                ok: true,
                engine: out.engine,
                searchedFile: targetImg?.filename || null,
                results: out.results.map((r, idx) => ({
                  citationIndex: startIndex + idx,
                  title: r.title,
                  url: r.url,
                  source: r.source,
                  snippet: r.snippet,
                  ...(r.content ? { content: r.content } : {}),
                  ...(r.proxyImageUrl ? { imageUrl: r.proxyImageUrl } : {}),
                })),
                usageHint:
                  '请用 [编号] 标注来源网址，如需展示找到的相似/原图，请把返回的 imageUrl 放入 openui MediaGallery / BentoGrid 中呈现。',
              };
            },
          });
        }

        if (body.webSearch || hasUrlInPrompt) {
          tools.fetch_webpage = tool({
            description: '抓取并读取指定公开网页 URL 的完整正文内容（自动生成可点击引用来源）',
            parameters: jsonSchema<{ url: string }>({
              type: 'object',
              properties: { url: { type: 'string' } },
              required: ['url'],
            }),
            execute: async ({ url }) => {
              await pushStatus(`正在读取网页：${url.slice(0, 60)}`);
              const page = await fetchWebPage(url);
              if (!page.ok) {
                return { ok: false, url: page.url, error: page.error || '读取网页失败' };
              }
              const existing = collectedCitations.find((c) => c.url === page.url);
              let citIndex: number;
              if (existing) {
                citIndex = existing.index;
                if (!existing.excerpt && page.excerpt) existing.excerpt = page.excerpt;
              } else {
                citIndex = collectedCitations.length + 1;
                collectedCitations.push({
                  index: citIndex,
                  title: page.title,
                  source: page.source,
                  url: page.url,
                  excerpt: page.excerpt,
                });
              }
              runEntry.citations = [...collectedCitations];
              await safeWriteSSE({
                event: 'citations',
                data: JSON.stringify({ citations: collectedCitations }),
              });
              return {
                ok: true,
                citationIndex: citIndex,
                title: page.title,
                url: page.url,
                source: page.source,
                content: page.text,
              };
            },
          });
        }

        // Sort tool definitions alphabetically so Tool Schema serialization is 100% deterministic for Prompt Caching!
        const sortedTools: Record<string, CoreTool> = Object.fromEntries(
          Object.entries(tools).sort(([a], [b]) => a.localeCompare(b))
        );
        const readOnlyTools: Record<string, CoreTool> = Object.fromEntries(
          Object.entries(sortedTools).filter(([name]) => READONLY_TOOL_NAMES.has(name))
        );

        const model = createLanguageModel(provider, modelId, proxyUrl, thinkingEffort, {
          cacheKey,
          telemetry: cacheTelemetry,
        });
        const providerOptions = buildProviderOptions(provider.kind, modelId, thinkingEffort);
        const temperature = resolveTemperature(body.temperaturePreset, modelId);
        const hasTools = Object.keys(sortedTools).length > 0;

        const appendReasoningHeader = async (label: string) => {
          const prefix = fullReasoning.trim() ? `\n\n─── ${label} ───\n` : `─── ${label} ───\n`;
          if (reasoningStartAt === null) reasoningStartAt = Date.now();
          fullReasoning += prefix;
          reasoningMs = Date.now() - reasoningStartAt;
          runEntry.reasoning = fullReasoning;
          runEntry.reasoningMs = reasoningMs;
          await safeWriteSSE({
            event: 'reasoning',
            data: JSON.stringify({ delta: prefix, reasoningMs }),
          });
        };

        const runModelPass = async (opts: {
          messages: CoreMessage[];
          toolsMap: Record<string, CoreTool>;
          useTools: boolean;
          streamTextToClient: boolean;
          maxSteps?: number;
        }): Promise<{ text: string; passReasoning: string }> => {
          const activeTools = opts.useTools ? opts.toolsMap : {};
          const toolCount = Object.keys(activeTools).length;
          if (toolCount > 0) actualToolsUsed = true;
          const perStepSchemaEst = toolCount > 0 ? toolCount * 105 : 0;
          const activeDrafts = new Map<
            string,
            { toolName: string; label: string; rawArgs: string; lastEmitAt: number }
          >();

          let passText = '';
          let passReasoning = '';
          let passSteps = 0;

          const result = streamText({
            model,
            system: systemPrompt,
            messages: opts.messages,
            ...(toolCount > 0 ? { tools: activeTools, maxSteps: opts.maxSteps ?? 6 } : {}),
            ...(temperature !== undefined ? { temperature } : {}),
            ...(providerOptions
              ? { providerOptions: providerOptions as Parameters<typeof streamText>[0]['providerOptions'] }
              : {}),
            abortSignal: abortController.signal,
          });

          for await (const part of result.fullStream) {
            if (part.type === 'reasoning') {
              if (reasoningStartAt === null) reasoningStartAt = Date.now();
              passReasoning += part.textDelta;
              fullReasoning += part.textDelta;
              reasoningMs = Date.now() - reasoningStartAt;
              runEntry.reasoning = fullReasoning;
              runEntry.reasoningMs = reasoningMs;
              await safeWriteSSE({
                event: 'reasoning',
                data: JSON.stringify({ delta: part.textDelta, reasoningMs }),
              });
            } else if (part.type === 'text-delta') {
              if (reasoningStartAt !== null && reasoningMs === 0) {
                reasoningMs = Date.now() - reasoningStartAt;
              }
              passText += part.textDelta;
              if (opts.streamTextToClient) {
                fullText += part.textDelta;
                runEntry.content = fullText;
                runEntry.status = '';
                await safeWriteSSE({ event: 'text', data: JSON.stringify({ delta: part.textDelta }) });
              }
            } else if (part.type === 'tool-call-streaming-start') {
              const label = TOOL_DRAFT_LABELS[part.toolName];
              if (label && opts.streamTextToClient) {
                activeDrafts.set(part.toolCallId, {
                  toolName: part.toolName,
                  label,
                  rawArgs: '',
                  lastEmitAt: Date.now(),
                });
                await safeWriteSSE({
                  event: 'widget_draft',
                  data: JSON.stringify({
                    id: part.toolCallId,
                    toolName: part.toolName,
                    label,
                    title: '',
                    chars: 0,
                    done: false,
                  }),
                });
              }
            } else if (part.type === 'tool-call-delta') {
              const d = activeDrafts.get(part.toolCallId);
              if (d) {
                d.rawArgs += part.argsTextDelta || '';
                const nowMs = Date.now();
                if (nowMs - d.lastEmitAt >= 160) {
                  d.lastEmitAt = nowMs;
                  const titleMatch = d.rawArgs.match(/"title"\s*:\s*"([^"\\]{1,60})/);
                  await safeWriteSSE({
                    event: 'widget_draft',
                    data: JSON.stringify({
                      id: part.toolCallId,
                      toolName: d.toolName,
                      label: d.label,
                      title: titleMatch ? titleMatch[1] : '',
                      chars: d.rawArgs.length,
                      done: false,
                    }),
                  });
                }
              }
            } else if (part.type === 'tool-call') {
              const d = activeDrafts.get(part.toolCallId);
              if (d) {
                activeDrafts.delete(part.toolCallId);
                await safeWriteSSE({
                  event: 'widget_draft',
                  data: JSON.stringify({ id: part.toolCallId, done: true }),
                });
              }
            } else if (part.type === 'step-finish') {
              passSteps += 1;
              stepsCount += 1;
              toolSchemaTokensEst += perStepSchemaEst;
              if (Number.isFinite(part.usage?.promptTokens)) {
                inputTokens = (inputTokens || 0) + part.usage.promptTokens;
              }
              if (Number.isFinite(part.usage?.completionTokens)) {
                outputTokens = (outputTokens || 0) + part.usage.completionTokens;
              }
            } else if (part.type === 'finish') {
              if (passSteps === 0) {
                stepsCount += 1;
                toolSchemaTokensEst += perStepSchemaEst;
              }
              if (inputTokens === null && Number.isFinite(part.usage?.promptTokens)) {
                inputTokens = part.usage.promptTokens;
              }
              if (outputTokens === null && Number.isFinite(part.usage?.completionTokens)) {
                outputTokens = part.usage.completionTokens;
              }
            } else if (part.type === 'error') {
              throw part.error instanceof Error ? part.error : new Error(String(part.error));
            }
          }

          return { text: passText, passReasoning };
        };

        const runPassWithToolFallback = async (opts: {
          messages: CoreMessage[];
          toolsMap: Record<string, CoreTool>;
          useTools: boolean;
          streamTextToClient: boolean;
          maxSteps?: number;
        }): Promise<{ text: string; passReasoning: string }> => {
          try {
            return await runModelPass(opts);
          } catch (firstErr) {
            if (
              opts.useTools &&
              Object.keys(opts.toolsMap).length > 0 &&
              !fullText &&
              !abortController.signal.aborted &&
              isUnsupportedToolsError(firstErr)
            ) {
              await pushStatus('当前模型不支持工具调用，已自动切换纯对话模式继续回答...');
              return await runModelPass({ ...opts, useTools: false });
            }
            throw firstErr;
          }
        };

        if (mode === 'deepen' && deepenDraftContent) {
          await pushStatus('✦ 正在基于原回答进行二次深想与全面升级...');
          await appendReasoningHeader('二次深想（升级重审）');
          const deepenMessages: CoreMessage[] = [
            ...coreMessages,
            { role: 'assistant', content: deepenDraftContent },
            { role: 'user', content: buildDeepenPrompt('posthoc') },
          ];
          await runPassWithToolFallback({
            messages: deepenMessages,
            toolsMap: sortedTools,
            useTools: hasTools,
            streamTextToClient: true,
          });
          deepThinkMeta = { mode: 'deepen', passes: 2 };
        } else if (multiThinkMode === 'auto') {
          passWidgetBuffer = [];
          passExecutedSideEffectNotes = [];
          await pushStatus('✦ 智能深想 · 第 1 遍推理与起草中...');
          await appendReasoningHeader('第 1 遍思考');
          const pass1 = await runPassWithToolFallback({
            messages: coreMessages,
            toolsMap: sortedTools,
            useTools: hasTools,
            streamTextToClient: false,
          });

          const hasPendingApproval = collectedWidgets.some(
            (w) => w.type === 'approval' && w.status === 'pending'
          );
          let needRefine = false;
          let checkNote = '';

          if (
            !abortController.signal.aborted &&
            pass1.text.trim().length >= 40 &&
            !hasPendingApproval
          ) {
            await pushStatus('✦ 正在快速自评完整度，判断是否需要二次深想...');
            try {
              const checkModel = createLanguageModel(provider, modelId, proxyUrl, 'off', {
                cacheKey,
                telemetry: cacheTelemetry,
              });
              const checkOpts = buildProviderOptions(provider.kind, modelId, 'off');
              const checkRes = await generateText({
                model: checkModel,
                system: systemPrompt,
                maxTokens: 140,
                ...(checkOpts
                  ? {
                      providerOptions: checkOpts as Parameters<typeof generateText>[0]['providerOptions'],
                    }
                  : {}),
                messages: [
                  ...coreMessages,
                  { role: 'assistant', content: pass1.text },
                  { role: 'user', content: SELF_CHECK_PROMPT },
                ],
                abortSignal: abortController.signal,
              });
              if (Number.isFinite(checkRes.usage?.promptTokens)) {
                inputTokens = (inputTokens || 0) + (checkRes.usage?.promptTokens || 0);
              }
              if (Number.isFinite(checkRes.usage?.completionTokens)) {
                outputTokens = (outputTokens || 0) + (checkRes.usage?.completionTokens || 0);
              }
              const verdict = (checkRes.text || '').trim();
              if (/^REFINE\b/i.test(verdict)) {
                needRefine = true;
                checkNote = verdict
                  .replace(/^REFINE\s*[:：-]?\s*/i, '')
                  .replace(/\s+/g, ' ')
                  .trim()
                  .slice(0, 140);
              }
            } catch {
              needRefine = false;
            }
          }

          if (needRefine && !abortController.signal.aborted) {
            passWidgetBuffer = null;
            await pushStatus(
              `✦ 发现可深化点${checkNote ? `（${checkNote.slice(0, 34)}）` : ''}，自动进入第 2 遍深想...`
            );
            await appendReasoningHeader(
              `第 2 遍自动深想${checkNote ? ` · 聚焦：${checkNote.slice(0, 48)}` : ''}`
            );
            const pass2Messages: CoreMessage[] = [
              ...coreMessages,
              { role: 'assistant', content: pass1.text },
              {
                role: 'user',
                content: buildDeepenPrompt('auto', checkNote, passExecutedSideEffectNotes),
              },
            ];
            await runPassWithToolFallback({
              messages: pass2Messages,
              toolsMap: sortedTools,
              useTools: hasTools,
              streamTextToClient: true,
            });
            deepThinkMeta = {
              mode: 'auto',
              passes: 2,
              autoTriggered: true,
              checkNote: checkNote || undefined,
            };
          } else {
            const buffered = passWidgetBuffer || [];
            passWidgetBuffer = null;
            for (const w of buffered) {
              await pushWidget(w);
            }
            fullText = pass1.text;
            runEntry.content = fullText;
            runEntry.status = '';
            if (fullText) {
              await safeWriteSSE({ event: 'text', data: JSON.stringify({ delta: fullText }) });
            }
            deepThinkMeta = { mode: 'auto', passes: 1, autoTriggered: false };
          }
        } else if (multiThinkMode === 'x2' || multiThinkMode === 'x3') {
          const totalPasses = multiThinkMode === 'x3' ? 3 : 2;
          let latestDraft = '';
          const hasReadOnly = Object.keys(readOnlyTools).length > 0;

          for (let p = 1; p < totalPasses; p++) {
            if (abortController.signal.aborted) break;
            await pushStatus(`✦ 接力深想 · 第 ${p}/${totalPasses} 遍推敲中...`);
            await appendReasoningHeader(`第 ${p}/${totalPasses} 遍推敲`);
            const passMsgs: CoreMessage[] =
              p === 1
                ? coreMessages
                : [
                    ...coreMessages,
                    { role: 'assistant', content: latestDraft },
                    {
                      role: 'user',
                      content: buildDeepenPrompt('manual', undefined, undefined, p, totalPasses),
                    },
                  ];
            const draftRes = await runPassWithToolFallback({
              messages: passMsgs,
              toolsMap: readOnlyTools,
              useTools: hasReadOnly,
              streamTextToClient: false,
              maxSteps: 3,
            });
            if (draftRes.text.trim()) {
              latestDraft = draftRes.text;
            }
          }

          if (!abortController.signal.aborted) {
            await pushStatus(`✦ 接力深想 · 第 ${totalPasses}/${totalPasses} 遍整合终稿...`);
            await appendReasoningHeader(`第 ${totalPasses}/${totalPasses} 遍终稿整合`);
            const finalMsgs: CoreMessage[] = latestDraft
              ? [
                  ...coreMessages,
                  { role: 'assistant', content: latestDraft },
                  {
                    role: 'user',
                    content: buildDeepenPrompt(
                      'manual',
                      undefined,
                      undefined,
                      totalPasses,
                      totalPasses
                    ),
                  },
                ]
              : coreMessages;
            await runPassWithToolFallback({
              messages: finalMsgs,
              toolsMap: sortedTools,
              useTools: hasTools,
              streamTextToClient: true,
            });
          }
          deepThinkMeta = { mode: multiThinkMode, passes: totalPasses };
        } else {
          await runPassWithToolFallback({
            messages: coreMessages,
            toolsMap: sortedTools,
            useTools: hasTools,
            streamTextToClient: true,
          });
        }

        // Also parse any inline ```pocketui ... ``` declarative blocks
        if (fullText.includes('```pocketui')) {
          const parsedInline = extractInlinePocketUiWidgets(fullText);
          if (parsedInline.widgets.length > 0) {
            fullText = parsedInline.cleanText;
            for (const w of parsedInline.widgets) {
              await pushWidget(w);
            }
          }
        }

        // Optional Thinking-Box Verification Pass: local Python/SymPy compute check or cross-model council review
        const hasPendingApprovalForVerify = collectedWidgets.some(
          (w) => w.type === 'approval' && w.status === 'pending'
        );
        if (
          verifyMode !== 'off' &&
          !abortController.signal.aborted &&
          fullText.trim().length >= 30 &&
          !hasPendingApprovalForVerify
        ) {
          await pushStatus(
            verifyMode === 'compute'
              ? '✓ 正在后台运行本地 Python 数值/符号验算...'
              : '✓ 正在后台调用审稿搭档模型交叉核验...'
          );

          const vRes =
            verifyMode === 'compute'
              ? await runComputeVerification({
                  provider,
                  modelId,
                  proxyUrl,
                  conversationId: conv?.id || null,
                  userQuestion: latestUserText,
                  draftAnswer: fullText,
                  signal: abortController.signal,
                })
              : await runCouncilVerification({
                  mainProvider: provider,
                  mainModelId: modelId,
                  proxyUrl,
                  conversationId: conv?.id || null,
                  userQuestion: latestUserText,
                  draftAnswer: fullText,
                  signal: abortController.signal,
                });

          verifyMeta = vRes.meta;

          if (vRes.verdict === 'fail' && vRes.issues.length > 0 && !abortController.signal.aborted) {
            await pushStatus(
              `✓ 揪出 ${vRes.issues.length} 处待修正问题，正在静默重写终稿...`
            );
            const repairPrompt = [
              verifyMode === 'compute'
                ? '后台本地 Python 数值/逻辑验算发现了以下不一致，请逐项核查并重新计算：'
                : `交叉审稿模型（${verifyMeta.reviewerModel || 'reviewer'}）发现了以下客观硬伤，请逐项修正：`,
              ...vRes.issues.map((item) => `- ${item}`),
              verifyMeta.pythonOutput
                ? `\n验算输出参考：\n\`\`\`\n${verifyMeta.pythonOutput.slice(0, 800)}\n\`\`\``
                : '',
              '\n请直接输出修正后的**完整最终回答**（不要提及“初稿/审稿人/报错重写”，呈现为一气呵成的准确终稿）。',
            ]
              .filter(Boolean)
              .join('\n');

            try {
              const draftBeforeRepair = fullText;
              const repairedRes = await runPassWithToolFallback({
                messages: [
                  ...coreMessages,
                  { role: 'assistant', content: draftBeforeRepair },
                  { role: 'user', content: repairPrompt },
                ],
                toolsMap: sortedTools,
                useTools: false,
                streamTextToClient: false,
              });
              const repairedText = (repairedRes.text || '').trim();
              if (repairedText && repairedText.length >= 20) {
                fullText = repairedText;
                runEntry.content = fullText;
                verifyMeta = {
                  ...verifyMeta,
                  status: 'repaired',
                  repaired: true,
                  note: `发现并已自动修正 ${vRes.issues.length} 处问题`,
                };
                await safeWriteSSE({
                  event: 'replace_text',
                  data: JSON.stringify({ content: fullText }),
                });
              }
            } catch {
              verifyMeta = {
                ...verifyMeta,
                status: 'error',
                note: '检测到问题但自动修订未完成，请展开查看详情',
              };
            }
          }
          await pushStatus('');
        }

        costDetail = calculateCostDetail({
          providerId: provider.id,
          modelId,
          inputTokens: inputTokens || 0,
          outputTokens: outputTokens || 0,
          cachedInputTokens: cacheTelemetry.cachedInputTokens,
          providerCurrency: provider.billing_currency || 'USD',
          providerMultiplier: provider.billing_multiplier ?? 1,
          steps: Math.max(1, stepsCount),
          toolSchemaTokensEst,
          toolsEnabled: actualToolsUsed,
        });

        costCny = recordUsage({
          conversationId: conv?.id || null,
          providerId: provider.id,
          providerName: provider.name,
          modelId,
          inputTokens: inputTokens || 0,
          outputTokens: outputTokens || 0,
          cachedInputTokens: cacheTelemetry.cachedInputTokens,
          providerCurrency: provider.billing_currency || 'USD',
          providerMultiplier: provider.billing_multiplier ?? 1,
        });
      }
      if (body.deepResearch && !costDetail) {
        costDetail = calculateCostDetail({
          providerId: provider.id,
          modelId,
          inputTokens: inputTokens || 0,
          outputTokens: outputTokens || 0,
          cachedInputTokens: 0,
          providerCurrency: provider.billing_currency || 'USD',
          providerMultiplier: provider.billing_multiplier ?? 1,
          steps: 3,
          toolSchemaTokensEst: 0,
          toolsEnabled: false,
        });
        costCny = costDetail.totalCny;
      }
    } catch (err) {
      failed = true;
      if (!abortController.signal.aborted) {
        const message = err instanceof Error ? err.message : String(err);
        if (!fullText) {
          fullText = `> ⚠️ 请求失败：${message}`;
        }
        await safeWriteSSE({ event: 'error', data: JSON.stringify({ error: message }) });
      }
    } finally {
      clearTimeout(safetyTimer);
      runEntry.done = true;
      if (!isTemporary && conv) {
        if (activeRunsByConv.get(conv.id)?.assistantId === assistantId) {
          activeRunsByConv.delete(conv.id);
        }
        activeRunsByAssistant.delete(assistantId);
        db.prepare(
          `UPDATE messages
           SET content = ?, reasoning = ?, reasoning_ms = ?, deep_think_meta_json = ?, verify_meta_json = ?, widgets_json = ?, citations_json = ?, input_tokens = ?, output_tokens = ?, cost_cny = ?, cost_detail_json = ?
           WHERE id = ?`
        ).run(
          fullText,
          fullReasoning,
          reasoningMs,
          deepThinkMeta ? JSON.stringify(deepThinkMeta) : null,
          verifyMeta ? JSON.stringify(verifyMeta) : null,
          JSON.stringify(collectedWidgets),
          JSON.stringify(collectedCitations),
          inputTokens,
          outputTokens,
          costCny,
          costDetail ? JSON.stringify(costDetail) : null,
          assistantId
        );
        upsertMessageFts(assistantId, conv.id, fullText);
        db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(Date.now(), conv.id);

        // Background 50~100 char locked thought summary — STRICTLY only when upstream exposed chain-of-thought (fullReasoning)!
        // Closed-CoT APIs (empty fullReasoning) cleanly skip with zero wasted helper calls & full prompt caching.
        if (!failed && thoughtSummaryEnabled && fullReasoning.trim().length > 0) {
          void startThoughtSummaryJob({
            assistantId,
            conversationId: conv.id,
            provider,
            modelId,
            proxyUrl,
            userText: latestUserText,
            rawReasoning: fullReasoning,
          }).catch(() => {});
        }

        // Background durable personal learning memory extraction (strictly non-temporary, zero latency!)
        if (!failed && memoryEnabled && latestUserText.trim().length >= 14) {
          void distillAutoMemory({
            conversationId: conv.id,
            userText: latestUserText,
            assistantText: fullText,
            projectId: effectiveProjectId,
            proxyUrl,
          }).catch(() => {});
        }

        // Async smart auto-title on first turn using user's chosen title/summary helper model
        if (
          isFirstTurnOfNewConv &&
          !failed &&
          (latestUserText.trim().length >= 2 || attachmentRefs.length > 0) &&
          fullText.trim().length > 8
        ) {
          const targetConvId = conv.id;
          const titlePromptText =
            latestUserText.trim() || `附件：${attachmentRefs.map((a) => a.filename).join('、')}`;
          const titleJob = generateAutoConversationTitle({
            conversationId: targetConvId,
            userText: titlePromptText,
            assistantText: fullText,
            fallbackProvider: provider,
            fallbackModelId: modelId,
            proxyUrl,
          }).catch(() => null);

          // Wait up to 1.5s to push live title over SSE before stream ends; if slower, it still saves cleanly in DB
          const liveTitle = await Promise.race([
            titleJob,
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
          ]);
          if (liveTitle) {
            await safeWriteSSE({
              event: 'title',
              data: JSON.stringify({ conversationId: targetConvId, title: liveTitle }),
            });
          }
        }
      }

      const freshContextInfo =
        !isTemporary && conv
          ? estimateActiveContextInfo(
              conv,
              getActiveChain(getConversationMessages(conv.id), assistantId)
            )
          : null;

      await safeWriteSSE({
        event: 'done',
        data: JSON.stringify({
          id: assistantId,
          content: fullText,
          reasoning: fullReasoning,
          reasoningMs,
          deepThinkMeta,
          verifyMeta,
          widgets: collectedWidgets,
          citations: collectedCitations,
          inputTokens,
          outputTokens,
          costCny,
          costDetail,
          contextInfo: freshContextInfo,
          failed,
        }),
      });
    }
  });
});
