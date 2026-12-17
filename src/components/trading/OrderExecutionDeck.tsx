import React, { useMemo, useState } from 'react';
import { Calculator, Sparkles } from 'lucide-react';
import {
  PAIR_SPECS,
  calculateRequiredMargin,
  computeAiDynamicRisk,
  getDynamicPipValuePerStandardLot,
  predictTradeProfitAndProbability,
  roundPrice,
} from '../../engine/quantEngine.ts';
import type {
  ConfluenceAnalysis,
  ForexPair,
  OrderType,
  TickSnapshot,
  TradeDirection,
  TradeHistoryItem,
  TradingAccount,
} from '../../types/forex.ts';
import { ProfitForecasterPanel } from './ProfitForecasterPanel.tsx';

interface OrderExecutionDeckProps {
  pair: ForexPair;
  snapshot: TickSnapshot | undefined;
  confluence: ConfluenceAnalysis | null;
  account: TradingAccount;
  defaultRiskPct: number;
  experienceLevel?: 'Beginner' | 'Pro';
  tradeHistory?: TradeHistoryItem[];
  floatingPnl: number;
  usedMargin: number;
  orderState: {
    direction: TradeDirection;
    orderType: OrderType;
    lotSize: number;
    entry: number;
    sl: number;
    tp: number;
  };
  onChangeOrderState: (next: {
    direction: TradeDirection;
    orderType: OrderType;
    lotSize: number;
    entry: number;
    sl: number;
    tp: number;
  }) => void;
  onChangeLeverage: (lev: number) => Promise<void>;
  onOpenCalculator: () => void;
  onExecuteOrder: (payload: {
    pair: ForexPair;
    direction: TradeDirection;
    orderType: OrderType;
    lotSize: number;
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    strategyTag: string;
    winProbability: number;
  }) => Promise<void>;
}

const LOT_PRESETS = [0.01, 0.1, 0.5, 1.0, 2.0];
const LEVERAGE_OPTIONS = [20, 50, 100, 200];

export function OrderExecutionDeck({
  pair,
  snapshot,
  confluence,
  account,
  defaultRiskPct,
  experienceLevel = 'Pro',
  tradeHistory = [],
  floatingPnl,
  usedMargin,
  orderState,
  onChangeOrderState,
  onChangeLeverage,
  onOpenCalculator,
  onExecuteOrder,
}: OrderExecutionDeckProps) {
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const spec = PAIR_SPECS[pair];
  const bid = snapshot?.bid ?? spec.initialPrice;
  const ask = snapshot?.ask ?? spec.initialPrice;
  const liveEntry =
    orderState.orderType === 'MARKET'
      ? orderState.direction === 'BUY'
        ? ask
        : bid
      : orderState.entry || (orderState.direction === 'BUY' ? ask : bid);

  const prediction = useMemo(
    () =>
      predictTradeProfitAndProbability({
        pair,
        direction: orderState.direction,
        lotSize: orderState.lotSize,
        entry: liveEntry,
        sl: orderState.sl,
        tp: orderState.tp,
        confluenceScore: confluence?.confluenceScore ?? 66,
        atr: snapshot?.atr,
        accountBalance: account.balance,
      }),
    [
      pair,
      orderState.direction,
      orderState.lotSize,
      liveEntry,
      orderState.sl,
      orderState.tp,
      confluence?.confluenceScore,
      snapshot?.atr,
      account.balance,
    ],
  );

  const equity = Number((account.balance + floatingPnl).toFixed(2));
  const orderMargin = calculateRequiredMargin(pair, orderState.lotSize, liveEntry, account.leverage);
  const freeMargin = Number(Math.max(0, equity - usedMargin).toFixed(2));
  const pipValPerLot = getDynamicPipValuePerStandardLot(pair, liveEntry);
  const positionPipValue = Number((pipValPerLot * orderState.lotSize).toFixed(2));

  const aiDynamicRisk = useMemo(
    () =>
      computeAiDynamicRisk({
        pair,
        direction: orderState.direction,
        entry: liveEntry,
        sl: orderState.sl,
        tp: orderState.tp,
        accountBalance: account.balance,
        baseRiskPct: defaultRiskPct,
        confluence,
        tradeHistory,
        preferences: { experienceLevel },
        atr: snapshot?.atr,
      }),
    [
      pair,
      orderState.direction,
      liveEntry,
      orderState.sl,
      orderState.tp,
      account.balance,
      defaultRiskPct,
      confluence,
      tradeHistory,
      experienceLevel,
      snapshot?.atr,
    ],
  );

  const applySafeRiskLot = () => {
    const slDist = Math.max(spec.pipSize * 4, Math.abs(liveEntry - orderState.sl));
    const slPips = slDist / spec.pipSize;
    const riskDollars = account.balance * (defaultRiskPct / 100);
    const safeLots = riskDollars / (slPips * pipValPerLot);
    const clamped = Number(Math.min(10, Math.max(0.01, safeLots)).toFixed(2));
    onChangeOrderState({ ...orderState, lotSize: clamped });
  };

  const applyAiRiskLot = () => {
    onChangeOrderState({ ...orderState, lotSize: aiDynamicRisk.recommendedLots });
    setFeedback(
      `Applied AI Risk ${aiDynamicRisk.recommendedRiskPct}% ($${aiDynamicRisk.riskDollars}) -> ${aiDynamicRisk.recommendedLots} lots.`,
    );
  };

  const handleSideSelect = (dir: TradeDirection) => {
    const atr = snapshot?.atr ?? spec.volatility * 2;
    const entry = dir === 'BUY' ? ask : bid;
    const sign = dir === 'BUY' ? 1 : -1;
    onChangeOrderState({
      ...orderState,
      direction: dir,
      entry: roundPrice(entry, pair),
      sl: roundPrice(entry - sign * atr * 1.4, pair),
      tp: roundPrice(entry + sign * atr * 2.8, pair),
    });
  };

  const handleSubmit = async () => {
    setFeedback(null);
    if (orderMargin > freeMargin) {
      setFeedback('Insufficient free margin for selected lot size.');
      return;
    }
    setSubmitting(true);
    try {
      await onExecuteOrder({
        pair,
        direction: orderState.direction,
        orderType: orderState.orderType,
        lotSize: orderState.lotSize,
        entryPrice: roundPrice(liveEntry, pair),
        stopLoss: roundPrice(orderState.sl, pair),
        takeProfit: roundPrice(orderState.tp, pair),
        strategyTag: 'Terminal Execution',
        winProbability: prediction.winProbability,
      });
      setFeedback(`${orderState.direction} ${orderState.lotSize} ${pair} executed.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Order failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 p-4 bg-[#0b111d] border-l border-white/10 h-full overflow-y-auto">
      {/* Account Margin Telemetry */}
      <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums pb-3 border-b border-white/10">
        <div>
          <span className="text-[11px] font-sans text-slate-400 block">Balance</span>
          <span className="text-slate-100 font-semibold">${account.balance.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
        </div>
        <div>
          <span className="text-[11px] font-sans text-slate-400 block">Live Equity</span>
          <span className={floatingPnl >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
            ${equity.toLocaleString('en-US', { minimumFractionDigits: 2 })}
          </span>
        </div>
        <div>
          <span className="text-[11px] font-sans text-slate-400 block">Free Margin</span>
          <span className="text-slate-300">${freeMargin.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
        </div>
        <div>
          <span className="text-[11px] font-sans text-slate-400 block">Order Margin</span>
          <span className="text-cyan-300">${orderMargin.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
        </div>
      </div>

      {/* Live Bid / Ask One-Click Quote Buttons */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => handleSideSelect('SELL')}
          className={`rounded-xl p-2.5 border text-left transition-colors cursor-pointer ${
            orderState.direction === 'SELL'
              ? 'bg-rose-500/20 border-rose-400 text-white'
              : 'bg-slate-900/80 border-white/10 text-slate-300 hover:border-rose-500/50'
          }`}
        >
          <div className="text-[11px] font-medium text-rose-300">SELL · BID</div>
          <div className="text-base font-mono font-semibold tabular-nums mt-0.5">
            {bid.toFixed(spec.decimals)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleSideSelect('BUY')}
          className={`rounded-xl p-2.5 border text-left transition-colors cursor-pointer ${
            orderState.direction === 'BUY'
              ? 'bg-emerald-500/20 border-emerald-400 text-white'
              : 'bg-slate-900/80 border-white/10 text-slate-300 hover:border-emerald-500/50'
          }`}
        >
          <div className="text-[11px] font-medium text-emerald-300">BUY · ASK</div>
          <div className="text-base font-mono font-semibold tabular-nums mt-0.5">
            {ask.toFixed(spec.decimals)}
          </div>
        </button>
      </div>

      {/* Order Type & Leverage */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Order Type</label>
          <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg bg-slate-900 border border-white/10">
            {(['MARKET', 'LIMIT', 'STOP'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onChangeOrderState({ ...orderState, orderType: t })}
                className={`py-1 text-[11px] font-medium rounded-md cursor-pointer whitespace-nowrap ${
                  orderState.orderType === t ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                {t.slice(0, 1) + t.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Leverage</label>
          <select
            value={account.leverage}
            onChange={(e) => void onChangeLeverage(Number(e.target.value))}
            className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
          >
            {LEVERAGE_OPTIONS.map((lev) => (
              <option key={lev} value={lev}>
                1:{lev}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Lot Size & Pip Value Calculator */}
      <div>
        <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
          <span className="text-slate-400">Lot Size · ${positionPipValue.toFixed(2)}/pip</span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onOpenCalculator}
              className="text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Calculator className="w-3 h-3 text-cyan-400" />
              <span>Risk Calc</span>
            </button>
            <button
              type="button"
              onClick={applySafeRiskLot}
              className="text-cyan-400 hover:text-cyan-300 cursor-pointer whitespace-nowrap"
            >
              Auto ({defaultRiskPct}%)
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="number"
            min="0.01"
            max="10"
            step="0.01"
            value={orderState.lotSize}
            onChange={(e) =>
              onChangeOrderState({
                ...orderState,
                lotSize: Math.min(10, Math.max(0.01, Number(e.target.value) || 0.01)),
              })
            }
            className="w-24 rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1.5 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-cyan-400"
          />
          <div className="flex-1 grid grid-cols-5 gap-1">
            {LOT_PRESETS.map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => onChangeOrderState({ ...orderState, lotSize: l })}
                className={`py-1.5 rounded text-[11px] font-mono tabular-nums border cursor-pointer ${
                  orderState.lotSize === l
                    ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                    : 'bg-slate-900 border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Separate AI-Powered Dynamic Risk % Allocation Engine */}
      <div className="rounded-xl bg-slate-900/75 border border-cyan-500/25 p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-cyan-300">
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            <span>AI-Powered Risk %</span>
          </div>
          <span className="text-[10px] font-medium text-slate-300 truncate">
            {aiDynamicRisk.regimeLabel}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
          <div className="flex items-baseline gap-2">
            <span className="text-sm font-semibold text-white">
              {aiDynamicRisk.recommendedRiskPct.toFixed(2)}%
            </span>
            <span className="text-[11px] text-slate-400">
              (${aiDynamicRisk.riskDollars.toLocaleString('en-US', { minimumFractionDigits: 2 })})
            </span>
          </div>
          <button
            type="button"
            onClick={applyAiRiskLot}
            className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-cyan-200 font-sans text-[11px] font-semibold cursor-pointer whitespace-nowrap"
          >
            Apply {aiDynamicRisk.recommendedLots} lots
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] font-mono tabular-nums text-slate-400">
          <span>Base {aiDynamicRisk.baseRiskPct}%</span>
          <span>
            Conf {aiDynamicRisk.confluenceAdjustmentPct >= 0 ? '+' : ''}
            {aiDynamicRisk.confluenceAdjustmentPct}%
          </span>
          <span>
            Vol {aiDynamicRisk.volatilityAdjustmentPct >= 0 ? '+' : ''}
            {aiDynamicRisk.volatilityAdjustmentPct}%
          </span>
          <span>Half-Kelly Cap {aiDynamicRisk.kellyCapPct}%</span>
        </div>
      </div>

      {/* Entry / Stop-Loss / Take-Profit Inputs */}
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Entry</label>
          <input
            type="number"
            step={spec.pipSize}
            disabled={orderState.orderType === 'MARKET'}
            value={liveEntry}
            onChange={(e) =>
              onChangeOrderState({ ...orderState, entry: Number(e.target.value) || liveEntry })
            }
            className="w-full rounded-lg bg-slate-900 border border-white/10 px-2 py-1.5 text-xs font-mono tabular-nums text-white disabled:opacity-60 focus:outline-none focus:border-cyan-400"
          />
        </div>
        <div>
          <label className="block text-[11px] text-rose-300 mb-1">Stop Loss</label>
          <input
            type="number"
            step={spec.pipSize}
            value={orderState.sl}
            onChange={(e) =>
              onChangeOrderState({ ...orderState, sl: Number(e.target.value) || orderState.sl })
            }
            className="w-full rounded-lg bg-slate-900 border border-rose-500/30 px-2 py-1.5 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-rose-400"
          />
        </div>
        <div>
          <label className="block text-[11px] text-emerald-300 mb-1">Take Profit</label>
          <input
            type="number"
            step={spec.pipSize}
            value={orderState.tp}
            onChange={(e) =>
              onChangeOrderState({ ...orderState, tp: Number(e.target.value) || orderState.tp })
            }
            className="w-full rounded-lg bg-slate-900 border border-emerald-500/30 px-2 py-1.5 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-emerald-400"
          />
        </div>
      </div>

      {feedback && (
        <div className="rounded-lg bg-slate-900 border border-white/10 px-3 py-2 text-xs text-slate-200">
          {feedback}
        </div>
      )}

      <button
        type="button"
        disabled={submitting}
        onClick={handleSubmit}
        className={`w-full py-2.5 px-4 rounded-xl font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
          orderState.direction === 'BUY'
            ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
            : 'bg-rose-500 hover:bg-rose-400 text-white'
        }`}
      >
        {submitting
          ? 'Routing Order...'
          : `${orderState.direction} ${orderState.lotSize} ${pair} (${orderState.orderType})`}
      </button>

      {/* Integrated Monte Carlo Profit & Probability Forecaster */}
      <ProfitForecasterPanel prediction={prediction} />
    </div>
  );
}
