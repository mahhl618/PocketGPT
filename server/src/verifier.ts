import { generateText } from 'ai';
import { db, getMeta, recordUsage, type ProviderRow } from './db.js';
import { buildProviderOptions, createLanguageModel } from './providers.js';
import { runApprovedPython } from './python-runner.js';

export type VerifyMode = 'off' | 'compute' | 'council';

export interface VerifyMeta {
  mode: 'compute' | 'council';
  status: 'passed' | 'repaired' | 'skipped' | 'error';
  reviewerModel?: string;
  issuesFound?: string[];
  pythonOutput?: string;
  repaired?: boolean;
  note?: string;
  extraCostCny?: number;
}

export interface VerifyRunResult {
  verdict: 'pass' | 'fail' | 'skip' | 'error';
  issues: string[];
  meta: VerifyMeta;
}

const UNSAFE_PYTHON_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\b(subprocess|shutil|ctypes|socket|urllib|requests|http\.client|ftplib|smtplib|pathlib|importlib|__import__|multiprocessing)\b/,
    reason: '禁止导入系统或网络模块',
  },
  {
    pattern: /\b(eval|exec|compile)\s*\(/,
    reason: '禁止动态执行代码',
  },
  {
    pattern: /\bos\s*\.\s*(system|popen|remove|unlink|rmdir|rename|replace|chmod|chown|kill|exec)/,
    reason: '禁止文件系统/进程危险调用',
  },
  {
    pattern: /\bopen\s*\([^)]*['"][wa+x]/,
    reason: '验算脚本只允许只读计算',
  },
];

export function isSafeVerificationPython(code: string): { ok: boolean; reason?: string } {
  for (const rule of UNSAFE_PYTHON_PATTERNS) {
    if (rule.pattern.test(code)) {
      return { ok: false, reason: rule.reason };
    }
  }
  return { ok: true };
}

export function resolveVerifyReviewer(
  mainProvider: ProviderRow,
  mainModelId: string
): { provider: ProviderRow; modelId: string } {
  const prefProvId = (getMeta('verify_provider_id') || '').trim();
  const prefModelId = (getMeta('verify_model_id') || '').trim();
  if (prefProvId && prefModelId) {
    const prov = db
      .prepare('SELECT * FROM providers WHERE id = ? AND enabled = 1')
      .get(prefProvId) as unknown as ProviderRow | undefined;
    if (prov) {
      return { provider: prov, modelId: prefModelId };
    }
  }

  // Auto-select a strong model from a different provider / model family if available
  const allProviders = db
    .prepare('SELECT * FROM providers WHERE enabled = 1 ORDER BY created_at ASC')
    .all() as unknown as ProviderRow[];

  const flagshipRe =
    /reasoner|r1|v4|gpt-5|gpt-4|o3|o4|gemini-2\.5|gemini-3|gemini-4|pro|claude/i;

  const candidates: Array<{ provider: ProviderRow; modelId: string; score: number }> = [];
  for (const prov of allProviders) {
    let models: Array<{ id: string }> = [];
    try {
      models = JSON.parse(prov.models_json) as Array<{ id: string }>;
    } catch {
      continue;
    }
    for (const m of models) {
      const isSame = prov.id === mainProvider.id && m.id === mainModelId;
      if (isSame) continue;
      let score = 0;
      if (prov.id !== mainProvider.id) score += 20;
      if (flagshipRe.test(m.id)) score += 10;
      candidates.push({ provider: prov, modelId: m.id, score });
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    return { provider: candidates[0].provider, modelId: candidates[0].modelId };
  }

  return { provider: mainProvider, modelId: mainModelId };
}

function extractPythonBlock(text: string): string | null {
  const m = /```(?:python|py)\s*([\s\S]*?)```/i.exec(text);
  if (m && m[1].trim()) return m[1].trim();
  return null;
}

export async function runComputeVerification(params: {
  provider: ProviderRow;
  modelId: string;
  proxyUrl: string | null;
  conversationId: string | null;
  userQuestion: string;
  draftAnswer: string;
  signal: AbortSignal;
}): Promise<VerifyRunResult> {
  let extraCostCny = 0;
  let script = '';

  try {
    const model = createLanguageModel(params.provider, params.modelId, params.proxyUrl, 'off');
    const providerOptions = buildProviderOptions(params.provider.kind, params.modelId, 'off');
    const res = await generateText({
      model,
      maxTokens: 1400,
      abortSignal: params.signal,
      ...(providerOptions
        ? {
            providerOptions: providerOptions as Parameters<typeof generateText>[0]['providerOptions'],
          }
        : {}),
      system: `你是严谨的数值与逻辑验算助手。请判断下面问答是否包含可独立验算的数学公式、推导步骤、数值计算结果或可执行算法逻辑。
- 如果不包含（如纯人文概念、翻译、写作、闲聊），请**只输出**：SKIP
- 如果包含，请**只输出一个** \`\`\`python ... \`\`\` 短脚本（使用标准库 math / fractions / decimal / cmath，如需符号计算可用 try: import sympy except ImportError: ... 并用数值点检验兜底）。
- 禁止读写文件、禁止联网、禁止导入 subprocess/os/socket/requests。
- 全部断言通过时打印：VERIFY_PASS
- 只要发现任何数值/符号/边界不一致，打印：VERIFY_FAIL: <一句话说明具体差异与正确计算值>`,
      prompt: `【原问题】\n${params.userQuestion.slice(0, 1800)}\n\n【待验算回答】\n${params.draftAnswer.slice(0, 4200)}`,
    });

    extraCostCny = recordUsage({
      conversationId: params.conversationId,
      providerId: params.provider.id,
      providerName: params.provider.name,
      modelId: params.modelId,
      inputTokens: res.usage?.promptTokens || 0,
      outputTokens: res.usage?.completionTokens || 0,
      providerCurrency: params.provider.billing_currency || 'USD',
      providerMultiplier: params.provider.billing_multiplier ?? 1,
    });

    const raw = (res.text || '').trim();
    if (!raw || /^SKIP\b/i.test(raw)) {
      return {
        verdict: 'skip',
        issues: [],
        meta: {
          mode: 'compute',
          status: 'skipped',
          reviewerModel: 'Python 本地沙盒',
          note: '本轮不含可数值验算的公式或代码',
          extraCostCny,
        },
      };
    }

    const extracted = extractPythonBlock(raw);
    if (!extracted) {
      return {
        verdict: 'skip',
        issues: [],
        meta: {
          mode: 'compute',
          status: 'skipped',
          reviewerModel: 'Python 本地沙盒',
          note: '未生成可执行验算脚本',
          extraCostCny,
        },
      };
    }
    script = extracted;
  } catch (err) {
    return {
      verdict: 'error',
      issues: [],
      meta: {
        mode: 'compute',
        status: 'error',
        reviewerModel: 'Python 本地沙盒',
        note: err instanceof Error ? err.message.slice(0, 160) : '生成验算脚本失败',
        extraCostCny,
      },
    };
  }

  const safety = isSafeVerificationPython(script);
  if (!safety.ok) {
    return {
      verdict: 'skip',
      issues: [],
      meta: {
        mode: 'compute',
        status: 'skipped',
        reviewerModel: 'Python 本地沙盒',
        note: `验算脚本触发安全边界已跳过（${safety.reason}）`,
        extraCostCny,
      },
    };
  }

  const runRes = await runApprovedPython(script, '03-Exports/_verify');
  const combinedOut = [runRes.stdout.trim(), runRes.stderr.trim()].filter(Boolean).join('\n').slice(0, 1200);

  if (runRes.ok && /VERIFY_PASS/i.test(runRes.stdout) && !/VERIFY_FAIL/i.test(runRes.stdout)) {
    return {
      verdict: 'pass',
      issues: [],
      meta: {
        mode: 'compute',
        status: 'passed',
        reviewerModel: 'Python 本地沙盒',
        pythonOutput: combinedOut,
        note: 'Python 数值/逻辑反验全部通过',
        extraCostCny,
      },
    };
  }

  if (
    /VERIFY_FAIL/i.test(runRes.stdout) ||
    (runRes.exitCode !== 0 && /AssertionError|VERIFY_FAIL/i.test(combinedOut))
  ) {
    const failLines = combinedOut
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /VERIFY_FAIL|AssertionError/i.test(l))
      .map((l) => l.replace(/^VERIFY_FAIL\s*[:：-]?\s*/i, '').trim())
      .filter(Boolean)
      .slice(0, 5);
    const issues = failLines.length > 0 ? failLines : ['本地 Python 验算断言未通过'];
    return {
      verdict: 'fail',
      issues,
      meta: {
        mode: 'compute',
        status: 'repaired',
        reviewerModel: 'Python 本地沙盒',
        issuesFound: issues,
        pythonOutput: combinedOut,
        extraCostCny,
      },
    };
  }

  return {
    verdict: 'error',
    issues: [],
    meta: {
      mode: 'compute',
      status: 'error',
      reviewerModel: 'Python 本地沙盒',
      pythonOutput: combinedOut || undefined,
      note:
        runRes.exitCode === -1
          ? '当前设备未安装 Python 环境（Termux 可运行 pkg install python）'
          : '本地沙盒验算未正常得出结论',
      extraCostCny,
    },
  };
}

export async function runCouncilVerification(params: {
  mainProvider: ProviderRow;
  mainModelId: string;
  proxyUrl: string | null;
  conversationId: string | null;
  userQuestion: string;
  draftAnswer: string;
  signal: AbortSignal;
}): Promise<VerifyRunResult> {
  const reviewer = resolveVerifyReviewer(params.mainProvider, params.mainModelId);
  let extraCostCny = 0;

  try {
    const model = createLanguageModel(reviewer.provider, reviewer.modelId, params.proxyUrl, 'low');
    const providerOptions = buildProviderOptions(reviewer.provider.kind, reviewer.modelId, 'low');
    const res = await generateText({
      model,
      maxTokens: 1600,
      abortSignal: params.signal,
      ...(providerOptions
        ? {
            providerOptions: providerOptions as Parameters<typeof generateText>[0]['providerOptions'],
          }
        : {}),
      system: `你是严谨、克制的交叉核验助手（覆盖数理推导、代码逻辑、语言翻译与客观事实核查）。
请逐行审查下面主模型针对原问题的回答。**只抓客观硬伤**：
- 数学/物理公式错误、符号错误、跳步导致结论错误、漏掉关键定义域或边界条件；
- 代码逻辑 bug、API 误用、复杂度说错；
- 明显的事实幻觉、外语语法/译意硬伤。
不要对文风、排版、措辞偏好吹毛求疵！

输出格式（严格遵守）：
- 如果未发现客观硬伤：请**只回复**：PASS
- 如果确实发现客观硬伤：第一行写 ISSUES:，随后每行一条 "- <具体错处与正确结论>"（最多 4 条，每条简明扼要）。`,
      prompt: `【原问题】\n${params.userQuestion.slice(0, 2200)}\n\n【待审回答】\n${params.draftAnswer.slice(0, 5200)}`,
    });

    extraCostCny = recordUsage({
      conversationId: params.conversationId,
      providerId: reviewer.provider.id,
      providerName: reviewer.provider.name,
      modelId: reviewer.modelId,
      inputTokens: res.usage?.promptTokens || 0,
      outputTokens: res.usage?.completionTokens || 0,
      providerCurrency: reviewer.provider.billing_currency || 'USD',
      providerMultiplier: reviewer.provider.billing_multiplier ?? 1,
    });

    const raw = (res.text || '').trim();
    if (!raw) {
      return {
        verdict: 'error',
        issues: [],
        meta: {
          mode: 'council',
          status: 'error',
          reviewerModel: reviewer.modelId,
          note: '审稿模型未返回正文（可能触发长度或限流限制）',
          extraCostCny,
        },
      };
    }
    if (/^PASS\b/i.test(raw)) {
      return {
        verdict: 'pass',
        issues: [],
        meta: {
          mode: 'council',
          status: 'passed',
          reviewerModel: reviewer.modelId,
          note: `经 ${reviewer.modelId} 交叉核验，未发现硬伤`,
          extraCostCny,
        },
      };
    }

    const lines = raw
      .replace(/^ISSUES\s*[:：]?\s*/i, '')
      .split('\n')
      .map((l) => l.replace(/^[-*•\d.)、\s]+/, '').trim())
      .filter((l) => l.length >= 4)
      .slice(0, 5);

    if (lines.length === 0) {
      return {
        verdict: 'pass',
        issues: [],
        meta: {
          mode: 'council',
          status: 'passed',
          reviewerModel: reviewer.modelId,
          note: `经 ${reviewer.modelId} 交叉核验，未发现硬伤`,
          extraCostCny,
        },
      };
    }

    return {
      verdict: 'fail',
      issues: lines,
      meta: {
        mode: 'council',
        status: 'repaired',
        reviewerModel: reviewer.modelId,
        issuesFound: lines,
        extraCostCny,
      },
    };
  } catch (err) {
    return {
      verdict: 'error',
      issues: [],
      meta: {
        mode: 'council',
        status: 'error',
        reviewerModel: reviewer.modelId,
        note: err instanceof Error ? err.message.slice(0, 160) : '审稿模型调用失败',
        extraCostCny,
      },
    };
  }
}
