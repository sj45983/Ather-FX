import React, { useState } from 'react';
import { BarChart3, BrainCircuit, Check, Layers, RefreshCw, Table2, Zap } from 'lucide-react';
import { PAIR_SPECS } from '../../engine/quantEngine.ts';
import type {
  ConfluenceAnalysis,
  ForexPair,
  IndicatorId,
  StrategyName,
  StrategyScanResult,
  TickSnapshot,
  Timeframe,
  TradeDirection,
  TradeHistoryItem,
  TradingViewRating,
  TradingViewScreenerRow,
  TradingViewTechnicalSummary,
} from '../../types/forex.ts';
import { AiDecisionAnalystTab } from './AiDecisionAnalystTab.tsx';

interface IndicatorsStrategiesPanelProps {
  uid: string;
  timeframe: Timeframe;
  accountBalance: number;
  defaultRiskPct: number;
  experienceLevel: 'Beginner' | 'Pro';
  snapshot: TickSnapshot | undefined;
  tradeHistory: TradeHistoryItem[];
  confluence: ConfluenceAnalysis | null;
  strategies: StrategyScanResult[];
  tvSummary: TradingViewTechnicalSummary | null;
  screenerRows: TradingViewScreenerRow[];
  enabledIndicators: IndicatorId[];
  activeStrategy: StrategyName;
  onToggleIndicator: (id: IndicatorId) => void;
  onSetIndicators: (next: IndicatorId[]) => void;
  onSelectStrategy: (name: StrategyName) => void;
  onSelectPair: (pair: ForexPair) => void;
  onRefreshScreener: () => void;
  onApplySetup: (setup: {
    direction: TradeDirection;
    entry: number;
    sl: number;
    tp: number;
    lotSize?: number;
    strategyTag: string;
  }) => void;
}

const INDICATOR_META: Array<{ id: IndicatorId; name: string; subtitle: string }> = [
  {
    id: 'adaptive_trend',
    name: 'AI Adaptive Trend Ribbon',
    subtitle: 'EMA 9/21/50/200 + ATR-Weighted HMA',
  },
  {
    id: 'smc_order_blocks',
    name: 'Smart Liquidity & Order Blocks',
    subtitle: 'Supply/Demand, FVG & BOS/CHoCH',
  },
  {
    id: 'momentum_divergence',
    name: 'Momentum & Divergence Scanner',
    subtitle: 'RSI(14), MACD & Stoch Divergence',
  },
  {
    id: 'volatility_heatmap',
    name: 'Volatility & Session Heatmap',
    subtitle: 'Bollinger/Keltner Squeeze & Killzones',
  },
];

function ratingColorClass(rating: TradingViewRating): string {
  if (rating === 'Strong Buy' || rating === 'Buy') return 'text-emerald-400';
  if (rating === 'Strong Sell' || rating === 'Sell') return 'text-rose-400';
  return 'text-amber-400';
}

export function IndicatorsStrategiesPanel({
  uid,
  timeframe,
  accountBalance,
  defaultRiskPct,
  experienceLevel,
  snapshot,
  tradeHistory,
  confluence,
  strategies,
  tvSummary,
  screenerRows,
  enabledIndicators,
  activeStrategy,
  onToggleIndicator,
  onSetIndicators,
  onSelectStrategy,
  onSelectPair,
  onRefreshScreener,
  onApplySetup,
}: IndicatorsStrategiesPanelProps) {
  const [panelTab, setPanelTab] = useState<'confluence' | 'ai_analyst' | 'tv_ratings' | 'screener'>('confluence');
  const [pivotMode, setPivotMode] = useState<'classic' | 'fibonacci'>('classic');

  const decimals = confluence ? PAIR_SPECS[confluence.pair].decimals : 5;
  const activeScan = strategies.find((s) => s.strategyName === activeStrategy) ?? strategies[0];

  const activePivotSet = tvSummary
    ? pivotMode === 'classic'
      ? tvSummary.pivots.classic
      : tvSummary.pivots.fibonacci
    : null;

  return (
    <div className="bg-[#0a0f1a] border-t border-white/10">
      {/* Compact Sub-View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-2 border-b border-white/5">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-900 border border-white/10">
          <button
            type="button"
            onClick={() => setPanelTab('confluence')}
            className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              panelTab === 'confluence'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>AI Confluence &amp; Strategies</span>
          </button>
          <button
            type="button"
            onClick={() => setPanelTab('ai_analyst')}
            className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              panelTab === 'ai_analyst'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <BrainCircuit className="w-3.5 h-3.5" />
            <span>AI Decision Analyst</span>
          </button>
          <button
            type="button"
            onClick={() => setPanelTab('tv_ratings')}
            className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              panelTab === 'tv_ratings'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>TV Ratings &amp; Pivots</span>
          </button>
          <button
            type="button"
            onClick={() => setPanelTab('screener')}
            className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              panelTab === 'screener'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Table2 className="w-3.5 h-3.5" />
            <span>TV Screener ({screenerRows.length})</span>
          </button>
        </div>

        {tvSummary && (
          <div className="text-[11px] font-mono tabular-nums text-slate-400 flex items-center gap-2">
            <span>{tvSummary.symbol}</span>
            <span>·</span>
            <span className={`font-semibold ${ratingColorClass(tvSummary.overallRating)}`}>
              {tvSummary.overallRating}
            </span>
          </div>
        )}
      </div>

      {panelTab === 'confluence' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 p-4">
          {/* Left: Multi-AI Confluence Indicators */}
          <div className="xl:col-span-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <Layers className="w-4 h-4 text-cyan-400" />
                <span>Multi-AI Confluence Layer</span>
              </div>
              {confluence && (
                <div className="text-xs font-mono tabular-nums text-slate-300">
                  Score {confluence.confluenceScore}% ·{' '}
                  <span
                    className={
                      confluence.bias === 'BULLISH'
                        ? 'text-emerald-400'
                        : confluence.bias === 'BEARISH'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                    }
                  >
                    {confluence.bias}
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {INDICATOR_META.map((ind) => {
                const active = enabledIndicators.includes(ind.id);
                const score =
                  ind.id === 'adaptive_trend'
                    ? confluence?.adaptiveTrend.score
                    : ind.id === 'smc_order_blocks'
                      ? confluence?.smcLiquidity.score
                      : ind.id === 'momentum_divergence'
                        ? confluence?.momentum.score
                        : confluence?.volatilityHeatmap.score;

                return (
                  <button
                    key={ind.id}
                    type="button"
                    onClick={() => onToggleIndicator(ind.id)}
                    className={`text-left rounded-xl p-2.5 border transition-colors cursor-pointer ${
                      active
                        ? 'bg-cyan-500/10 border-cyan-500/40 text-white'
                        : 'bg-slate-900/60 border-white/10 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium truncate">{ind.name}</span>
                      <span className="text-[11px] font-mono tabular-nums text-cyan-300 shrink-0">
                        {score ?? '--'}%
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 truncate">{ind.subtitle}</div>
                  </button>
                );
              })}
            </div>

            {confluence && (
              <div className="rounded-xl bg-slate-900/70 border border-white/10 p-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-400">
                    AI Trade Readiness · {confluence.volatilityHeatmap.activeSessionLabel}
                  </div>
                  <div className="text-xs text-slate-200 mt-0.5 truncate">
                    {confluence.reasoning}
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <div className="text-lg font-semibold text-white">
                    {confluence.tradeReadinessScore}%
                  </div>
                  <div
                    className={`text-[11px] font-semibold ${
                      confluence.signal === 'BUY'
                        ? 'text-emerald-400'
                        : confluence.signal === 'SELL'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                    }`}
                  >
                    {confluence.signal}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right: Famous Institutional AI Strategies */}
          <div className="xl:col-span-7 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <Zap className="w-4 h-4 text-amber-400" />
                <span>Institutional AI Strategies Engine</span>
              </div>
              <span className="text-[11px] text-slate-400">
                Click strategy to inspect &amp; plot setup
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {strategies.map((strat) => {
                const isSelected = strat.strategyName === activeStrategy;
                return (
                  <button
                    key={strat.strategyName}
                    type="button"
                    onClick={() => onSelectStrategy(strat.strategyName)}
                    className={`px-3 py-1.5 rounded-lg text-xs border transition-colors cursor-pointer whitespace-nowrap ${
                      isSelected
                        ? 'bg-amber-500/20 border-amber-400 text-amber-200 font-medium'
                        : 'bg-slate-900/70 border-white/10 text-slate-300 hover:border-white/25'
                    }`}
                  >
                    {strat.strategyName} ·{' '}
                    <span className="font-mono tabular-nums">{strat.matchScore}%</span>
                  </button>
                );
              })}
            </div>

            {activeScan && (
              <div className="rounded-xl bg-slate-900/70 border border-white/10 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-2 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="font-semibold text-white">{activeScan.strategyName}</span>
                    <span className="text-slate-400">·</span>
                    <span
                      className={`font-mono font-medium ${
                        activeScan.status === 'ACTIVE SETUP'
                          ? 'text-emerald-400'
                          : activeScan.status === 'FORMING'
                            ? 'text-cyan-400'
                            : 'text-amber-400'
                      }`}
                    >
                      {activeScan.status} ({activeScan.direction})
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="font-mono tabular-nums text-slate-300">
                      Hist Win {activeScan.historicalWinRate}%
                    </span>
                  </div>

                  <p className="text-xs text-slate-300">{activeScan.summary}</p>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                    {activeScan.checklist.map((item) => (
                      <span
                        key={item.label}
                        className={`inline-flex items-center gap-1 ${
                          item.met ? 'text-emerald-300' : 'text-slate-500'
                        }`}
                      >
                        <Check className="w-3 h-3" />
                        <span>{item.label}</span>
                      </span>
                    ))}
                  </div>
                </div>

                <div className="shrink-0 flex flex-col items-end gap-2">
                  <div className="text-[11px] font-mono tabular-nums text-slate-300 text-right">
                    <div>Entry {activeScan.entryPrice.toFixed(decimals)}</div>
                    <div className="text-rose-300">SL {activeScan.stopLoss.toFixed(decimals)}</div>
                    <div className="text-emerald-300">
                      TP2 {activeScan.takeProfit2.toFixed(decimals)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onApplySetup({
                        direction: activeScan.direction === 'SELL' ? 'SELL' : 'BUY',
                        entry: activeScan.entryPrice,
                        sl: activeScan.stopLoss,
                        tp: activeScan.takeProfit2,
                        strategyTag: activeScan.strategyName,
                      })
                    }
                    className="px-3.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Load Setup into Ticket
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {panelTab === 'ai_analyst' && (
        <AiDecisionAnalystTab
          uid={uid}
          pair={confluence?.pair ?? 'EUR/USD'}
          timeframe={timeframe}
          accountBalance={accountBalance}
          defaultRiskPct={defaultRiskPct}
          experienceLevel={experienceLevel}
          confluence={confluence}
          snapshot={snapshot}
          tradeHistory={tradeHistory}
          enabledIndicators={enabledIndicators}
          activeStrategy={activeStrategy}
          onSetIndicators={onSetIndicators}
          onSelectStrategy={onSelectStrategy}
          onApplySetup={onApplySetup}
        />
      )}

      {panelTab === 'tv_ratings' && tvSummary && (
        <div className="p-4 space-y-4">
          {/* 3 Summary Cards: Oscillators, Overall Summary, Moving Averages */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              { label: 'Oscillators (8)', data: tvSummary.oscillators },
              {
                label: `Summary (${tvSummary.timeframe})`,
                data: {
                  rating: tvSummary.overallRating,
                  buyCount: tvSummary.oscillators.buyCount + tvSummary.movingAverages.buyCount,
                  neutralCount:
                    tvSummary.oscillators.neutralCount + tvSummary.movingAverages.neutralCount,
                  sellCount: tvSummary.oscillators.sellCount + tvSummary.movingAverages.sellCount,
                },
              },
              { label: 'Moving Averages (8)', data: tvSummary.movingAverages },
            ].map((card) => (
              <div
                key={card.label}
                className="rounded-xl bg-slate-900/70 border border-white/10 p-3 flex items-center justify-between gap-3"
              >
                <div>
                  <div className="text-[11px] text-slate-400">{card.label}</div>
                  <div className={`text-sm font-semibold mt-0.5 ${ratingColorClass(card.data.rating)}`}>
                    {card.data.rating}
                  </div>
                </div>
                <div className="flex items-center gap-2.5 text-[11px] font-mono tabular-nums">
                  <span className="text-rose-400">S {card.data.sellCount}</span>
                  <span className="text-slate-400">N {card.data.neutralCount}</span>
                  <span className="text-emerald-400">B {card.data.buyCount}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Oscillators + MAs breakdown */}
            <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl bg-slate-900/60 border border-white/10 p-3">
                <div className="text-xs font-semibold text-white mb-2">Oscillators</div>
                <div className="space-y-1.5">
                  {tvSummary.oscillators.rows.map((row) => (
                    <div
                      key={row.name}
                      className="flex items-center justify-between text-[11px] gap-2"
                    >
                      <span className="text-slate-300 truncate">{row.name}</span>
                      <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                        <span className="text-slate-400">{row.value}</span>
                        <span
                          className={
                            row.signal === 'BUY'
                              ? 'text-emerald-400 font-semibold'
                              : row.signal === 'SELL'
                                ? 'text-rose-400 font-semibold'
                                : 'text-slate-500'
                          }
                        >
                          {row.signal}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl bg-slate-900/60 border border-white/10 p-3">
                <div className="text-xs font-semibold text-white mb-2">Moving Averages</div>
                <div className="space-y-1.5">
                  {tvSummary.movingAverages.rows.map((row) => (
                    <div
                      key={row.name}
                      className="flex items-center justify-between text-[11px] gap-2"
                    >
                      <span className="text-slate-300 truncate">{row.name}</span>
                      <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                        <span className="text-slate-400">{row.value.toFixed(decimals)}</span>
                        <span
                          className={
                            row.signal === 'BUY'
                              ? 'text-emerald-400 font-semibold'
                              : row.signal === 'SELL'
                                ? 'text-rose-400 font-semibold'
                                : 'text-slate-500'
                          }
                        >
                          {row.signal}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Classic / Fibonacci Pivots */}
            {activePivotSet && (
              <div className="lg:col-span-4 rounded-xl bg-slate-900/60 border border-white/10 p-3 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-white">Pivot Points</span>
                    <div className="flex items-center gap-1 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setPivotMode('classic')}
                        className={`px-2 py-0.5 rounded cursor-pointer ${
                          pivotMode === 'classic'
                            ? 'bg-cyan-500/20 text-cyan-200'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Classic
                      </button>
                      <button
                        type="button"
                        onClick={() => setPivotMode('fibonacci')}
                        className={`px-2 py-0.5 rounded cursor-pointer ${
                          pivotMode === 'fibonacci'
                            ? 'bg-cyan-500/20 text-cyan-200'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Fib
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums">
                    <span className="text-rose-300">R3 {activePivotSet.r3.toFixed(decimals)}</span>
                    <span className="text-emerald-300">S3 {activePivotSet.s3.toFixed(decimals)}</span>
                    <span className="text-rose-300">R2 {activePivotSet.r2.toFixed(decimals)}</span>
                    <span className="text-emerald-300">S2 {activePivotSet.s2.toFixed(decimals)}</span>
                    <span className="text-rose-300">R1 {activePivotSet.r1.toFixed(decimals)}</span>
                    <span className="text-emerald-300">S1 {activePivotSet.s1.toFixed(decimals)}</span>
                    <span className="col-span-2 text-cyan-300 pt-1 border-t border-white/10">
                      Pivot P {activePivotSet.p.toFixed(decimals)} · Fib 61.8%{' '}
                      {tvSummary.pivots.fibRetracements.r618.toFixed(decimals)}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const isSell =
                      tvSummary.overallRating === 'Sell' ||
                      tvSummary.overallRating === 'Strong Sell';
                    onApplySetup({
                      direction: isSell ? 'SELL' : 'BUY',
                      entry: tvSummary.price,
                      sl: isSell ? activePivotSet.r1 : activePivotSet.s1,
                      tp: isSell ? activePivotSet.s1 : activePivotSet.r1,
                      strategyTag: `TV ${pivotMode === 'classic' ? 'Classic' : 'Fib'} Pivot`,
                    });
                  }}
                  className="w-full py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer"
                >
                  Apply S1 / R1 to Ticket
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {panelTab === 'screener' && (
        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-xs text-slate-300">
              TradingView Multi-Pair Screener · Click any pair row to switch chart
            </div>
            <button
              type="button"
              onClick={onRefreshScreener}
              className="px-2.5 py-1 rounded-lg bg-slate-900 border border-white/10 text-[11px] text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Refresh Scan</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[11px] text-slate-400">
                  <th className="py-2 pr-3 font-medium">Symbol</th>
                  <th className="py-2 px-3 font-medium">Bid</th>
                  <th className="py-2 px-3 font-medium">24h %</th>
                  <th className="py-2 px-3 font-medium">RSI(14)</th>
                  <th className="py-2 px-3 font-medium">ADX(14)</th>
                  <th className="py-2 px-3 font-medium">Oscillators</th>
                  <th className="py-2 px-3 font-medium">Moving Avgs</th>
                  <th className="py-2 px-3 font-medium">TV Rating</th>
                  <th className="py-2 pl-3 font-medium text-right">Confluence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                {screenerRows.map((row) => {
                  const dec = PAIR_SPECS[row.pair].decimals;
                  const isActivePair = confluence?.pair === row.pair;
                  return (
                    <tr
                      key={row.pair}
                      onClick={() => onSelectPair(row.pair)}
                      className={`cursor-pointer transition-colors ${
                        isActivePair ? 'bg-cyan-500/10' : 'hover:bg-white/5'
                      }`}
                    >
                      <td className="py-2 pr-3 font-sans">
                        <div className="font-semibold text-white">{row.pair}</div>
                        <div className="text-[10px] text-slate-500">{row.symbol}</div>
                      </td>
                      <td className="py-2 px-3 text-slate-200">{row.bid.toFixed(dec)}</td>
                      <td
                        className={`py-2 px-3 ${
                          row.changePct24h >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {row.changePct24h >= 0 ? '+' : ''}
                        {row.changePct24h}%
                      </td>
                      <td className="py-2 px-3 text-slate-300">{row.rsi14}</td>
                      <td className="py-2 px-3 text-slate-300">{row.adx14}</td>
                      <td className={`py-2 px-3 font-sans ${ratingColorClass(row.oscillatorRating)}`}>
                        {row.oscillatorRating}
                      </td>
                      <td className={`py-2 px-3 font-sans ${ratingColorClass(row.maRating)}`}>
                        {row.maRating}
                      </td>
                      <td
                        className={`py-2 px-3 font-sans font-semibold ${ratingColorClass(
                          row.overallRating,
                        )}`}
                      >
                        {row.overallRating}
                      </td>
                      <td className="py-2 pl-3 text-right text-cyan-300">{row.confluenceScore}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
