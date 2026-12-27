import crypto from 'node:crypto';
import { generateText, streamText } from 'ai';
import { getMeta, recordUsage, type ProviderRow } from './db.js';
import { createLanguageModel } from './providers.js';
import { performWebSearch, type WebSearchResult } from './search.js';
import { writeVaultFile } from './vault.js';

export interface ResearchCitation {
  index: number;
  title: string;
  source: string;
  url?: string;
  excerpt: string;
  pageNum?: number;
  sectionTitle?: string;
  highlightText?: string;
}

export async function runDeepResearch(params: {
  query: string;
  provider: ProviderRow;
  modelId: string;
  abortSignal: AbortSignal;
  onStatus: (status: string) => Promise<void>;
  onReasoning: (delta: string, reasoningMs: number) => Promise<void>;
  onText: (delta: string) => Promise<void>;
  onCitations: (citations: ResearchCitation[]) => Promise<void>;
  onCanvasReady: (canvas: { id: string; title: string; content: string; vaultPath: string }) => Promise<void>;
}): Promise<{
  content: string;
  reasoning: string;
  reasoningMs: number;
  citations: ResearchCitation[];
  vaultPath: string;
  inputTokens: number;
  outputTokens: number;
}> {
  const proxyUrl = getMeta('proxy_url');
  const model = createLanguageModel(params.provider, params.modelId, proxyUrl);

  let totalIn = 0;
  let totalOut = 0;

  // Step 1: Decompose topic into 3 focused search queries
  await params.onStatus('深度研究 [1/3]：正在拆解研究问题与检索计划...');
  let subQueries: string[] = [params.query];
  try {
    const planRes = await generateText({
      model,
      abortSignal: params.abortSignal,
      system:
        '你是学术研究规划助手。请把用户的研究主题拆成 3 个简洁、互补、适合搜索引擎检索的关键词短语，每行输出 1 条，不要序号和多余解释。',
      prompt: params.query,
    });
    totalIn += planRes.usage?.promptTokens || 0;
    totalOut += planRes.usage?.completionTokens || 0;
    const parsed = planRes.text
      .split('\n')
      .map((l) => l.replace(/^[-*\d.、\s]+/, '').trim())
      .filter((l) => l.length >= 2)
      .slice(0, 3);
    if (parsed.length > 0) subQueries = parsed;
  } catch {
    subQueries = [params.query];
  }

  // Step 2: Parallel multi-query web search & deduplication
  await params.onStatus(
    `深度研究 [2/3]：正在多轮检索资料（${subQueries.join(' / ')}）...`
  );
  const allFound: WebSearchResult[] = [];
  const seenUrls = new Set<string>();

  const batches = await Promise.all(
    subQueries.map((q) => performWebSearch(q, 4).catch(() => [] as WebSearchResult[]))
  );
  for (const batch of batches) {
    for (const item of batch) {
      if (!seenUrls.has(item.url) && allFound.length < 10) {
        seenUrls.add(item.url);
        allFound.push(item);
      }
    }
  }

  const citations: ResearchCitation[] = allFound.map((r, idx) => ({
    index: idx + 1,
    title: r.title,
    source: r.source,
    url: r.url,
    excerpt: r.snippet,
  }));

  if (citations.length > 0) {
    await params.onCitations(citations);
  }

  // Step 3: Stream comprehensive cited study report
  await params.onStatus(
    `深度研究 [3/3]：已汇总 ${citations.length} 份来源，正在撰写带引用的结构化研究报告...`
  );

  const sourceBlock =
    citations.length > 0
      ? citations
          .map(
            (c) =>
              `[${c.index}] ${c.title} (${c.source})\nURL: ${c.url || ''}\n摘要: ${c.excerpt}`
          )
          .join('\n\n')
      : '（当前网络搜索未返回外部网页结果，请结合自身可靠知识做系统梳理，并在文末注明需进一步核验的要点。）';

  const result = streamText({
    model,
    abortSignal: params.abortSignal,
    system: `你是一位严谨的深度研究与学习报告撰稿人。
请根据下方提供的检索来源，为用户撰写一份结构清晰、适合无纸化复习的深度研究报告：
- 使用规范的 Markdown 标题层级、对比表格与 LaTeX 公式（如适用）；
- 在引用来源事实时，使用角标 [1]、[2] 标注对应出处；
- 报告包含：核心结论摘要、分维度深入解析、关键概念/对比表、进一步思考与延伸阅读建议。`,
    prompt: `研究主题：${params.query}\n\n已检索资料来源：\n${sourceBlock}`,
  });

  let fullText = '';
  let fullReasoning = '';
  let reasoningStartAt: number | null = null;
  let reasoningMs = 0;

  for await (const part of result.fullStream) {
    if (part.type === 'reasoning') {
      if (reasoningStartAt === null) reasoningStartAt = Date.now();
      fullReasoning += part.textDelta;
      reasoningMs = Date.now() - reasoningStartAt;
      await params.onReasoning(part.textDelta, reasoningMs);
    } else if (part.type === 'text-delta') {
      fullText += part.textDelta;
      await params.onText(part.textDelta);
    } else if (part.type === 'finish') {
      totalIn += part.usage?.promptTokens || 0;
      totalOut += part.usage?.completionTokens || 0;
    } else if (part.type === 'error') {
      throw part.error instanceof Error ? part.error : new Error(String(part.error));
    }
  }

  // Auto-save report into StudyVault/03-Exports/
  const safeName = params.query
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .slice(0, 32) || 'deep_research';
  const stamp = new Date().toISOString().slice(0, 10);
  const vaultPath = `03-Exports/研究报告_${safeName}_${stamp}.md`;
  const referencesMd =
    citations.length > 0
      ? `\n\n---\n\n## 参考来源\n` +
        citations.map((c) => `- [${c.index}] [${c.title}](${c.url || '#'}) — ${c.source}`).join('\n')
      : '';
  const reportFull = `# 深度研究：${params.query}\n\n${fullText}${referencesMd}`;

  try {
    writeVaultFile(vaultPath, reportFull, { allowOverwrite: true });
    await params.onCanvasReady({
      id: crypto.randomUUID(),
      title: `研究报告：${params.query.slice(0, 24)}`,
      content: reportFull,
      vaultPath,
    });
  } catch {
    // Non-fatal if vault write fails
  }

  recordUsage({
    conversationId: null,
    providerId: params.provider.id,
    providerName: params.provider.name,
    modelId: params.modelId,
    inputTokens: totalIn,
    outputTokens: totalOut,
  });

  return {
    content: fullText,
    reasoning: fullReasoning,
    reasoningMs,
    citations,
    vaultPath,
    inputTokens: totalIn,
    outputTokens: totalOut,
  };
}
