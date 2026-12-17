import type { Candle, ForexPair } from '../types/forex.ts';

export const FASTFOREX_MCP_URL = 'https://mcp.fastforex.io/mcp';

export function getFastForexApiKey(): string | undefined {
  const key = process.env.FASTFOREX_API_KEY?.trim();
  return key ? key : undefined;
}

export function isFastForexMcpConfigured(): boolean {
  return Boolean(getFastForexApiKey());
}

export interface RemoteMcpRpcResult {
  payload: Record<string, unknown>;
  sessionId?: string;
}

export async function callRemoteMcpJsonRpc(params: {
  url: URL;
  method: string;
  rpcParams?: Record<string, unknown>;
  extraHeaders?: Record<string, string>;
  sessionId?: string;
  isNotification?: boolean;
}): Promise<RemoteMcpRpcResult> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    ...(params.extraHeaders ?? {}),
  };

  if (params.sessionId) {
    headers['mcp-session-id'] = params.sessionId;
  }

  const rpcBody: Record<string, unknown> = {
    jsonrpc: '2.0',
    method: params.method,
    params: params.rpcParams ?? {},
  };
  if (!params.isNotification) {
    rpcBody.id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  const response = await fetch(params.url.toString(), {
    method: 'POST',
    headers,
    body: JSON.stringify(rpcBody),
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
  });

  const nextSessionId = response.headers.get('mcp-session-id') ?? params.sessionId;
  const text = await response.text();

  if (params.isNotification && response.ok) {
    return { payload: {}, sessionId: nextSessionId };
  }

  if (!response.ok) {
    throw new Error(`Remote MCP server returned HTTP ${response.status}: ${text.slice(0, 220)}`);
  }

  if (!text.trim()) {
    return { payload: {}, sessionId: nextSessionId };
  }

  const contentType = response.headers.get('content-type') ?? '';
  let jsonPayload: Record<string, unknown> | null = null;

  if (
    contentType.includes('text/event-stream') ||
    text.trimStart().startsWith('event:') ||
    text.trimStart().startsWith('data:')
  ) {
    const lines = text.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (line.startsWith('data:')) {
        const rawJson = line.slice('data:'.length).trim();
        if (!rawJson || rawJson === '[DONE]') continue;
        try {
          jsonPayload = JSON.parse(rawJson) as Record<string, unknown>;
          break;
        } catch {
          // Check earlier SSE frames
        }
      }
    }
  } else {
    try {
      jsonPayload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error('Remote MCP server did not return valid JSON-RPC output.');
    }
  }

  if (!jsonPayload) {
    throw new Error('No parseable JSON-RPC payload received from external MCP server.');
  }
  if (jsonPayload.error && typeof jsonPayload.error === 'object') {
    const errObj = jsonPayload.error as { message?: string };
    throw new Error(errObj.message || 'Remote MCP JSON-RPC returned an error.');
  }

  return { payload: jsonPayload, sessionId: nextSessionId };
}

export async function initializeRemoteMcpSession(
  url: URL,
  extraHeaders?: Record<string, string>,
): Promise<{ sessionId?: string; serverInfo?: Record<string, unknown> }> {
  let sessionId: string | undefined;
  let serverInfo: Record<string, unknown> | undefined;

  const initRes = await callRemoteMcpJsonRpc({
    url,
    method: 'initialize',
    rpcParams: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'aetherfx-mcp-client', version: '1.1.0' },
    },
    extraHeaders,
  });

  sessionId = initRes.sessionId;
  const resultObj = initRes.payload.result as Record<string, unknown> | undefined;
  if (resultObj?.serverInfo && typeof resultObj.serverInfo === 'object') {
    serverInfo = resultObj.serverInfo as Record<string, unknown>;
  }

  try {
    await callRemoteMcpJsonRpc({
      url,
      method: 'notifications/initialized',
      rpcParams: {},
      extraHeaders,
      sessionId,
      isNotification: true,
    });
  } catch {
    // Ignore if server does not accept initialized notification
  }

  return { sessionId, serverInfo };
}

let cachedFastForexSessionId: string | undefined;
let cachedFastForexServerInfo: Record<string, unknown> | undefined;

async function ensureFastForexSession(
  forceReset = false,
): Promise<{ sessionId?: string; serverInfo?: Record<string, unknown>; headers: Record<string, string>; url: URL }> {
  const apiKey = getFastForexApiKey();
  if (!apiKey) {
    throw new Error('FASTFOREX_API_KEY is not configured.');
  }
  const url = new URL(FASTFOREX_MCP_URL);
  const headers = {
    'X-API-Key': apiKey,
    Authorization: `Bearer ${apiKey}`,
  };

  if (forceReset || !cachedFastForexSessionId) {
    try {
      const init = await initializeRemoteMcpSession(url, headers);
      cachedFastForexSessionId = init.sessionId;
      cachedFastForexServerInfo = init.serverInfo;
    } catch {
      cachedFastForexSessionId = undefined;
    }
  }

  return {
    sessionId: cachedFastForexSessionId,
    serverInfo: cachedFastForexServerInfo,
    headers,
    url,
  };
}

async function callFastForexToolInternal(
  toolName: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const ctx = await ensureFastForexSession(false);
  try {
    const res = await callRemoteMcpJsonRpc({
      url: ctx.url,
      method: 'tools/call',
      rpcParams: { name: toolName, arguments: args },
      extraHeaders: ctx.headers,
      sessionId: ctx.sessionId,
    });
    return (res.payload.result ?? res.payload) as Record<string, unknown>;
  } catch {
    // Retry once with a fresh MCP session in case session expired
    const refreshed = await ensureFastForexSession(true);
    const retryRes = await callRemoteMcpJsonRpc({
      url: refreshed.url,
      method: 'tools/call',
      rpcParams: { name: toolName, arguments: args },
      extraHeaders: refreshed.headers,
      sessionId: refreshed.sessionId,
    });
    return (retryRes.payload.result ?? retryRes.payload) as Record<string, unknown>;
  }
}

export async function queryFastForexMcp(params: {
  action: 'discover' | 'call_tool';
  toolName?: string;
  arguments?: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
  const apiKey = getFastForexApiKey();
  if (!apiKey) {
    return {
      status: 'API_KEY_REQUIRED',
      endpoint: FASTFOREX_MCP_URL,
      message:
        'FASTFOREX_API_KEY is not configured in AI Studio Secrets. Add FASTFOREX_API_KEY in Settings -> Secrets to query https://mcp.fastforex.io/mcp.',
    };
  }

  if (params.action === 'call_tool' && params.toolName) {
    const result = await callFastForexToolInternal(params.toolName, params.arguments ?? {});
    return {
      status: 'OK',
      endpoint: FASTFOREX_MCP_URL,
      toolName: params.toolName,
      result,
    };
  }

  const ctx = await ensureFastForexSession(false);
  let listRes: RemoteMcpRpcResult;
  try {
    listRes = await callRemoteMcpJsonRpc({
      url: ctx.url,
      method: 'tools/list',
      rpcParams: {},
      extraHeaders: ctx.headers,
      sessionId: ctx.sessionId,
    });
  } catch {
    const refreshed = await ensureFastForexSession(true);
    listRes = await callRemoteMcpJsonRpc({
      url: refreshed.url,
      method: 'tools/list',
      rpcParams: {},
      extraHeaders: refreshed.headers,
      sessionId: refreshed.sessionId,
    });
  }

  const listResult = (listRes.payload.result ?? {}) as { tools?: unknown[] };
  return {
    status: 'OK',
    endpoint: FASTFOREX_MCP_URL,
    serverInfo: ctx.serverInfo ?? { name: 'fastforex-mcp' },
    tools: Array.isArray(listResult.tools) ? listResult.tools : [],
  };
}

function parseStructuredOrText(toolResult: Record<string, unknown>): Record<string, unknown> | null {
  if (toolResult.structuredContent && typeof toolResult.structuredContent === 'object') {
    return toolResult.structuredContent as Record<string, unknown>;
  }
  const content = Array.isArray(toolResult.content) ? toolResult.content : [];
  for (const item of content) {
    if (item && typeof item === 'object' && typeof (item as { text?: unknown }).text === 'string') {
      try {
        return JSON.parse((item as { text: string }).text) as Record<string, unknown>;
      } catch {
        // Not JSON
      }
    }
  }
  return null;
}

export interface FastForexQuoteUpdate {
  pair: ForexPair;
  bid: number;
  ask: number;
}

export async function fetchFastForexLiveQuotes(): Promise<FastForexQuoteUpdate[]> {
  if (!isFastForexMcpConfigured()) return [];

  const [fxRes, metalsRes] = await Promise.allSettled([
    callFastForexToolInternal('fx_quote', { pairs: 'EURUSD,GBPUSD,USDJPY,AUDUSD,USDCAD' }),
    callFastForexToolInternal('metals_quote', { instruments: 'XAUUSD' }),
  ]);

  const updates: FastForexQuoteUpdate[] = [];
  const symbolToPair: Record<string, ForexPair> = {
    EURUSD: 'EUR/USD',
    GBPUSD: 'GBP/USD',
    USDJPY: 'USD/JPY',
    AUDUSD: 'AUD/USD',
    USDCAD: 'USD/CAD',
    XAUUSD: 'XAU/USD',
  };

  for (const settled of [fxRes, metalsRes]) {
    if (settled.status !== 'fulfilled') continue;
    const parsed = parseStructuredOrText(settled.value);
    const quotes = parsed?.quotes;
    if (!quotes || typeof quotes !== 'object') continue;
    for (const [sym, qVal] of Object.entries(quotes as Record<string, unknown>)) {
      const pair = symbolToPair[sym];
      if (!pair || !qVal || typeof qVal !== 'object') continue;
      const bid = Number((qVal as { bid?: unknown }).bid);
      const ask = Number((qVal as { ask?: unknown }).ask);
      if (Number.isFinite(bid) && bid > 0 && Number.isFinite(ask) && ask > 0) {
        updates.push({ pair, bid, ask });
      }
    }
  }

  return updates;
}

export async function fetchFastForexOhlcCandles(
  pair: ForexPair,
  interval: 'PT1M' | 'PT1H' | 'P1D',
  limit = 100,
): Promise<Candle[]> {
  if (!isFastForexMcpConfigured()) return [];
  const symbol = pair.replace('/', '');
  const isGold = pair === 'XAU/USD';

  const raw = isGold
    ? await callFastForexToolInternal('metals_ohlc_time_series', {
        instrument: symbol,
        interval,
        limit,
      })
    : await callFastForexToolInternal('fx_ohlc_time_series', {
        pair: symbol,
        interval,
        limit,
      });

  const parsed = parseStructuredOrText(raw);
  const results = Array.isArray(parsed?.results) ? parsed.results : [];
  const seenTimes = new Set<number>();
  const candles: Candle[] = [];

  for (const row of results) {
    if (!row || typeof row !== 'object') continue;
    const r = row as { dtm?: unknown; o?: unknown; h?: unknown; l?: unknown; c?: unknown };
    const ms = typeof r.dtm === 'string' ? Date.parse(r.dtm) : NaN;
    const open = Number(r.o);
    const high = Number(r.h);
    const low = Number(r.l);
    const close = Number(r.c);
    if (
      !Number.isFinite(ms) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      continue;
    }
    const time = Math.floor(ms / 1000);
    if (seenTimes.has(time)) continue;
    seenTimes.add(time);
    candles.push({
      time,
      open,
      high,
      low,
      close,
      volume: Math.round(600 + Math.abs(high - low) * 10000),
    });
  }

  return candles.sort((a, b) => a.time - b.time);
}
