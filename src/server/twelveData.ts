import type { Candle, ForexPair, Timeframe } from '../types/forex.ts';

const TWELVEDATA_BASE_URL = 'https://api.twelvedata.com';

const TIMEFRAME_INTERVAL_MAP: Record<Timeframe, string> = {
  M5: '5min',
  M15: '15min',
  H1: '1h',
  H4: '4h',
  D1: '1day',
};

export type TwelveDataInterval = '1min' | '5min' | '15min' | '30min' | '1h' | '4h' | '1day';

export function getTwelveDataApiKey(): string | undefined {
  const key = process.env.TWELVEDATA_API_KEY?.trim();
  return key ? key : undefined;
}

export function isTwelveDataConfigured(): boolean {
  return Boolean(getTwelveDataApiKey());
}

export function mapTimeframeToTwelveDataInterval(tf: Timeframe): TwelveDataInterval {
  return TIMEFRAME_INTERVAL_MAP[tf] as TwelveDataInterval;
}

function parseTwelveDataUtcTime(rawDatetime: string): number {
  const trimmed = rawDatetime.trim();
  if (!trimmed) return NaN;
  const isoCandidate = trimmed.includes('T')
    ? trimmed.endsWith('Z')
      ? trimmed
      : `${trimmed}Z`
    : trimmed.includes(' ')
      ? `${trimmed.replace(' ', 'T')}Z`
      : `${trimmed}T00:00:00Z`;
  return Math.floor(Date.parse(isoCandidate) / 1000);
}

async function fetchTwelveDataJson(
  endpointPath: string,
  params: Record<string, string | number>,
): Promise<Record<string, unknown>> {
  const apiKey = getTwelveDataApiKey();
  if (!apiKey) {
    throw new Error(
      'TWELVEDATA_API_KEY is not configured in server secrets. Add TWELVEDATA_API_KEY in Settings -> Secrets.',
    );
  }

  const url = new URL(`${TWELVEDATA_BASE_URL}${endpointPath}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, String(v));
  }

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      Authorization: `apikey ${apiKey}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(9000),
  });

  if (!response.ok) {
    throw new Error(`Twelve Data upstream returned HTTP ${response.status}`);
  }

  const data = (await response.json()) as Record<string, unknown>;
  if (data.status === 'error') {
    const message =
      typeof data.message === 'string'
        ? data.message
        : 'Twelve Data returned an error response.';
    throw new Error(message);
  }
  return data;
}

export interface TwelveDataTimeSeriesResult {
  symbol: string;
  interval: string;
  meta: Record<string, unknown>;
  candles: Candle[];
}

const timeSeriesCache = new Map<
  string,
  { fetchedAtMs: number; result: TwelveDataTimeSeriesResult }
>();

export async function fetchTwelveDataTimeSeries(params: {
  symbol: string;
  interval: TwelveDataInterval;
  outputsize?: number;
  cacheTtlMs?: number;
}): Promise<TwelveDataTimeSeriesResult> {
  const cleanSymbol = params.symbol.trim().toUpperCase();
  const outputsize = Math.min(200, Math.max(10, params.outputsize ?? 120));
  const cacheTtlMs = params.cacheTtlMs ?? 90_000;
  const cacheKey = `${cleanSymbol}:${params.interval}:${outputsize}`;

  const cached = timeSeriesCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAtMs < cacheTtlMs) {
    return cached.result;
  }

  const payload = await fetchTwelveDataJson('/time_series', {
    symbol: cleanSymbol,
    interval: params.interval,
    outputsize,
    timezone: 'UTC',
    order: 'ASC',
    format: 'JSON',
  });

  const values = Array.isArray(payload.values) ? payload.values : [];
  const byTime = new Map<number, Candle>();

  for (const row of values) {
    if (!row || typeof row !== 'object') continue;
    const r = row as {
      datetime?: unknown;
      open?: unknown;
      high?: unknown;
      low?: unknown;
      close?: unknown;
      volume?: unknown;
    };
    const time = typeof r.datetime === 'string' ? parseTwelveDataUtcTime(r.datetime) : NaN;
    const open = Number(r.open);
    const high = Number(r.high);
    const low = Number(r.low);
    const close = Number(r.close);
    const rawVol = Number(r.volume);
    if (
      !Number.isFinite(time) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      continue;
    }

    const volume =
      Number.isFinite(rawVol) && rawVol > 0
        ? Math.round(rawVol)
        : Math.max(50, Math.round(500 + Math.abs(high - low) * 8000));

    byTime.set(time, { time, open, high, low, close, volume });
  }

  const candles = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  const meta =
    payload.meta && typeof payload.meta === 'object'
      ? (payload.meta as Record<string, unknown>)
      : { symbol: cleanSymbol, interval: params.interval };

  const result: TwelveDataTimeSeriesResult = {
    symbol: cleanSymbol,
    interval: params.interval,
    meta,
    candles,
  };

  if (candles.length > 0) {
    timeSeriesCache.set(cacheKey, { fetchedAtMs: Date.now(), result });
  }
  return result;
}

export async function fetchTwelveDataBatchPrices(
  pairs: ForexPair[],
): Promise<Partial<Record<ForexPair, number>>> {
  if (!isTwelveDataConfigured() || pairs.length === 0) return {};

  const payload = await fetchTwelveDataJson('/price', {
    symbol: pairs.join(','),
  });

  const prices: Partial<Record<ForexPair, number>> = {};
  if (pairs.length === 1 && payload.price !== undefined) {
    const val = Number(payload.price);
    if (Number.isFinite(val) && val > 0) prices[pairs[0]] = val;
    return prices;
  }

  for (const pair of pairs) {
    const entry = payload[pair];
    if (entry && typeof entry === 'object' && 'price' in entry) {
      const val = Number((entry as { price?: unknown }).price);
      if (Number.isFinite(val) && val > 0) {
        prices[pair] = val;
      }
    }
  }
  return prices;
}
