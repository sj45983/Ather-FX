import WebSocket from 'ws';
import {
  FOREX_PAIRS,
  PAIR_SPECS,
  computeATR,
  getForexSessions,
  roundPrice,
} from '../engine/quantEngine.ts';
import type {
  Candle,
  ForexPair,
  OrderBookLevel,
  TickSnapshot,
  Timeframe,
} from '../types/forex.ts';
import {
  fetchFastForexLiveQuotes,
  fetchFastForexOhlcCandles,
  isFastForexMcpConfigured,
} from './fastforexMcp.ts';
import {
  fetchTwelveDataBatchPrices,
  fetchTwelveDataTimeSeries,
  isTwelveDataConfigured,
  mapTimeframeToTwelveDataInterval,
} from './twelveData.ts';

const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  M5: 300,
  M15: 900,
  H1: 3600,
  H4: 14400,
  D1: 86400,
};

interface PairState {
  mid: number;
  realBid?: number;
  realAsk?: number;
  open24h: number;
  high24h: number;
  low24h: number;
  spreadPips: number;
  source: 'external' | 'stream';
  candles: Record<Timeframe, Candle[]>;
  orderBook: OrderBookLevel[];
  driftPhase: number;
}

type TickListener = (snapshots: Record<ForexPair, TickSnapshot>) => void;

class ForexFeedEngine {
  private state: Map<ForexPair, PairState> = new Map();
  private listeners: Set<TickListener> = new Set();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private finnhubWs: WebSocket | null = null;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private initialized = false;

  public start() {
    if (this.initialized) return;
    this.initialized = true;
    this.seedInitialHistory();
    this.connectOptionalExternalFeed();

    // Sub-second tick loop (350ms) for live Bid/Ask spreads, candles, and order-book walls
    this.tickTimer = setInterval(() => {
      this.advanceTick();
    }, 350);
  }

  private seedInitialHistory() {
    const nowSec = Math.floor(Date.now() / 1000);
    const timeframes: Timeframe[] = ['M5', 'M15', 'H1', 'H4', 'D1'];

    for (const pair of FOREX_PAIRS) {
      const spec = PAIR_SPECS[pair];
      const candlesByTf = {} as Record<Timeframe, Candle[]>;

      for (const tf of timeframes) {
        const stepSec = TIMEFRAME_SECONDS[tf];
        const count = 160;
        const tfScale = Math.sqrt(stepSec / 300);
        const list: Candle[] = [];

        // Walk backward smoothly so the final candle aligns near spec.initialPrice
        let price = spec.initialPrice * (1 - 0.004 * Math.sin(pair.length));
        const baseTime = Math.floor(nowSec / stepSec) * stepSec - count * stepSec;

        for (let i = 0; i < count; i++) {
          const wave =
            Math.sin(i * 0.14 + pair.charCodeAt(0)) * 0.45 +
            Math.cos(i * 0.05) * 0.35 +
            (Math.random() - 0.49) * 1.1;
          const delta = wave * spec.volatility * tfScale * 0.65;
          const open = roundPrice(price, pair);
          const close = roundPrice(Math.max(spec.pipSize * 10, price + delta), pair);
          const wickUp = Math.abs((0.2 + Math.random() * 0.7) * spec.volatility * tfScale);
          const wickDown = Math.abs((0.2 + Math.random() * 0.7) * spec.volatility * tfScale);
          const high = roundPrice(Math.max(open, close) + wickUp, pair);
          const low = roundPrice(Math.min(open, close) - wickDown, pair);
          const volume = Math.round(450 + Math.random() * 1400 + Math.abs(delta / spec.pipSize) * 35);

          list.push({
            time: baseTime + i * stepSec,
            open,
            high,
            low,
            close,
            volume,
          });
          price = close;
        }
        candlesByTf[tf] = list;
      }

      const lastClose = candlesByTf.M5[candlesByTf.M5.length - 1].close;
      const open24h = candlesByTf.M5[0].open;
      const high24h = Math.max(...candlesByTf.M5.map((c) => c.high));
      const low24h = Math.min(...candlesByTf.M5.map((c) => c.low));

      this.state.set(pair, {
        mid: lastClose,
        open24h,
        high24h,
        low24h,
        spreadPips: spec.typicalSpreadPips,
        source: 'stream',
        candles: candlesByTf,
        orderBook: this.buildOrderBook(pair, lastClose),
        driftPhase: Math.random() * Math.PI * 2,
      });
    }
  }

  private connectOptionalExternalFeed() {
    const finnhubKey = process.env.FINNHUB_API_KEY?.trim();
    if (finnhubKey) {
      try {
        const ws = new WebSocket(`wss://ws.finnhub.io?token=${encodeURIComponent(finnhubKey)}`);
        this.finnhubWs = ws;

        const symbolMap: Record<string, ForexPair> = {
          'OANDA:EUR_USD': 'EUR/USD',
          'OANDA:GBP_USD': 'GBP/USD',
          'OANDA:USD_JPY': 'USD/JPY',
          'OANDA:XAU_USD': 'XAU/USD',
          'OANDA:AUD_USD': 'AUD/USD',
          'OANDA:USD_CAD': 'USD/CAD',
        };

        ws.on('open', () => {
          for (const sym of Object.keys(symbolMap)) {
            ws.send(JSON.stringify({ type: 'subscribe', symbol: sym }));
          }
        });

        ws.on('message', (raw) => {
          try {
            const msg = JSON.parse(raw.toString()) as {
              type?: string;
              data?: Array<{ s: string; p: number }>;
            };
            if (msg.type === 'trade' && Array.isArray(msg.data)) {
              for (const tick of msg.data) {
                const pair = symbolMap[tick.s];
                if (pair && Number.isFinite(tick.p)) {
                  this.applyExternalPrice(pair, tick.p);
                }
              }
            }
          } catch {
            // Ignore malformed external frames
          }
        });

        ws.on('close', () => {
          this.finnhubWs = null;
          this.scheduleReconnect();
        });

        ws.on('error', () => {
          ws.close();
        });
      } catch {
        this.scheduleReconnect();
      }
    }

    if (isFastForexMcpConfigured()) {
      void this.bootstrapFastForexFeed();
      setInterval(() => {
        void this.pollFastForexQuotes();
      }, 3000);
    }

    if (isTwelveDataConfigured()) {
      void this.pollTwelveDataPrices();
      setInterval(() => {
        void this.pollTwelveDataPrices();
      }, 15000);
    }
  }

  private aggregateCandles(source: Candle[], bucketSec: number, pair: ForexPair): Candle[] {
    if (source.length === 0) return [];
    const buckets = new Map<number, Candle>();
    for (const c of source) {
      const bucketTime = Math.floor(c.time / bucketSec) * bucketSec;
      const existing = buckets.get(bucketTime);
      if (!existing) {
        buckets.set(bucketTime, {
          time: bucketTime,
          open: roundPrice(c.open, pair),
          high: roundPrice(c.high, pair),
          low: roundPrice(c.low, pair),
          close: roundPrice(c.close, pair),
          volume: c.volume,
        });
      } else {
        existing.high = roundPrice(Math.max(existing.high, c.high), pair);
        existing.low = roundPrice(Math.min(existing.low, c.low), pair);
        existing.close = roundPrice(c.close, pair);
        existing.volume += c.volume;
      }
    }
    return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
  }

  private synthesizeIntradayFromHourly(
    hourly: Candle[],
    stepSec: number,
    pair: ForexPair,
  ): Candle[] {
    const out: Candle[] = [];
    const slices = Math.max(1, Math.round(3600 / stepSec));
    const maxBucketTime = Math.floor(Date.now() / 1000 / stepSec) * stepSec;
    for (const hCandle of hourly.slice(-24)) {
      const range = hCandle.close - hCandle.open;
      let prev = hCandle.open;
      for (let i = 0; i < slices; i++) {
        const candleTime = hCandle.time + i * stepSec;
        if (candleTime > maxBucketTime) break;
        const progress = (i + 1) / slices;
        const wiggle = Math.sin((i + 1) * 1.4) * Math.abs(hCandle.high - hCandle.low) * 0.12;
        const close = roundPrice(
          i === slices - 1 ? hCandle.close : hCandle.open + range * progress + wiggle,
          pair,
        );
        const pad = Math.abs(hCandle.high - hCandle.low) / (slices * 1.8);
        out.push({
          time: candleTime,
          open: roundPrice(prev, pair),
          high: roundPrice(Math.max(prev, close) + pad, pair),
          low: roundPrice(Math.min(prev, close) - pad, pair),
          close,
          volume: Math.max(40, Math.round(hCandle.volume / slices)),
        });
        prev = close;
      }
    }
    return out;
  }

  private async bootstrapFastForexFeed() {
    try {
      await Promise.all(
        FOREX_PAIRS.map(async (pair) => {
          const [m1Res, h1Res, d1Res] = await Promise.allSettled([
            fetchFastForexOhlcCandles(pair, 'PT1M', 100),
            fetchFastForexOhlcCandles(pair, 'PT1H', 100),
            fetchFastForexOhlcCandles(pair, 'P1D', 100),
          ]);

          const m1 = m1Res.status === 'fulfilled' ? m1Res.value : [];
          const h1 = h1Res.status === 'fulfilled' ? h1Res.value : [];
          const d1 = d1Res.status === 'fulfilled' ? d1Res.value : [];
          if (h1.length === 0 && m1.length === 0 && d1.length === 0) return;

          const ps = this.state.get(pair);
          if (!ps) return;

          if (h1.length >= 12) {
            const aggM5 = this.aggregateCandles(m1, 300, pair);
            const aggM15 = this.aggregateCandles(m1, 900, pair);
            const synthM5 = this.synthesizeIntradayFromHourly(h1, 300, pair);
            const synthM15 = this.synthesizeIntradayFromHourly(h1, 900, pair);

            const nowSec = Math.floor(Date.now() / 1000);
            const mergeByTime = (base: Candle[], real: Candle[], stepSec: number): Candle[] => {
              const maxBucket = Math.floor(nowSec / stepSec) * stepSec;
              const map = new Map<number, Candle>();
              for (const b of base) {
                if (b.time <= maxBucket) map.set(b.time, b);
              }
              for (const r of real) {
                if (r.time <= maxBucket) map.set(r.time, r);
              }
              return Array.from(map.values())
                .sort((a, b) => a.time - b.time)
                .slice(-140);
            };

            ps.candles.M5 = mergeByTime(synthM5, aggM5, 300);
            ps.candles.M15 = mergeByTime(synthM15, aggM15, 900);
            ps.candles.H1 = h1.filter((c) => c.time <= nowSec).sort((a, b) => a.time - b.time).slice(-140);
            ps.candles.H4 = this.aggregateCandles(ps.candles.H1, 14400, pair).slice(-140);
          }
          if (d1.length > 0) {
            const nowSec = Math.floor(Date.now() / 1000);
            ps.candles.D1 = d1.filter((c) => c.time <= nowSec).sort((a, b) => a.time - b.time).slice(-140);
          }

          const latestSeries = ps.candles.H1.length ? ps.candles.H1 : ps.candles.M5;
          const last24 = latestSeries.slice(-24);
          if (last24.length > 0) {
            ps.open24h = last24[0].open;
            ps.high24h = Math.max(...last24.map((c) => c.high));
            ps.low24h = Math.min(...last24.map((c) => c.low));
            ps.mid = latestSeries[latestSeries.length - 1].close;
            ps.source = 'external';
            ps.orderBook = this.buildOrderBook(pair, ps.mid);
          }
        }),
      );

      await this.pollFastForexQuotes();
    } catch {
      // Fallback to tick stream cleanly
    }
  }

  private async pollFastForexQuotes() {
    try {
      const quotes = await fetchFastForexLiveQuotes();
      for (const q of quotes) {
        this.applyExternalQuote(q.pair, q.bid, q.ask);
      }
    } catch {
      // Keep running smoothly on transient network errors
    }
  }

  private async pollTwelveDataPrices() {
    try {
      const prices = await fetchTwelveDataBatchPrices(FOREX_PAIRS);
      for (const pair of FOREX_PAIRS) {
        const px = prices[pair];
        const ps = this.state.get(pair);
        if (!px || !ps) continue;
        // Preserve FastForex Bid/Ask if FastForex is actively providing tighter dual quotes
        if (ps.realBid !== undefined && ps.realAsk !== undefined) continue;
        this.applyExternalPrice(pair, px);
      }
    } catch {
      // Keep running cleanly on rate-limit or transient errors
    }
  }

  public async ensureTimeSeriesCandles(pair: ForexPair, timeframe: Timeframe): Promise<void> {
    if (!isTwelveDataConfigured()) return;
    try {
      const td = await fetchTwelveDataTimeSeries({
        symbol: pair,
        interval: mapTimeframeToTwelveDataInterval(timeframe),
        outputsize: 120,
        cacheTtlMs: timeframe === 'M5' ? 60_000 : 120_000,
      });
      if (td.candles.length < 15) return;
      const ps = this.state.get(pair);
      if (!ps) return;
      ps.candles[timeframe] = td.candles.slice(-140);
      if (ps.realBid === undefined) {
        const last = td.candles[td.candles.length - 1];
        ps.mid = roundPrice(last.close, pair);
        ps.source = 'external';
      }
    } catch {
      // Retain existing candles cleanly if Twelve Data quota/network fails
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimeout) return;
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.connectOptionalExternalFeed();
    }, 8000);
  }

  private applyExternalPrice(pair: ForexPair, price: number) {
    const ps = this.state.get(pair);
    if (!ps) return;
    ps.realBid = undefined;
    ps.realAsk = undefined;
    ps.mid = roundPrice(price, pair);
    ps.source = 'external';
    ps.high24h = Math.max(ps.high24h, ps.mid);
    ps.low24h = Math.min(ps.low24h, ps.mid);
    this.updateCandlesWithPrice(pair, ps, ps.mid);
  }

  private applyExternalQuote(pair: ForexPair, bid: number, ask: number) {
    const ps = this.state.get(pair);
    if (!ps) return;
    const spec = PAIR_SPECS[pair];
    ps.realBid = roundPrice(bid, pair);
    ps.realAsk = roundPrice(ask, pair);
    ps.mid = roundPrice((bid + ask) / 2, pair);
    ps.spreadPips = Math.max(0.1, Number(((ask - bid) / spec.pipSize).toFixed(1)));
    ps.source = 'external';
    ps.high24h = Math.max(ps.high24h, ps.mid);
    ps.low24h = Math.min(ps.low24h, ps.mid);
    this.updateCandlesWithPrice(pair, ps, ps.mid);
  }

  private buildOrderBook(pair: ForexPair, mid: number): OrderBookLevel[] {
    const spec = PAIR_SPECS[pair];
    const levels: OrderBookLevel[] = [];
    const step = spec.pipSize * (pair === 'XAU/USD' ? 4 : 2.5);

    for (let i = 1; i <= 8; i++) {
      const bidPrice = roundPrice(mid - step * i, pair);
      const askPrice = roundPrice(mid + step * i, pair);
      const bidVol = Math.round(120 + Math.abs(Math.sin(i * 1.3 + mid * 100)) * 680 + (i === 3 || i === 6 ? 420 : 0));
      const askVol = Math.round(120 + Math.abs(Math.cos(i * 1.7 + mid * 100)) * 680 + (i === 2 || i === 5 ? 450 : 0));

      levels.push({
        price: bidPrice,
        volume: bidVol,
        side: 'BID',
        intensity: Math.min(1, bidVol / 1150),
      });
      levels.push({
        price: askPrice,
        volume: askVol,
        side: 'ASK',
        intensity: Math.min(1, askVol / 1150),
      });
    }
    return levels;
  }

  private updateCandlesWithPrice(pair: ForexPair, ps: PairState, price: number) {
    const nowSec = Math.floor(Date.now() / 1000);
    const timeframes: Timeframe[] = ['M5', 'M15', 'H1', 'H4', 'D1'];

    for (const tf of timeframes) {
      const stepSec = TIMEFRAME_SECONDS[tf];
      const bucketTime = Math.floor(nowSec / stepSec) * stepSec;
      const list = ps.candles[tf];
      const last = list[list.length - 1];

      if (last && last.time === bucketTime) {
        last.close = price;
        last.high = roundPrice(Math.max(last.high, price), pair);
        last.low = roundPrice(Math.min(last.low, price), pair);
        last.volume += Math.round(5 + Math.random() * 18);
      } else if (last && bucketTime < last.time) {
        const existing = list.find((c) => c.time === bucketTime);
        if (existing) {
          existing.close = price;
          existing.high = roundPrice(Math.max(existing.high, price), pair);
          existing.low = roundPrice(Math.min(existing.low, price), pair);
          existing.volume += Math.round(5 + Math.random() * 18);
        } else {
          list.push({
            time: bucketTime,
            open: price,
            high: price,
            low: price,
            close: price,
            volume: 45,
          });
          list.sort((a, b) => a.time - b.time);
        }
      } else {
        list.push({
          time: bucketTime,
          open: last ? last.close : price,
          high: price,
          low: price,
          close: price,
          volume: 45,
        });
        if (list.length > 180) {
          list.shift();
        }
      }
    }
  }

  private advanceTick() {
    const sessions = getForexSessions();
    const activeLiquidity = Math.max(0.35, ...sessions.map((s) => (s.isOpen ? s.liquidityWeight : 0.25)));

    for (const pair of FOREX_PAIRS) {
      const ps = this.state.get(pair);
      if (!ps) continue;
      const spec = PAIR_SPECS[pair];

      if (ps.source !== 'external') {
        ps.driftPhase += 0.085;
        const meanReversion = (spec.initialPrice - ps.mid) * 0.0025;
        const cycle = Math.sin(ps.driftPhase) * spec.volatility * 0.14;
        const shock = (Math.random() - 0.5) * spec.volatility * 0.38 * activeLiquidity;
        const nextMid = roundPrice(Math.max(spec.pipSize * 10, ps.mid + meanReversion + cycle + shock), pair);

        ps.mid = nextMid;
        ps.high24h = Math.max(ps.high24h, nextMid);
        ps.low24h = Math.min(ps.low24h, nextMid);
        ps.spreadPips = Number(
          Math.max(
            spec.typicalSpreadPips * 0.7,
            spec.typicalSpreadPips * (1.15 - activeLiquidity * 0.35) + (Math.random() - 0.5) * 0.25,
          ).toFixed(1),
        );
        this.updateCandlesWithPrice(pair, ps, nextMid);
      }

      ps.orderBook = this.buildOrderBook(pair, ps.mid);
    }

    if (this.listeners.size > 0) {
      const snap = this.getAllSnapshots();
      for (const listener of this.listeners) {
        listener(snap);
      }
    }
  }

  public subscribe(listener: TickListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getSnapshot(pair: ForexPair): TickSnapshot {
    const ps = this.state.get(pair)!;
    const spec = PAIR_SPECS[pair];
    const halfSpread = (ps.spreadPips * spec.pipSize) / 2;
    const bid = ps.realBid ?? roundPrice(ps.mid - halfSpread, pair);
    const ask = ps.realAsk ?? roundPrice(ps.mid + halfSpread, pair);
    const atrArr = computeATR(ps.candles.M15, 14);
    const atr = roundPrice(atrArr[atrArr.length - 1] ?? spec.volatility * 2, pair);
    const changeDelta = ps.mid - ps.open24h;
    const changePct24h = Number(((changeDelta / ps.open24h) * 100).toFixed(2));
    const changePips24h = Number((changeDelta / spec.pipSize).toFixed(1));

    return {
      pair,
      bid,
      ask,
      mid: ps.mid,
      spreadPips: ps.spreadPips,
      changePct24h,
      changePips24h,
      atr,
      high24h: ps.high24h,
      low24h: ps.low24h,
      timestamp: Date.now(),
      source: ps.source,
      orderBook: ps.orderBook,
    };
  }

  public getAllSnapshots(): Record<ForexPair, TickSnapshot> {
    const out = {} as Record<ForexPair, TickSnapshot>;
    for (const pair of FOREX_PAIRS) {
      out[pair] = this.getSnapshot(pair);
    }
    return out;
  }

  public getCandles(pair: ForexPair, timeframe: Timeframe): Candle[] {
    const ps = this.state.get(pair);
    if (!ps) return [];
    const byTime = new Map<number, Candle>();
    for (const c of ps.candles[timeframe]) {
      byTime.set(c.time, c);
    }
    return Array.from(byTime.values())
      .sort((a, b) => a.time - b.time)
      .slice(-120);
  }
}

export const forexFeed = new ForexFeedEngine();
