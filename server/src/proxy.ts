import { ProxyAgent, fetch as undiciFetch } from 'undici';

const agentCache = new Map<string, ProxyAgent>();

function getProxyAgent(proxyUrl: string): ProxyAgent {
  let agent = agentCache.get(proxyUrl);
  if (!agent) {
    agent = new ProxyAgent(proxyUrl);
    agentCache.set(proxyUrl, agent);
  }
  return agent;
}

export function createRoutedFetch(useProxy: boolean, proxyUrl: string | null): typeof fetch {
  const cleanProxy = (proxyUrl || '').trim();
  if (!useProxy || !cleanProxy) {
    return globalThis.fetch;
  }

  const dispatcher = getProxyAgent(cleanProxy);
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await undiciFetch(input as Parameters<typeof undiciFetch>[0], {
      ...(init as Parameters<typeof undiciFetch>[1]),
      dispatcher,
    });
    return res as unknown as Response;
  }) as typeof fetch;
}

export async function testProxyEndpoint(
  proxyUrl: string
): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const started = Date.now();
  try {
    const routedFetch = createRoutedFetch(true, proxyUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await routedFetch('https://www.gstatic.com/generate_204', {
        method: 'GET',
        signal: controller.signal,
      });
      return { ok: res.ok || res.status === 204, latencyMs: Date.now() - started };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
