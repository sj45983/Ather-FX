import { GoogleGenAI } from '@google/genai';
import {
  PAIR_SPECS,
  STRATEGY_NAMES,
  buildPersonalizedIndicatorSuggestion,
  computeAiDynamicRisk,
  computeMultiIndicatorConfluence,
  computeTradingViewTechnicals,
  getDynamicPipValuePerStandardLot,
  getForexSessions,
  roundPrice,
  scanFamousStrategies,
  summarizeJournalStats,
} from '../engine/quantEngine.ts';
import type {
  AiDecisionAnalystResponse,
  AiSuggestedStrategyItem,
  AiTraderPreferences,
  AnalystVerdict,
  ChatChannelType,
  ForexPair,
  IndicatorId,
  McpToolCallBadge,
  StrategyName,
  Timeframe,
  TradeHistoryItem,
  TradeSetup,
  WebCitationSource,
} from '../types/forex.ts';
import { forexFeed } from './forexFeed.ts';
import { MCP_TOOL_DECLARATIONS, executeMcpTool } from './mcpServer.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function buildChannelSystemInstruction(
  channelType: ChatChannelType,
  pair: ForexPair,
  timeframe: Timeframe,
  userId: string,
): string {
  const roleMap: Record<ChatChannelType, string> = {
    'trade-buddy': `You are AI Trade Buddy ("When to Enter" / "Trade Kevha Ghyaycha" Co-Pilot).
Your job is to inspect live market stream, multi-indicator confluence, and famous strategies via MCP tools, and tell the trader EXACTLY when to enter, whether to BUY, SELL, or WAIT, with precise Entry Zone, Stop-Loss (SL), TP1, TP2, Lot Size, Win Probability %, and plain-language reasoning. Always invoke run_multi_indicator_confluence and get_live_forex_stream first, and when a valid setup exists (or user asks for a setup), call place_verified_order so the UI displays an actionable Execute Setup card.`,
    'technical-analyst': `You are an Institutional Multi-Timeframe Technical Analyst.
Always inspect M5/M15/H1/H4 confluence via run_multi_indicator_confluence, get_tradingview_technical_summary, and get_tradingview_chart_levels. Provide clear market structure (BOS/CHoCH), Order Blocks, Fair Value Gaps, TradingView Oscillator/MA ratings, Classic/Fibonacci pivots, and key price levels.`,
    'pair-specific': `You are a Specialist Pair Desk Strategist focused on ${pair}.
Use MCP tools (get_live_forex_stream, run_multi_indicator_confluence, get_tradingview_technical_summary, scan_famous_strategies, and query_fastforex_mcp when external FastForex tools are requested) to analyze ${pair} liquidity, spread, session timing, and intraday setups. Call place_verified_order whenever proposing a concrete trade.`,
    'strategy-lab': `You are the Quantitative Strategy Lab AI.
Evaluate and compare the 5 institutional strategies (SMC/ICT, London Breakout, Golden Cross & Fib 0.618, RSI+Bollinger Mean Reversion, XAU/USD News & Volatility) and cross-market signals using scan_famous_strategies, scan_tradingview_screener, and predict_trade_profit_and_probability.`,
    'fundamental-news': `You are a Global Macro & Central Bank Forex Strategist (Fed, ECB, BOE, BOJ, RBA, BOC).
Always call get_live_forex_stream first to check active global trading sessions and volatility (and query_fastforex_mcp if external FastForex rates are requested), and use web search grounding when asked about recent macro catalysts, CPI/NFP prints, or central bank rate expectations for ${pair}.`,
    'journal-coach': `You are a Quantitative Trading Psychology & Journal Coach.
Always call review_trader_journal_stats with user_id="${userId}" first, then audit win rate, profit factor, R:R discipline, and give concrete actionable coaching.`,
  };

  return `${roleMap[channelType]}

Active workspace context:
- Pair: ${pair}
- Timeframe: ${timeframe}
- Trader UID: ${userId}

Formatting rules:
- Be concise, quantitative, and practical.
- Always cite real numbers returned from MCP tools rather than guessing prices.`;
}

export interface AiChatRequestPayload {
  userId: string;
  channelType: ChatChannelType;
  pair: ForexPair;
  timeframe: Timeframe;
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  accountBalance: number;
  tradeHistory: TradeHistoryItem[];
}

function extractSafeWebSources(steps: Array<Record<string, unknown>>): WebCitationSource[] {
  const byUrl = new Map<string, WebCitationSource>();
  for (const step of steps) {
    if (step.type !== 'model_output') continue;
    const content = Array.isArray(step.content) ? (step.content as Array<Record<string, unknown>>) : [];
    for (const block of content) {
      if (block.type !== 'text') continue;
      const annotations = Array.isArray(block.annotations)
        ? (block.annotations as Array<Record<string, unknown>>)
        : [];
      for (const ann of annotations) {
        if (ann.type === 'url_citation' && typeof ann.url === 'string') {
          try {
            const parsed = new URL(ann.url);
            if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
              byUrl.set(parsed.toString(), {
                url: parsed.toString(),
                title: typeof ann.title === 'string' ? ann.title : parsed.hostname,
              });
            }
          } catch {
            // Skip malformed URL
          }
        }
      }
    }
  }
  return Array.from(byUrl.values()).slice(0, 6);
}

export async function runMcpAiChat(payload: AiChatRequestPayload): Promise<{
  reply: string;
  toolCalls: McpToolCallBadge[];
  tradeSetup?: TradeSetup;
  sources?: WebCitationSource[];
}> {
  const ai = getGeminiClient();
  const systemInstruction = buildChannelSystemInstruction(
    payload.channelType,
    payload.pair,
    payload.timeframe,
    payload.userId,
  );

  const historyContext = payload.history
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'Trader' : 'AI'}: ${m.content}`)
    .join('\n');

  const composedPrompt = historyContext
    ? `Recent conversation:\n${historyContext}\n\nTrader message (${payload.pair} ${payload.timeframe}): ${payload.message}`
    : `Trader message (${payload.pair} ${payload.timeframe}): ${payload.message}`;

  const toolCalls: McpToolCallBadge[] = [];
  let capturedTradeSetup: TradeSetup | undefined;
  let capturedSources: WebCitationSource[] = [];

  const activeTools =
    payload.channelType === 'fundamental-news'
      ? ([{ type: 'google_search' as const }, ...MCP_TOOL_DECLARATIONS] as Parameters<
          typeof ai.interactions.create
        >[0]['tools'])
      : (MCP_TOOL_DECLARATIONS as Parameters<typeof ai.interactions.create>[0]['tools']);

  let currentInput: string | Array<Record<string, unknown>> = composedPrompt;
  const accumulatedSteps: Array<Record<string, unknown>> = [
    { type: 'user_input', content: [{ type: 'text', text: composedPrompt }] },
  ];

  let finalText = '';

  for (let round = 0; round < 4; round++) {
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: currentInput as Parameters<typeof ai.interactions.create>[0]['input'],
      system_instruction: systemInstruction,
      tools: activeTools,
      store: false,
    });

    const steps = (interaction.steps ?? []) as Array<Record<string, unknown>>;
    const roundSources = extractSafeWebSources(steps);
    if (roundSources.length > 0) {
      capturedSources = roundSources;
    }

    const pendingCalls = steps.filter(
      (s): s is { type: 'function_call'; id: string; name: string; arguments: Record<string, unknown> } =>
        s.type === 'function_call',
    );

    if (pendingCalls.length === 0) {
      finalText = interaction.output_text ?? '';
      break;
    }

    const resultSteps = await Promise.all(
      pendingCalls.map(async (call) => {
        try {
          const exec = await executeMcpTool(call.name, call.arguments ?? {}, {
            userId: payload.userId,
            accountBalance: payload.accountBalance,
            tradeHistory: payload.tradeHistory,
          });
          toolCalls.push({
            name: call.name,
            status: 'completed',
            summary: exec.summary,
          });
          if (exec.tradeSetup) {
            capturedTradeSetup = exec.tradeSetup;
          }
          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify(exec.result),
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Tool execution error';
          toolCalls.push({
            name: call.name,
            status: 'error',
            summary: msg,
          });
          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify({ error: msg }),
          };
        }
      }),
    );

    accumulatedSteps.push(...steps, ...resultSteps);
    currentInput = accumulatedSteps;
    if (interaction.output_text) {
      finalText = interaction.output_text;
    }
  }

  return {
    reply: finalText.trim() || 'Analysis complete via MCP tools.',
    toolCalls,
    tradeSetup: capturedTradeSetup,
    sources: capturedSources.length > 0 ? capturedSources : undefined,
  };
}

const VALID_INDICATORS: IndicatorId[] = [
  'adaptive_trend',
  'smc_order_blocks',
  'momentum_divergence',
  'volatility_heatmap',
];

const VALID_VERDICTS: AnalystVerdict[] = [
  'STRONG BUY',
  'BUY',
  'WAIT',
  'SELL',
  'STRONG SELL',
];

export interface DecisionAnalystRequestPayload {
  userId: string;
  pair: ForexPair;
  timeframe: Timeframe;
  accountBalance: number;
  preferences: AiTraderPreferences;
  tradeHistory: TradeHistoryItem[];
  customFocus?: string;
}

export async function runPersonalizedDecisionAnalyst(
  payload: DecisionAnalystRequestPayload,
): Promise<AiDecisionAnalystResponse> {
  const ai = getGeminiClient();
  const { pair, timeframe, accountBalance, preferences, tradeHistory, customFocus } = payload;

  const snapshot = forexFeed.getSnapshot(pair);
  const candles = forexFeed.getCandles(pair, timeframe);
  const confluence = computeMultiIndicatorConfluence(candles, pair, timeframe);
  const tvSummary = computeTradingViewTechnicals(candles, pair, timeframe);
  const strategies = scanFamousStrategies(candles, pair, timeframe);
  const sessions = getForexSessions();
  const journalStats = summarizeJournalStats(tradeHistory);

  const defaultDir = confluence.bias === 'BEARISH' ? 'SELL' : 'BUY';
  const baseDynamicRisk = computeAiDynamicRisk({
    pair,
    direction: defaultDir,
    entry: confluence.suggestedEntry,
    sl: confluence.suggestedSl,
    tp: confluence.suggestedTp2,
    accountBalance,
    baseRiskPct: preferences.baseRiskPct,
    confluence,
    tradeHistory,
    preferences,
    atr: snapshot.atr,
  });

  const baselineIndicators = buildPersonalizedIndicatorSuggestion({
    preferences,
    confluence,
    timeframe,
  });

  const marketBrief = {
    pair,
    timeframe,
    feedSource: snapshot.source,
    bid: snapshot.bid,
    ask: snapshot.ask,
    spreadPips: snapshot.spreadPips,
    atr: snapshot.atr,
    changePct24h: snapshot.changePct24h,
    activeSessions: sessions.filter((s) => s.isOpen).map((s) => ({ name: s.name, isKillzone: s.isKillzone })),
    confluence: {
      confluenceScore: confluence.confluenceScore,
      tradeReadinessScore: confluence.tradeReadinessScore,
      signal: confluence.signal,
      bias: confluence.bias,
      trendDirection: confluence.adaptiveTrend.trendDirection,
      structureLabel: confluence.smcLiquidity.structureLabel,
      nearestDemand: confluence.smcLiquidity.nearestDemand,
      nearestSupply: confluence.smcLiquidity.nearestSupply,
      latestRsi: confluence.momentum.latestRsi,
      stochK: confluence.momentum.stochK,
      divergences: confluence.momentum.divergences.map((d) => d.label),
      isSqueeze: confluence.volatilityHeatmap.isSqueeze,
      volatilityPct: confluence.volatilityHeatmap.volatilityPct,
      suggestedEntry: confluence.suggestedEntry,
      suggestedSl: confluence.suggestedSl,
      suggestedTp1: confluence.suggestedTp1,
      suggestedTp2: confluence.suggestedTp2,
    },
    tradingViewRatings: {
      overall: tvSummary.overallRating,
      oscillators: tvSummary.oscillators.rating,
      movingAverages: tvSummary.movingAverages.rating,
      classicPivotP: tvSummary.pivots.classic.p,
      classicR1: tvSummary.pivots.classic.r1,
      classicS1: tvSummary.pivots.classic.s1,
    },
    strategyScans: strategies.map((s) => ({
      strategyName: s.strategyName,
      status: s.status,
      direction: s.direction,
      matchScore: s.matchScore,
      historicalWinRate: s.historicalWinRate,
      entryPrice: s.entryPrice,
      stopLoss: s.stopLoss,
      takeProfit2: s.takeProfit2,
      summary: s.summary,
    })),
    quantRiskBaseline: baseDynamicRisk,
    journalStats,
    traderPreferences: preferences,
  };

  const schema = {
    type: 'object',
    properties: {
      verdict: {
        type: 'string',
        enum: ['STRONG BUY', 'BUY', 'WAIT', 'SELL', 'STRONG SELL'],
      },
      confidenceScore: { type: 'number' },
      recommendedRiskPct: { type: 'number' },
      entry: { type: 'number' },
      sl: { type: 'number' },
      tp1: { type: 'number' },
      tp2: { type: 'number' },
      personalizedIndicators: {
        type: 'array',
        items: {
          type: 'string',
          enum: VALID_INDICATORS,
        },
      },
      indicatorRationale: { type: 'string' },
      suggestedStrategies: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            strategyName: { type: 'string', enum: STRATEGY_NAMES },
            fitScore: { type: 'number' },
            reason: { type: 'string' },
            direction: { type: 'string', enum: ['BUY', 'SELL', 'NEUTRAL'] },
          },
          required: ['strategyName', 'fitScore', 'reason', 'direction'],
        },
      },
      decisionThesis: { type: 'string' },
      executionChecklist: {
        type: 'array',
        items: { type: 'string' },
      },
    },
    required: [
      'verdict',
      'confidenceScore',
      'recommendedRiskPct',
      'entry',
      'sl',
      'tp1',
      'tp2',
      'personalizedIndicators',
      'indicatorRationale',
      'suggestedStrategies',
      'decisionThesis',
      'executionChecklist',
    ],
  };

  const systemInstruction = `You are AetherFX Customized AI Decision Analyst & Institutional Desk Strategist.
Evaluate the live FastForex/market telemetry, TradingView technical summary, Multi-Indicator Confluence, Strategy Scans, Trader Journal Stats, and Trader Profile Preferences.
Return ONLY valid JSON matching the schema:
1. Choose a clear verdict tailored to the trader's Trading Style (${preferences.tradingStyle}), Risk Appetite (${preferences.riskAppetite}), Experience (${preferences.experienceLevel}), and Preferred Session (${preferences.preferredSession}).
2. Set recommendedRiskPct within safe institutional bounds around quantRiskBaseline.recommendedRiskPct (never exceed ${preferences.experienceLevel === 'Beginner' ? 1.5 : 3.0}%).
3. Recommend 2 to 4 personalizedIndicators strictly from [${VALID_INDICATORS.join(', ')}] suited to the current volatility/trend regime and trading style.
4. Rank top 3 suggestedStrategies strictly from [${STRATEGY_NAMES.join(', ')}] with personalized reasoning.
5. Use realistic live prices anchored near ${snapshot.mid}.`;

  const userPrompt = `${JSON.stringify(marketBrief)}${customFocus ? `\nTrader custom focus note: ${customFocus}` : ''}`;

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: userPrompt,
    system_instruction: systemInstruction,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema,
    },
    store: false,
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('AI Decision Analyst returned an empty response.');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error('AI Decision Analyst returned malformed JSON.');
  }

  const verdict = VALID_VERDICTS.includes(parsed.verdict as AnalystVerdict)
    ? (parsed.verdict as AnalystVerdict)
    : confluence.signal === 'BUY'
      ? 'BUY'
      : confluence.signal === 'SELL'
        ? 'SELL'
        : 'WAIT';

  const confidenceScore = Math.min(
    98,
    Math.max(25, Math.round(Number(parsed.confidenceScore) || confluence.tradeReadinessScore)),
  );

  const maxRiskCap = preferences.experienceLevel === 'Beginner' ? 1.5 : 3.0;
  const recommendedRiskPct = Number(
    Math.min(maxRiskCap, Math.max(0.2, Number(parsed.recommendedRiskPct) || baseDynamicRisk.recommendedRiskPct)).toFixed(2),
  );

  const spec = PAIR_SPECS[pair];
  const sanitizePrice = (raw: unknown, fallback: number): number => {
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) return fallback;
    if (Math.abs(num - snapshot.mid) > Math.max(snapshot.atr * 12, snapshot.mid * 0.08)) {
      return fallback;
    }
    return roundPrice(num, pair);
  };

  const entry = sanitizePrice(parsed.entry, confluence.suggestedEntry);
  const sl = sanitizePrice(parsed.sl, confluence.suggestedSl);
  const tp1 = sanitizePrice(parsed.tp1, confluence.suggestedTp1);
  const tp2 = sanitizePrice(parsed.tp2, confluence.suggestedTp2);

  const riskDollars = Number(((Math.max(100, accountBalance) * recommendedRiskPct) / 100).toFixed(2));
  const slDist = Math.max(spec.pipSize * 4, Math.abs(entry - sl));
  const slPips = slDist / spec.pipSize;
  const pipValPerLot = getDynamicPipValuePerStandardLot(pair, entry);
  const recommendedLots = Number(
    Math.min(10, Math.max(0.01, riskDollars / Math.max(0.0001, slPips * pipValPerLot))).toFixed(2),
  );

  const rawIndicators = Array.isArray(parsed.personalizedIndicators)
    ? parsed.personalizedIndicators.filter((id): id is IndicatorId =>
        VALID_INDICATORS.includes(id as IndicatorId),
      )
    : [];
  const personalizedIndicators =
    rawIndicators.length > 0 ? Array.from(new Set(rawIndicators)) : baselineIndicators.indicators;

  const rawStrats = Array.isArray(parsed.suggestedStrategies) ? parsed.suggestedStrategies : [];
  const suggestedStrategies: AiSuggestedStrategyItem[] = [];
  const seenStrats = new Set<StrategyName>();

  for (const item of rawStrats) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const stratName = STRATEGY_NAMES.find((s) => s === obj.strategyName);
    if (!stratName || seenStrats.has(stratName)) continue;
    seenStrats.add(stratName);

    const matchedScan = strategies.find((s) => s.strategyName === stratName) ?? strategies[0];
    const dirRaw = String(obj.direction ?? matchedScan?.direction ?? 'NEUTRAL').toUpperCase();
    const direction: 'BUY' | 'SELL' | 'NEUTRAL' =
      dirRaw === 'BUY' || dirRaw === 'SELL' ? dirRaw : 'NEUTRAL';

    suggestedStrategies.push({
      strategyName: stratName,
      fitScore: Math.min(99, Math.max(20, Math.round(Number(obj.fitScore) || matchedScan?.matchScore || 65))),
      reason: String(obj.reason ?? matchedScan?.summary ?? '').trim() || matchedScan.summary,
      direction,
      entry: matchedScan.entryPrice,
      sl: matchedScan.stopLoss,
      tp: matchedScan.takeProfit2,
    });
  }

  if (suggestedStrategies.length === 0) {
    for (const scan of [...strategies].sort((a, b) => b.matchScore - a.matchScore).slice(0, 3)) {
      suggestedStrategies.push({
        strategyName: scan.strategyName,
        fitScore: scan.matchScore,
        reason: scan.summary,
        direction: scan.direction,
        entry: scan.entryPrice,
        sl: scan.stopLoss,
        tp: scan.takeProfit2,
      });
    }
  }

  const checklist = Array.isArray(parsed.executionChecklist)
    ? parsed.executionChecklist.map((c) => String(c).trim()).filter(Boolean).slice(0, 5)
    : [];

  return {
    pair,
    timeframe,
    verdict,
    confidenceScore,
    recommendedRiskPct,
    riskDollars,
    recommendedLots,
    entry,
    sl,
    tp1,
    tp2,
    personalizedIndicators,
    indicatorRationale: String(parsed.indicatorRationale ?? baselineIndicators.rationale).trim(),
    suggestedStrategies: suggestedStrategies.slice(0, 3),
    decisionThesis: String(parsed.decisionThesis ?? confluence.reasoning).trim(),
    executionChecklist:
      checklist.length > 0
        ? checklist
        : [
            `Confirm ${pair} price action around ${entry}`,
            `Cap risk at ${recommendedRiskPct}% ($${riskDollars} / ${recommendedLots} lots)`,
            `Respect stop loss at ${sl} and trail stops after TP1 (${tp1})`,
          ],
    generatedAtMs: Date.now(),
  };
}

