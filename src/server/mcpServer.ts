import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  FOREX_PAIRS,
  PAIR_SPECS,
  STRATEGY_NAMES,
  buildTradingViewScreenerRow,
  computeMultiIndicatorConfluence,
  computeTradingViewTechnicals,
  getForexSessions,
  predictTradeProfitAndProbability,
  roundPrice,
  scanFamousStrategies,
  summarizeJournalStats,
} from '../engine/quantEngine.ts';
import type {
  ForexPair,
  StrategyName,
  Timeframe,
  TradeDirection,
  TradeHistoryItem,
  TradeSetup,
} from '../types/forex.ts';
import { queryFastForexMcp } from './fastforexMcp.ts';
import { forexFeed } from './forexFeed.ts';
import {
  type TwelveDataInterval,
  fetchTwelveDataTimeSeries,
  isTwelveDataConfigured,
} from './twelveData.ts';

export interface McpExecutionContext {
  userId?: string;
  accountBalance?: number;
  tradeHistory?: TradeHistoryItem[];
}

export const MCP_TOOL_DECLARATIONS = [
  {
    type: 'function' as const,
    name: 'get_live_forex_stream',
    description:
      'Returns real-time Bid, Ask, Spread, 24h change, ATR volatility, and active global Forex sessions (Sydney, Tokyo, London, New York) for a given pair.',
    parameters: {
      type: 'object',
      properties: {
        pair: {
          type: 'string',
          description: 'Forex pair symbol such as EUR/USD, GBP/USD, USD/JPY, XAU/USD, AUD/USD, or USD/CAD.',
        },
      },
      required: ['pair'],
    },
  },
  {
    type: 'function' as const,
    name: 'run_multi_indicator_confluence',
    description:
      'Computes AI Adaptive Trend Ribbon (EMA 9/21/50/200 + HMA), SMC Order Blocks & FVGs, RSI/MACD/Stoch divergence scanner, Volatility Squeeze & Killzone heatmap, and overall AI Confluence & Trade Readiness Score (0-100%).',
    parameters: {
      type: 'object',
      properties: {
        pair: { type: 'string', description: 'Forex pair symbol.' },
        timeframe: { type: 'string', description: 'Timeframe: M5, M15, H1, H4, or D1.' },
      },
      required: ['pair', 'timeframe'],
    },
  },
  {
    type: 'function' as const,
    name: 'scan_famous_strategies',
    description:
      'Evaluates trade setups across institutional strategies: SMC / ICT Institutional, London Breakout & Killzone, Golden Cross & Fib 0.618, RSI + Bollinger Mean Reversion, and XAU/USD News & Volatility.',
    parameters: {
      type: 'object',
      properties: {
        pair: { type: 'string', description: 'Forex pair symbol.' },
        strategy_name: {
          type: 'string',
          description: 'Optional specific strategy name; omit to scan all 5 famous institutional strategies.',
        },
      },
      required: ['pair'],
    },
  },
  {
    type: 'function' as const,
    name: 'predict_trade_profit_and_probability',
    description:
      'Runs Monte Carlo & confluence simulation to calculate Win Probability %, Expected Value (EV), Risk-to-Reward ratio, and TP1/TP2/TP3/SL dollar & pip outcomes.',
    parameters: {
      type: 'object',
      properties: {
        pair: { type: 'string', description: 'Forex pair symbol.' },
        direction: { type: 'string', description: 'BUY or SELL.' },
        lot_size: { type: 'number', description: 'Lot size between 0.01 and 10.0.' },
        entry: { type: 'number', description: 'Entry price.' },
        sl: { type: 'number', description: 'Stop-Loss price.' },
        tp: { type: 'number', description: 'Take-Profit price.' },
      },
      required: ['pair', 'direction', 'lot_size', 'entry', 'sl', 'tp'],
    },
  },
  {
    type: 'function' as const,
    name: 'place_verified_order',
    description:
      'Prepares and validates a verified order setup card with safe lot sizing, SL, TP, and profit forecast so the trader can execute with one click after explicit confirmation.',
    parameters: {
      type: 'object',
      properties: {
        pair: { type: 'string', description: 'Forex pair symbol.' },
        direction: { type: 'string', description: 'BUY or SELL.' },
        lot_size: { type: 'number', description: 'Position lot size.' },
        entry: { type: 'number', description: 'Entry price.' },
        sl: { type: 'number', description: 'Stop-Loss price.' },
        tp: { type: 'number', description: 'Take-Profit price.' },
      },
      required: ['pair', 'direction', 'lot_size', 'entry', 'sl', 'tp'],
    },
  },
  {
    type: 'function' as const,
    name: 'review_trader_journal_stats',
    description:
      'Audits closed trades from the trader journal for win rate, profit factor, net P&L, best performing pair, and discipline coaching.',
    parameters: {
      type: 'object',
      properties: {
        user_id: { type: 'string', description: 'Authenticated trader user ID.' },
      },
      required: ['user_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_tradingview_technical_summary',
    description:
      'Computes TradingView-style Oscillators (RSI, Stoch %K, CCI, ADX, Awesome Oscillator, Momentum, MACD, Williams %R) and Moving Averages (EMA/SMA 10/20/50/200 + Hull MA) ratings (Strong Buy to Strong Sell) for a TradingView symbol/pair.',
    parameters: {
      type: 'object',
      properties: {
        pair: { type: 'string', description: 'Forex pair symbol such as EUR/USD, XAU/USD, USD/JPY.' },
        timeframe: { type: 'string', description: 'Timeframe: M5, M15, H1, H4, or D1.' },
      },
      required: ['pair'],
    },
  },
  {
    type: 'function' as const,
    name: 'scan_tradingview_screener',
    description:
      'Scans all 6 Forex & Gold pairs (EUR/USD, GBP/USD, USD/JPY, XAU/USD, AUD/USD, USD/CAD) like a TradingView Forex Screener returning Bid, 24h %, RSI(14), ADX(14), Oscillator Rating, MA Rating, and Overall Rating.',
    parameters: {
      type: 'object',
      properties: {
        timeframe: { type: 'string', description: 'Timeframe: M5, M15, H1, H4, or D1.' },
        filter_rating: {
          type: 'string',
          description: 'Optional filter: ALL, BUY_ONLY, or SELL_ONLY.',
        },
      },
      required: [],
    },
  },
  {
    type: 'function' as const,
    name: 'get_tradingview_chart_levels',
    description:
      'Returns Classic Pivot Points (S3-R3), Fibonacci Pivot Points (S3-R3), and Fibonacci Retracement levels (0.236-0.786) for TradingView charting and SL/TP placement.',
    parameters: {
      type: 'object',
      properties: {
        pair: { type: 'string', description: 'Forex pair symbol.' },
        timeframe: { type: 'string', description: 'Timeframe: M5, M15, H1, H4, or D1.' },
      },
      required: ['pair'],
    },
  },
  {
    type: 'function' as const,
    name: 'query_fastforex_mcp',
    description:
      'Bridges to the external FastForex Official MCP server (https://mcp.fastforex.io/mcp) using server-side FASTFOREX_API_KEY to discover tools or call live FastForex exchange-rate & conversion tools.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          description: 'Action: discover (lists tools) or call_tool (executes a FastForex MCP tool).',
        },
        tool_name: {
          type: 'string',
          description: 'FastForex MCP tool name when action is call_tool.',
        },
        arguments: {
          type: 'object',
          description: 'JSON arguments object passed to the FastForex MCP tool.',
        },
      },
      required: ['action'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_twelvedata_time_series',
    description:
      'Queries Twelve Data /time_series (via server TWELVEDATA_API_KEY) for live OHLCV candles on Forex pairs (EUR/USD, XAU/USD) or Equities (AAPL).',
    parameters: {
      type: 'object',
      properties: {
        symbol: {
          type: 'string',
          description: 'Ticker or Forex symbol, e.g. EUR/USD, XAU/USD, or AAPL.',
        },
        interval: {
          type: 'string',
          description: 'Bar interval: 1min, 5min, 15min, 1h, 4h, or 1day.',
        },
        outputsize: {
          type: 'number',
          description: 'Number of candles to return (10 to 200). Defaults to 30.',
        },
      },
      required: ['symbol'],
    },
  },
];

function normalizePair(raw: string): ForexPair {
  const upper = raw.toUpperCase().replace(/[^A-Z/]/g, '');
  if (FOREX_PAIRS.includes(upper as ForexPair)) return upper as ForexPair;
  const matched = FOREX_PAIRS.find((p) => p.replace('/', '') === upper.replace('/', ''));
  return matched ?? 'EUR/USD';
}

function normalizeTimeframe(raw?: string): Timeframe {
  const upper = (raw ?? 'M15').toUpperCase();
  if (upper === 'M5' || upper === 'M15' || upper === 'H1' || upper === 'H4' || upper === 'D1') {
    return upper;
  }
  return 'M15';
}

export async function executeMcpTool(
  name: string,
  args: Record<string, unknown>,
  context: McpExecutionContext = {},
): Promise<{ result: Record<string, unknown>; summary: string; tradeSetup?: TradeSetup }> {
  if (name === 'get_live_forex_stream') {
    const pair = normalizePair(String(args.pair ?? 'EUR/USD'));
    const snapshot = forexFeed.getSnapshot(pair);
    const sessions = getForexSessions().filter((s) => s.isOpen);
    return {
      result: {
        ...snapshot,
        orderBookDepth: snapshot.orderBook.length,
        activeSessions: sessions.map((s) => ({
          name: s.name,
          isKillzone: s.isKillzone,
          liquidityWeight: s.liquidityWeight,
        })),
      },
      summary: `${pair} Bid ${snapshot.bid} / Ask ${snapshot.ask} · Spread ${snapshot.spreadPips} pips · ATR ${snapshot.atr}`,
    };
  }

  if (name === 'run_multi_indicator_confluence') {
    const pair = normalizePair(String(args.pair ?? 'EUR/USD'));
    const timeframe = normalizeTimeframe(args.timeframe ? String(args.timeframe) : 'M15');
    const candles = forexFeed.getCandles(pair, timeframe);
    const analysis = computeMultiIndicatorConfluence(candles, pair, timeframe);
    return {
      result: {
        pair: analysis.pair,
        timeframe: analysis.timeframe,
        currentPrice: analysis.currentPrice,
        confluenceScore: analysis.confluenceScore,
        tradeReadinessScore: analysis.tradeReadinessScore,
        signal: analysis.signal,
        bias: analysis.bias,
        trendDirection: analysis.adaptiveTrend.trendDirection,
        structureLabel: analysis.smcLiquidity.structureLabel,
        nearestDemand: analysis.smcLiquidity.nearestDemand,
        nearestSupply: analysis.smcLiquidity.nearestSupply,
        activeZonesCount: analysis.smcLiquidity.zones.length,
        latestRsi: analysis.momentum.latestRsi,
        stochK: analysis.momentum.stochK,
        divergences: analysis.momentum.divergences,
        isSqueeze: analysis.volatilityHeatmap.isSqueeze,
        activeSession: analysis.volatilityHeatmap.activeSessionLabel,
        killzoneActive: analysis.volatilityHeatmap.killzoneActive,
        suggestedEntry: analysis.suggestedEntry,
        suggestedSl: analysis.suggestedSl,
        suggestedTp1: analysis.suggestedTp1,
        suggestedTp2: analysis.suggestedTp2,
        reasoning: analysis.reasoning,
      },
      summary: `${pair} (${timeframe}) Confluence ${analysis.confluenceScore}% · ${analysis.signal} (${analysis.tradeReadinessScore}% readiness)`,
    };
  }

  if (name === 'scan_famous_strategies') {
    const pair = normalizePair(String(args.pair ?? 'EUR/USD'));
    const timeframe = normalizeTimeframe(args.timeframe ? String(args.timeframe) : 'M15');
    const strategyArg = args.strategy_name ? String(args.strategy_name) : undefined;
    const matchedStrategy = STRATEGY_NAMES.find(
      (s) => strategyArg && s.toLowerCase().includes(strategyArg.toLowerCase()),
    ) as StrategyName | undefined;
    const candles = forexFeed.getCandles(pair, timeframe);
    const scans = scanFamousStrategies(candles, pair, timeframe, matchedStrategy);
    const best = [...scans].sort((a, b) => b.matchScore - a.matchScore)[0];
    return {
      result: { pair, timeframe, strategies: scans },
      summary: best
        ? `${best.strategyName}: ${best.status} (${best.matchScore}% match, ${best.direction})`
        : `Scanned ${scans.length} strategies on ${pair}`,
    };
  }

  if (name === 'predict_trade_profit_and_probability') {
    const pair = normalizePair(String(args.pair ?? 'EUR/USD'));
    const direction = (String(args.direction ?? 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY') as TradeDirection;
    const lotSize = Math.min(50, Math.max(0.01, Number(args.lot_size ?? 0.1)));
    const snap = forexFeed.getSnapshot(pair);
    const entry = Number(args.entry ?? snap.mid);
    const sl = Number(args.sl ?? roundPrice(entry - PAIR_SPECS[pair].pipSize * 20, pair));
    const tp = Number(args.tp ?? roundPrice(entry + PAIR_SPECS[pair].pipSize * 40, pair));
    const candles = forexFeed.getCandles(pair, 'M15');
    const confluence = computeMultiIndicatorConfluence(candles, pair, 'M15');

    const prediction = predictTradeProfitAndProbability({
      pair,
      direction,
      lotSize,
      entry,
      sl,
      tp,
      confluenceScore: confluence.confluenceScore,
      atr: snap.atr,
      accountBalance: context.accountBalance ?? 10000,
    });

    return {
      result: {
        ...prediction,
        equityCurvePoints: prediction.equityCurve20Trades.length,
      },
      summary: `Win Prob ${prediction.winProbability}% · R:R 1:${prediction.riskRewardRatio} · EV ${prediction.expectedValue >= 0 ? '+' : ''}$${prediction.expectedValue}`,
    };
  }

  if (name === 'place_verified_order') {
    const pair = normalizePair(String(args.pair ?? 'EUR/USD'));
    const direction = (String(args.direction ?? 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY') as TradeDirection;
    const lotSize = Math.min(50, Math.max(0.01, Number(args.lot_size ?? 0.1)));
    const snap = forexFeed.getSnapshot(pair);
    const entry = roundPrice(Number(args.entry ?? (direction === 'BUY' ? snap.ask : snap.bid)), pair);
    const sl = roundPrice(Number(args.sl ?? (direction === 'BUY' ? entry - snap.atr * 1.4 : entry + snap.atr * 1.4)), pair);
    const tp = roundPrice(Number(args.tp ?? (direction === 'BUY' ? entry + snap.atr * 2.8 : entry - snap.atr * 2.8)), pair);
    const candles = forexFeed.getCandles(pair, 'M15');
    const confluence = computeMultiIndicatorConfluence(candles, pair, 'M15');

    const prediction = predictTradeProfitAndProbability({
      pair,
      direction,
      lotSize,
      entry,
      sl,
      tp,
      confluenceScore: confluence.confluenceScore,
      atr: snap.atr,
      accountBalance: context.accountBalance ?? 10000,
    });

    const tradeSetup: TradeSetup = {
      pair,
      direction,
      orderType: 'MARKET',
      lotSize,
      entry,
      sl,
      tp,
      strategyTag: 'MCP Verified Setup',
      winProbability: prediction.winProbability,
      expectedValue: prediction.expectedValue,
      riskRewardRatio: prediction.riskRewardRatio,
      rationale: confluence.reasoning,
    };

    return {
      result: {
        status: 'AWAITING_USER_CONFIRMATION',
        verifiedSetup: tradeSetup,
        predictionSummary: {
          winProbability: prediction.winProbability,
          riskRewardRatio: prediction.riskRewardRatio,
          expectedValue: prediction.expectedValue,
          tp2Dollars: prediction.tp2Dollars,
          slLossDollars: prediction.slLossDollars,
        },
      },
      summary: `Verified ${direction} ${lotSize} ${pair} @ ${entry} (Win ${prediction.winProbability}%)`,
      tradeSetup,
    };
  }

  if (name === 'review_trader_journal_stats') {
    const stats = summarizeJournalStats(context.tradeHistory ?? []);
    return {
      result: {
        userId: context.userId ?? String(args.user_id ?? 'anonymous'),
        ...stats,
      },
      summary: `${stats.totalTrades} closed trades · Win Rate ${stats.winRate}% · Net P&L $${stats.netPnl}`,
    };
  }

  if (name === 'get_tradingview_technical_summary') {
    const pair = normalizePair(String(args.pair ?? 'EUR/USD'));
    const timeframe = normalizeTimeframe(args.timeframe ? String(args.timeframe) : 'M15');
    const candles = forexFeed.getCandles(pair, timeframe);
    const summaryData = computeTradingViewTechnicals(candles, pair, timeframe);
    return {
      result: { ...summaryData },
      summary: `TV ${summaryData.symbol} (${timeframe}): ${summaryData.overallRating} · Osc ${summaryData.oscillators.rating} (${summaryData.oscillators.buyCount}B/${summaryData.oscillators.neutralCount}N/${summaryData.oscillators.sellCount}S) · MAs ${summaryData.movingAverages.rating}`,
    };
  }

  if (name === 'scan_tradingview_screener') {
    const timeframe = normalizeTimeframe(args.timeframe ? String(args.timeframe) : 'M15');
    const filter = String(args.filter_rating ?? 'ALL').toUpperCase();
    const snapshots = forexFeed.getAllSnapshots();
    let rows = FOREX_PAIRS.map((p) => {
      const snap = snapshots[p];
      const candles = forexFeed.getCandles(p, timeframe);
      return buildTradingViewScreenerRow({
        candles,
        pair: p,
        timeframe,
        bid: snap.bid,
        ask: snap.ask,
        changePct24h: snap.changePct24h,
        atr: snap.atr,
      });
    });

    if (filter === 'BUY_ONLY') {
      rows = rows.filter((r) => r.overallRating === 'Buy' || r.overallRating === 'Strong Buy');
    } else if (filter === 'SELL_ONLY') {
      rows = rows.filter((r) => r.overallRating === 'Sell' || r.overallRating === 'Strong Sell');
    }

    const topRow = [...rows].sort((a, b) => b.confluenceScore - a.confluenceScore)[0];
    return {
      result: { timeframe, filter, count: rows.length, rows },
      summary: topRow
        ? `Screened ${rows.length} pairs (${timeframe}) · Top: ${topRow.pair} ${topRow.overallRating} (${topRow.confluenceScore}%)`
        : `Screened 0 matching pairs on ${timeframe}`,
    };
  }

  if (name === 'get_tradingview_chart_levels') {
    const pair = normalizePair(String(args.pair ?? 'EUR/USD'));
    const timeframe = normalizeTimeframe(args.timeframe ? String(args.timeframe) : 'H1');
    const candles = forexFeed.getCandles(pair, timeframe);
    const tv = computeTradingViewTechnicals(candles, pair, timeframe);
    return {
      result: {
        pair: tv.pair,
        symbol: tv.symbol,
        timeframe: tv.timeframe,
        price: tv.price,
        pivots: tv.pivots,
      },
      summary: `${tv.symbol} (${timeframe}) Pivot P=${tv.pivots.classic.p} · S1=${tv.pivots.classic.s1} · R1=${tv.pivots.classic.r1}`,
    };
  }

  if (name === 'query_fastforex_mcp') {
    const action = String(args.action ?? 'discover') === 'call_tool' ? 'call_tool' : 'discover';
    const toolName = args.tool_name ? String(args.tool_name) : undefined;
    const toolArgs =
      args.arguments && typeof args.arguments === 'object'
        ? (args.arguments as Record<string, unknown>)
        : undefined;
    const result = await queryFastForexMcp({ action, toolName, arguments: toolArgs });
    const status = String(result.status ?? 'OK');
    return {
      result,
      summary:
        status === 'API_KEY_REQUIRED'
          ? 'FastForex MCP needs FASTFOREX_API_KEY in server secrets'
          : action === 'discover'
            ? `FastForex MCP connected (${Array.isArray(result.tools) ? result.tools.length : 0} tools)`
            : `FastForex MCP executed ${toolName ?? 'tool'}`,
    };
  }

  if (name === 'get_twelvedata_time_series') {
    const symbol = String(args.symbol ?? 'EUR/USD').trim().toUpperCase() || 'EUR/USD';
    const rawInterval = String(args.interval ?? '15min').trim();
    const validIntervals: TwelveDataInterval[] = ['1min', '5min', '15min', '30min', '1h', '4h', '1day'];
    const interval = validIntervals.includes(rawInterval as TwelveDataInterval)
      ? (rawInterval as TwelveDataInterval)
      : '15min';
    const outputsize = Math.min(200, Math.max(10, Number(args.outputsize ?? 30) || 30));

    if (!isTwelveDataConfigured()) {
      return {
        result: {
          status: 'API_KEY_REQUIRED',
          message:
            'TWELVEDATA_API_KEY is not configured in server secrets. Add TWELVEDATA_API_KEY in Settings -> Secrets.',
        },
        summary: 'Twelve Data requires TWELVEDATA_API_KEY in server secrets',
      };
    }

    const series = await fetchTwelveDataTimeSeries({
      symbol,
      interval,
      outputsize,
      cacheTtlMs: 60_000,
    });
    return {
      result: {
        status: 'OK',
        symbol: series.symbol,
        interval: series.interval,
        meta: series.meta,
        count: series.candles.length,
        candles: series.candles,
      },
      summary: `Twelve Data ${series.symbol} (${series.interval}) returned ${series.candles.length} candles`,
    };
  }

  return {
    result: { error: `Unknown MCP tool: ${name}` },
    summary: `Unknown tool: ${name}`,
  };
}

function createMcpServerInstance(): McpServer {
  const server = new McpServer({
    name: 'aetherfx-tradingview-mcp',
    version: '1.1.0',
  });

  server.registerTool(
    'get_live_forex_stream',
    {
      description: 'Returns real-time Bid, Ask, Spread, ATR, and active Forex session status.',
      inputSchema: {
        pair: z.enum(['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD', 'AUD/USD', 'USD/CAD']),
      },
    },
    async ({ pair }) => {
      const { result } = await executeMcpTool('get_live_forex_stream', { pair });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'run_multi_indicator_confluence',
    {
      description: 'Computes AI Adaptive Trend, SMC Order Blocks, FVGs, RSI/MACD divergence, and overall confluence score.',
      inputSchema: {
        pair: z.enum(['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD', 'AUD/USD', 'USD/CAD']),
        timeframe: z.enum(['M5', 'M15', 'H1', 'H4', 'D1']),
      },
    },
    async ({ pair, timeframe }) => {
      const { result } = await executeMcpTool('run_multi_indicator_confluence', { pair, timeframe });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'scan_famous_strategies',
    {
      description: 'Evaluates setups across SMC/ICT, London Breakout, Fib Pullback, Bollinger Mean Reversion, and Gold Momentum.',
      inputSchema: {
        pair: z.enum(['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD', 'AUD/USD', 'USD/CAD']),
        strategy_name: z.string().optional(),
      },
    },
    async ({ pair, strategy_name }) => {
      const { result } = await executeMcpTool('scan_famous_strategies', { pair, strategy_name });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'predict_trade_profit_and_probability',
    {
      description: 'Calculates win probability %, expected value (EV), R:R ratio, and TP1/TP2/SL dollar projections.',
      inputSchema: {
        pair: z.enum(['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD', 'AUD/USD', 'USD/CAD']),
        direction: z.enum(['BUY', 'SELL']),
        lot_size: z.number().min(0.01).max(50),
        entry: z.number().positive(),
        sl: z.number().positive(),
        tp: z.number().positive(),
      },
    },
    async (args) => {
      const { result } = await executeMcpTool('predict_trade_profit_and_probability', args);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'place_verified_order',
    {
      description: 'Prepares a verified order setup card for explicit user confirmation.',
      inputSchema: {
        pair: z.enum(['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD', 'AUD/USD', 'USD/CAD']),
        direction: z.enum(['BUY', 'SELL']),
        lot_size: z.number().min(0.01).max(50),
        entry: z.number().positive(),
        sl: z.number().positive(),
        tp: z.number().positive(),
      },
    },
    async (args) => {
      const { result } = await executeMcpTool('place_verified_order', args);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'review_trader_journal_stats',
    {
      description: 'Audits closed trades for performance insights and risk discipline.',
      inputSchema: {
        user_id: z.string().min(1),
      },
    },
    async ({ user_id }) => {
      const { result } = await executeMcpTool('review_trader_journal_stats', { user_id });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'get_tradingview_technical_summary',
    {
      description:
        'Computes TradingView Oscillator and Moving Average ratings (Strong Buy to Strong Sell) and raw indicator signals.',
      inputSchema: {
        pair: z.enum(['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD', 'AUD/USD', 'USD/CAD']),
        timeframe: z.enum(['M5', 'M15', 'H1', 'H4', 'D1']).optional(),
      },
    },
    async ({ pair, timeframe }) => {
      const { result } = await executeMcpTool('get_tradingview_technical_summary', {
        pair,
        timeframe,
      });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'scan_tradingview_screener',
    {
      description:
        'Scans all 6 Forex & Gold pairs like a TradingView Forex Screener with RSI, ADX, and technical ratings.',
      inputSchema: {
        timeframe: z.enum(['M5', 'M15', 'H1', 'H4', 'D1']).optional(),
        filter_rating: z.enum(['ALL', 'BUY_ONLY', 'SELL_ONLY']).optional(),
      },
    },
    async ({ timeframe, filter_rating }) => {
      const { result } = await executeMcpTool('scan_tradingview_screener', {
        timeframe,
        filter_rating,
      });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'get_tradingview_chart_levels',
    {
      description:
        'Computes TradingView Classic & Fibonacci Pivot Points and Fibonacci Retracement levels for charting and SL/TP.',
      inputSchema: {
        pair: z.enum(['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD', 'AUD/USD', 'USD/CAD']),
        timeframe: z.enum(['M5', 'M15', 'H1', 'H4', 'D1']).optional(),
      },
    },
    async ({ pair, timeframe }) => {
      const { result } = await executeMcpTool('get_tradingview_chart_levels', {
        pair,
        timeframe,
      });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'query_fastforex_mcp',
    {
      description:
        'Proxies requests to https://mcp.fastforex.io/mcp using the server FASTFOREX_API_KEY secret.',
      inputSchema: {
        action: z.enum(['discover', 'call_tool']),
        tool_name: z.string().optional(),
        arguments: z.record(z.string(), z.unknown()).optional(),
      },
    },
    async ({ action, tool_name, arguments: toolArgs }) => {
      const { result } = await executeMcpTool('query_fastforex_mcp', {
        action,
        tool_name,
        arguments: toolArgs,
      });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'get_twelvedata_time_series',
    {
      description:
        'Fetches real-time Twelve Data /time_series OHLCV candles using the server TWELVEDATA_API_KEY secret.',
      inputSchema: {
        symbol: z.string().min(1).max(20),
        interval: z.enum(['1min', '5min', '15min', '30min', '1h', '4h', '1day']).optional(),
        outputsize: z.number().int().min(10).max(200).optional(),
      },
    },
    async ({ symbol, interval, outputsize }) => {
      const { result } = await executeMcpTool('get_twelvedata_time_series', {
        symbol,
        interval,
        outputsize,
      });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  return server;
}

export async function handleMcpHttpRequest(req: Request, res: Response) {
  try {
    const server = createMcpServerInstance();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error('MCP HTTP error:', error);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal MCP server error' },
        id: null,
      });
    }
  }
}
