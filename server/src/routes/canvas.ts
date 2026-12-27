import { streamText } from 'ai';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { db, getMeta, recordUsage, type ProviderRow } from '../db.js';
import { createLanguageModel } from '../providers.js';

export const canvasRoutes = new Hono();

/**
 * Partial inline Canvas refinement (C01):
 * User highlights a passage in Canvas and asks to explain simpler / give example / polish / add derivation.
 */
canvasRoutes.post('/canvas/refine', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    fullContent?: string;
    selectedText?: string;
    instruction?: string;
    providerId?: string | null;
    modelId?: string | null;
  };

  const fullContent = String(body.fullContent || '');
  const selectedText = String(body.selectedText || '').trim();
  const instruction = String(body.instruction || '').trim();

  if (!selectedText || !instruction) {
    return c.json({ error: '缺少选中文本或精修指令' }, 400);
  }

  const providerId = body.providerId || getMeta('default_provider_id');
  const modelId = body.modelId || getMeta('default_model_id');
  if (!providerId || !modelId) {
    return c.json({ error: '请先选择可用的模型供应商' }, 400);
  }
  const provider = db
    .prepare('SELECT * FROM providers WHERE id = ? AND enabled = 1')
    .get(providerId) as unknown as ProviderRow | undefined;
  if (!provider) return c.json({ error: '供应商不可用' }, 400);

  return streamSSE(c, async (stream) => {
    const abortController = new AbortController();
    stream.onAbort(() => abortController.abort());

    let output = '';
    try {
      const model = createLanguageModel(provider, modelId, getMeta('proxy_url'));
      const result = streamText({
        model,
        abortSignal: abortController.signal,
        system: `你正在协同编辑一份无纸化学习笔记（Canvas 模式）。
请严格只输出「修改后的目标段落」本身，以便直接替换用户选中的原段落：
- 不要输出“好的，修改如下：”等客套话；
- 不要把整篇文档重复一遍，只返回替换选中片段的新 Markdown 内容；
- 保持与上下文一致的格式、标题层级和 LaTeX 数学公式规范。`,
        prompt: `完整文档上下文（仅供参考）：
\`\`\`markdown
${fullContent.slice(0, 8000)}
\`\`\`

用户选中的待改写片段：
"""
${selectedText}
"""

用户的修改要求：${instruction}`,
      });

      let inTok = 0;
      let outTok = 0;
      for await (const part of result.fullStream) {
        if (part.type === 'text-delta') {
          output += part.textDelta;
          await stream.writeSSE({
            event: 'text',
            data: JSON.stringify({ delta: part.textDelta }),
          });
        } else if (part.type === 'finish') {
          inTok = part.usage?.promptTokens || 0;
          outTok = part.usage?.completionTokens || 0;
        } else if (part.type === 'error') {
          throw part.error instanceof Error ? part.error : new Error(String(part.error));
        }
      }

      recordUsage({
        conversationId: null,
        providerId: provider.id,
        providerName: provider.name,
        modelId,
        inputTokens: inTok,
        outputTokens: outTok,
      });

      await stream.writeSSE({
        event: 'done',
        data: JSON.stringify({ text: output }),
      });
    } catch (err) {
      if (!abortController.signal.aborted) {
        await stream.writeSSE({
          event: 'error',
          data: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
        });
      }
    }
  });
});
