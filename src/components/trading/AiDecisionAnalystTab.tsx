import React, { useEffect, useMemo, useState } from 'react';
import {
  BrainCircuit,
  Check,
  Layers,
  Loader2,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  PAIR_SPECS,
  buildPersonalizedIndicatorSuggestion,
  computeAiDynamicRisk,
} from '../../engine/quantEngine.ts';
import { authFetch } from '../../lib/firebase.ts';
import type {
  AiDecisionAnalystResponse,
  AiTraderPreferences,
  ConfluenceAnalysis,
  ForexPair,
  IndicatorId,
  PreferredSession,
  RiskAppetite,
  StrategyName,
  TickSnapshot,
  Timeframe,
  TradeDirection,
  TradeHistoryItem,
  TradingStyle,
} from '../../types/forex.ts';

interface AiDecisionAnalystTabProps {
  uid: string;
  pair: ForexPair;
  timeframe: Timeframe;
  accountBalance: number;
  defaultRiskPct: number;
  experienceLevel: 'Beginner' | 'Pro';
  confluence: ConfluenceAnalysis | null;
  snapshot: TickSnapshot | undefined;
  tradeHistory: TradeHistoryItem[];
  enabledIndicators: IndicatorId[];
  activeStrategy: StrategyName;
  onSetIndicators: (next: IndicatorId[]) => void;
  onSelectStrategy: (name: StrategyName) => void;
  onApplySetup: (setup: {
    direction: TradeDirection;
    entry: number;
    sl: number;
    tp: number;
    lotSize?: number;
    strategyTag: string;
  }) => void;
}

const INDICATOR_LABELS: Record<IndicatorId, string> = {
  adaptive_trend: 'AI Adaptive Trend Ribbon',
  smc_order_blocks: 'Smart Liquidity & Order Blocks',
  momentum_divergence: 'Momentum & Divergence Scanner',
  volatility_heatmap: 'Volatility & Session Heatmap',
};

const TRADING_STYLES: TradingStyle[] = ['Scalper', 'Intraday', 'Swing', 'News Momentum'];
const RISK_APPETITES: RiskAppetite[] = ['Conservative', 'Balanced', 'Aggressive'];
const SESSIONS: PreferredSession[] = ['All Sessions', 'London', 'New York', 'Tokyo'];

export function AiDecisionAnalystTab({
  uid,
  pair,
  timeframe,
  accountBalance,
  defaultRiskPct,
  experienceLevel,
  confluence,
  snapshot,
  tradeHistory,
  enabledIndicators,
  activeStrategy,
  onSetIndicators,
  onSelectStrategy,
  onApplySetup,
}: AiDecisionAnalystTabProps) {
  const storageKey = `aetherfx_ai_analyst_prefs_${uid}`;

  const [prefs, setPrefs] = useState<AiTraderPreferences>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AiTraderPreferences>;
        return {
          tradingStyle: TRADING_STYLES.includes(parsed.tradingStyle as TradingStyle)
            ? (parsed.tradingStyle as TradingStyle)
            : 'Intraday',
          riskAppetite: RISK_APPETITES.includes(parsed.riskAppetite as RiskAppetite)
            ? (parsed.riskAppetite as RiskAppetite)
            : 'Balanced',
          preferredSession: SESSIONS.includes(parsed.preferredSession as PreferredSession)
            ? (parsed.preferredSession as PreferredSession)
            : 'All Sessions',
          baseRiskPct:
            typeof parsed.baseRiskPct === 'number' && parsed.baseRiskPct >= 0.2 && parsed.baseRiskPct <= 3
              ? parsed.baseRiskPct
              : Math.min(3, Math.max(0.25, defaultRiskPct || 1)),
          experienceLevel,
        };
      }
    } catch {
      // Ignore storage read errors
    }
    return {
      tradingStyle: 'Intraday',
      riskAppetite: 'Balanced',
      preferredSession: 'All Sessions',
      baseRiskPct: Math.min(3, Math.max(0.25, defaultRiskPct || 1)),
      experienceLevel,
    };
  });

  const [customFocus, setCustomFocus] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<AiDecisionAnalystResponse | null>(null);
  const [appliedIndFlash, setAppliedIndFlash] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(prefs));
    } catch {
      // Ignore storage write errors
    }
  }, [prefs, storageKey]);

  const spec = PAIR_SPECS[pair];
  const decimals = spec.decimals;

  // Live instant quant baseline (updates every tick / preference tweak)
  const liveRiskPreview = useMemo(() => {
    const dir: TradeDirection = confluence?.bias === 'BEARISH' ? 'SELL' : 'BUY';
    const entry = confluence?.suggestedEntry ?? snapshot?.mid ?? spec.initialPrice;
    const atr = snapshot?.atr ?? confluence?.atr ?? spec.volatility * 2;
    const sl = confluence?.suggestedSl ?? (dir === 'BUY' ? entry - atr * 1.4 : entry + atr * 1.4);
    const tp = confluence?.suggestedTp2 ?? (dir === 'BUY' ? entry + atr * 2.8 : entry - atr * 2.8);
    return computeAiDynamicRisk({
      pair,
      direction: dir,
      entry,
      sl,
      tp,
      accountBalance,
      baseRiskPct: prefs.baseRiskPct,
      confluence,
      tradeHistory,
      preferences: prefs,
      atr,
    });
  }, [pair, spec, confluence, snapshot, accountBalance, prefs, tradeHistory]);

  const liveIndicatorPreview = useMemo(
    () =>
      buildPersonalizedIndicatorSuggestion({
        preferences: prefs,
        confluence,
        timeframe,
      }),
    [prefs, confluence, timeframe],
  );

  const handleRunAnalyst = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await authFetch('/api/ai/decision-analyst', {
        method: 'POST',
        body: JSON.stringify({
          pair,
          timeframe,
          accountBalance,
          preferences: prefs,
          tradeHistory: tradeHistory.slice(0, 40),
          customFocus: customFocus.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `AI Decision Analyst request failed (${res.status})`);
      }
      setReport(data as AiDecisionAnalystResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI Decision Analyst.');
    } finally {
      setLoading(false);
    }
  };

  const activeIndicators =
    report && report.pair === pair && report.timeframe === timeframe
      ? report.personalizedIndicators
      : liveIndicatorPreview.indicators;

  const activeIndicatorRationale =
    report && report.pair === pair && report.timeframe === timeframe
      ? report.indicatorRationale
      : liveIndicatorPreview.rationale;

  const indicatorsMatchChart =
    activeIndicators.length === enabledIndicators.length &&
    activeIndicators.every((id) => enabledIndicators.includes(id));

  const applyPersonalizedIndicators = () => {
    onSetIndicators(activeIndicators);
    setAppliedIndFlash(true);
    setTimeout(() => setAppliedIndFlash(false), 1800);
  };

  const isStaleReport = Boolean(report && (report.pair !== pair || report.timeframe !== timeframe));

  const verdictBadgeClass = (verdict: string) => {
    if (verdict === 'STRONG BUY' || verdict === 'BUY') {
      return 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300';
    }
    if (verdict === 'STRONG SELL' || verdict === 'SELL') {
      return 'bg-rose-500/20 border-rose-400/50 text-rose-300';
    }
    return 'bg-amber-500/20 border-amber-400/50 text-amber-200';
  };

  return (
    <div className="p-4 space-y-4">
      {/* Customization Bar */}
      <div className="rounded-xl bg-slate-900/70 border border-white/10 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <SlidersHorizontal className="w-4 h-4 text-cyan-400" />
            <span>Trader Customization Profile · {pair} ({timeframe})</span>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleRunAnalyst()}
            className="px-3.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {loading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Analyzing {pair}...</span>
              </>
            ) : (
              <>
                <BrainCircuit className="w-3.5 h-3.5" />
                <span>Run AI Decision Analyst</span>
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Trading Style</label>
            <select
              value={prefs.tradingStyle}
              onChange={(e) =>
                setPrefs((p) => ({ ...p, tradingStyle: e.target.value as TradingStyle }))
              }
              className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
            >
              {TRADING_STYLES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Risk Appetite</label>
            <select
              value={prefs.riskAppetite}
              onChange={(e) =>
                setPrefs((p) => ({ ...p, riskAppetite: e.target.value as RiskAppetite }))
              }
              className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
            >
              {RISK_APPETITES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Session Focus</label>
            <select
              value={prefs.preferredSession}
              onChange={(e) =>
                setPrefs((p) => ({ ...p, preferredSession: e.target.value as PreferredSession }))
              }
              className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
            >
              {SESSIONS.map((ses) => (
                <option key={ses} value={ses}>
                  {ses}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
              <span>Base Risk Ceiling</span>
              <span className="font-mono tabular-nums text-cyan-300">{prefs.baseRiskPct.toFixed(2)}%</span>
            </div>
            <input
              type="range"
              min="0.25"
              max="3.0"
              step="0.25"
              value={prefs.baseRiskPct}
              onChange={(e) =>
                setPrefs((p) => ({ ...p, baseRiskPct: Number(e.target.value) || 1.0 }))
              }
              className="w-full accent-cyan-400 cursor-pointer mt-1"
            />
          </div>
        </div>

        <input
          type="text"
          maxLength={240}
          value={customFocus}
          onChange={(e) => setCustomFocus(e.target.value)}
          placeholder="Optional decision brief (e.g. Looking for high-R:R continuation after London sweep)"
          className="w-full rounded-lg bg-slate-950 border border-white/10 px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
        />
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* Main 3-Column AI Output Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Col 1: Separate AI-Powered Dynamic Risk % & Decision Card */}
        <div className="xl:col-span-5 rounded-xl bg-slate-900/70 border border-white/10 p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <Sparkles className="w-4 h-4 text-cyan-400" />
              <span>AI Decision &amp; Dynamic Risk %</span>
            </div>
            {report ? (
              <span
                className={`px-2 py-0.5 rounded-md border text-[11px] font-mono font-semibold ${verdictBadgeClass(
                  report.verdict,
                )}`}
              >
                {report.verdict} · {report.confidenceScore}%
              </span>
            ) : (
              <span className="text-[11px] font-mono text-cyan-300">{liveRiskPreview.regimeLabel}</span>
            )}
          </div>

          {isStaleReport && (
            <div className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-400/25 rounded-lg px-2.5 py-1.5">
              Showing AI report for {report?.pair} ({report?.timeframe}). Click Run AI Decision Analyst
              to refresh for {pair} ({timeframe}).
            </div>
          )}

          {/* Separate AI Risk % Telemetry Strip */}
          <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-950 border border-cyan-500/20 p-2.5 font-mono tabular-nums">
            <div>
              <span className="text-[10px] font-sans text-slate-400 block">AI Risk %</span>
              <span className="text-sm font-semibold text-cyan-300">
                {(report && !isStaleReport ? report.recommendedRiskPct : liveRiskPreview.recommendedRiskPct).toFixed(2)}%
              </span>
            </div>
            <div>
              <span className="text-[10px] font-sans text-slate-400 block">Risk Budget</span>
              <span className="text-sm font-semibold text-white">
                ${(report && !isStaleReport ? report.riskDollars : liveRiskPreview.riskDollars).toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </span>
            </div>
            <div>
              <span className="text-[10px] font-sans text-slate-400 block">AI Lot Size</span>
              <span className="text-sm font-semibold text-emerald-300">
                {(report && !isStaleReport ? report.recommendedLots : liveRiskPreview.recommendedLots).toFixed(2)} lots
              </span>
            </div>
          </div>

          {report ? (
            <>
              <p className="text-xs text-slate-200 leading-relaxed">{report.decisionThesis}</p>

              <div className="grid grid-cols-4 gap-2 text-[11px] font-mono tabular-nums bg-slate-950/70 rounded-lg p-2 border border-white/5">
                <div>
                  <span className="text-slate-500 block font-sans">Entry</span>
                  <span className="text-white">{report.entry.toFixed(decimals)}</span>
                </div>
                <div>
                  <span className="text-rose-400 block font-sans">SL</span>
                  <span className="text-rose-300">{report.sl.toFixed(decimals)}</span>
                </div>
                <div>
                  <span className="text-emerald-400 block font-sans">TP1</span>
                  <span className="text-emerald-300">{report.tp1.toFixed(decimals)}</span>
                </div>
                <div>
                  <span className="text-emerald-400 block font-sans">TP2</span>
                  <span className="text-emerald-200">{report.tp2.toFixed(decimals)}</span>
                </div>
              </div>

              <ul className="space-y-1 text-[11px] text-slate-300">
                {report.executionChecklist.map((step) => (
                  <li key={step} className="flex items-start gap-1.5">
                    <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                    <span>{step}</span>
                  </li>
                ))}
              </ul>

              <button
                type="button"
                onClick={() =>
                  onApplySetup({
                    direction:
                      report.verdict === 'SELL' || report.verdict === 'STRONG SELL' ? 'SELL' : 'BUY',
                    entry: report.entry,
                    sl: report.sl,
                    tp: report.tp2,
                    lotSize: report.recommendedLots,
                    strategyTag: `AI Analyst (${report.verdict})`,
                  })
                }
                className="w-full py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs cursor-pointer transition-colors"
              >
                Apply AI Decision &amp; Risk ({report.recommendedLots} lots) to Ticket
              </button>
            </>
          ) : (
            <div className="space-y-2.5 text-xs text-slate-300">
              <p className="leading-relaxed text-slate-400">{liveRiskPreview.rationale}</p>
              <div className="flex flex-wrap gap-2 text-[11px] font-mono tabular-nums text-slate-400">
                <span>Half-Kelly Cap {liveRiskPreview.kellyCapPct}%</span>
                <span>·</span>
                <span>SL Dist {liveRiskPreview.slPips}p</span>
                <span>·</span>
                <span>Mult {liveRiskPreview.riskMultiplier}x</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  onApplySetup({
                    direction: confluence?.bias === 'BEARISH' ? 'SELL' : 'BUY',
                    entry: confluence?.suggestedEntry ?? snapshot?.mid ?? spec.initialPrice,
                    sl:
                      confluence?.suggestedSl ??
                      (confluence?.bias === 'BEARISH'
                        ? (snapshot?.mid ?? spec.initialPrice) + spec.volatility * 2.5
                        : (snapshot?.mid ?? spec.initialPrice) - spec.volatility * 2.5),
                    tp:
                      confluence?.suggestedTp2 ??
                      (confluence?.bias === 'BEARISH'
                        ? (snapshot?.mid ?? spec.initialPrice) - spec.volatility * 5
                        : (snapshot?.mid ?? spec.initialPrice) + spec.volatility * 5),
                    lotSize: liveRiskPreview.recommendedLots,
                    strategyTag: `AI Risk (${liveRiskPreview.regimeLabel})`,
                  })
                }
                className="w-full py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-200 font-medium text-xs cursor-pointer"
              >
                Apply Quant AI Risk ({liveRiskPreview.recommendedLots} lots)
              </button>
            </div>
          )}
        </div>

        {/* Col 2: AI-Personalized Indicator Preset */}
        <div className="xl:col-span-3 rounded-xl bg-slate-900/70 border border-white/10 p-3.5 flex flex-col justify-between gap-3">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <Layers className="w-4 h-4 text-cyan-400" />
              <span>AI-Personalized Indicators</span>
            </div>

            <p className="text-[11px] text-slate-300 leading-relaxed">{activeIndicatorRationale}</p>

            <div className="space-y-1.5">
              {(Object.keys(INDICATOR_LABELS) as IndicatorId[]).map((indId) => {
                const recommended = activeIndicators.includes(indId);
                const currentlyActive = enabledIndicators.includes(indId);
                return (
                  <div
                    key={indId}
                    className={`rounded-lg px-2.5 py-2 border text-[11px] flex items-center justify-between gap-2 ${
                      recommended
                        ? 'bg-cyan-500/10 border-cyan-400/40 text-white'
                        : 'bg-slate-950/60 border-white/5 text-slate-500'
                    }`}
                  >
                    <span className="truncate font-medium">{INDICATOR_LABELS[indId]}</span>
                    <span className="shrink-0 font-mono text-[10px]">
                      {recommended ? (currentlyActive ? 'ACTIVE' : 'AI PICK') : 'OFF'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={applyPersonalizedIndicators}
            className="w-full py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer transition-colors"
          >
            {appliedIndFlash
              ? 'Applied AI Indicator Stack'
              : indicatorsMatchChart
                ? 'Synced with Live Chart'
                : 'Apply AI Indicators to Chart'}
          </button>
        </div>

        {/* Col 3: AI Strategy Suggestions */}
        <div className="xl:col-span-4 rounded-xl bg-slate-900/70 border border-white/10 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <Zap className="w-4 h-4 text-amber-400" />
              <span>AI Strategy Suggestions</span>
            </div>
            <span className="text-[11px] text-slate-400">
              {report && !isStaleReport ? 'AI Ranked Top 3' : 'Click Run Analyst for AI thesis'}
            </span>
          </div>

          {report && report.suggestedStrategies.length > 0 ? (
            <div className="space-y-2">
              {report.suggestedStrategies.map((strat, idx) => {
                const isSelected = activeStrategy === strat.strategyName;
                return (
                  <div
                    key={strat.strategyName}
                    className={`rounded-lg p-2.5 border space-y-1.5 ${
                      isSelected
                        ? 'bg-amber-500/10 border-amber-400/50'
                        : 'bg-slate-950/70 border-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-white truncate">
                        #{idx + 1} {strat.strategyName}
                      </span>
                      <span className="font-mono tabular-nums text-amber-300 shrink-0">
                        {strat.fitScore}% · {strat.direction}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 leading-relaxed">{strat.reason}</p>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[10px] font-mono tabular-nums text-slate-400">
                        E {strat.entry.toFixed(decimals)} · SL {strat.sl.toFixed(decimals)} · TP{' '}
                        {strat.tp.toFixed(decimals)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectStrategy(strat.strategyName);
                          onApplySetup({
                            direction: strat.direction === 'SELL' ? 'SELL' : 'BUY',
                            entry: strat.entry,
                            sl: strat.sl,
                            tp: strat.tp,
                            lotSize: report.recommendedLots,
                            strategyTag: strat.strategyName,
                          });
                        }}
                        className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px] cursor-pointer whitespace-nowrap"
                      >
                        Activate &amp; Load
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-lg bg-slate-950/70 border border-white/10 p-3 text-xs text-slate-400 space-y-2">
              <p className="leading-relaxed">
                Click <span className="text-cyan-300 font-medium">Run AI Decision Analyst</span> above
                to generate customized Gemini strategy rankings matched to your{' '}
                <span className="text-white">{prefs.tradingStyle}</span> style,{' '}
                <span className="text-white">{prefs.riskAppetite}</span> risk profile, and live{' '}
                <span className="text-white">{pair}</span> structure.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
