import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Calculator, Check, RefreshCw, X } from 'lucide-react';
import {
  FOREX_PAIRS,
  PAIR_SPECS,
  calculatePositionSizing,
  priceDeltaToPips,
  roundPrice,
  type AccountCurrency,
} from '../../engine/quantEngine.ts';
import type {
  ConfluenceAnalysis,
  ForexPair,
  OrderType,
  TickSnapshot,
  TradeDirection,
  TradingAccount,
} from '../../types/forex.ts';

interface PositionSizingCalculatorModalProps {
  open: boolean;
  onClose: () => void;
  pair: ForexPair;
  snapshots: Record<ForexPair, TickSnapshot>;
  confluence: ConfluenceAnalysis | null;
  account: TradingAccount;
  defaultRiskPct: number;
  orderState: {
    direction: TradeDirection;
    orderType: OrderType;
    lotSize: number;
    entry: number;
    sl: number;
    tp: number;
  };
  onApplyToOrder: (next: {
    pair: ForexPair;
    direction: TradeDirection;
    lotSize: number;
    entry: number;
    sl: number;
    tp: number;
  }) => void;
}

const ACCOUNT_CURRENCIES: AccountCurrency[] = ['USD', 'EUR', 'GBP', 'JPY', 'CAD'];
const RISK_PCT_PRESETS = [0.25, 0.5, 1.0, 2.0, 3.0];
const RR_PRESETS = [1.5, 2.0, 2.5, 3.0, 4.0];
const LEVERAGE_PRESETS = [20, 50, 100, 200, 500];

export function PositionSizingCalculatorModal({
  open,
  onClose,
  pair: terminalPair,
  snapshots,
  confluence,
  account,
  defaultRiskPct,
  orderState,
  onApplyToOrder,
}: PositionSizingCalculatorModalProps) {
  const [pair, setPair] = useState<ForexPair>(terminalPair);
  const [direction, setDirection] = useState<TradeDirection>(orderState.direction);
  const [accountCurrency, setAccountCurrency] = useState<AccountCurrency>('USD');
  const [balanceInput, setBalanceInput] = useState<number>(account.balance);
  const [leverage, setLeverage] = useState<number>(account.leverage);

  const [riskMode, setRiskMode] = useState<'pct' | 'amount'>('pct');
  const [riskPct, setRiskPct] = useState<number>(defaultRiskPct);
  const [fixedRiskAmount, setFixedRiskAmount] = useState<number>(
    Number(((account.balance * defaultRiskPct) / 100).toFixed(2)),
  );

  const [levelMode, setLevelMode] = useState<'price' | 'pips'>('price');
  const [entryPrice, setEntryPrice] = useState<number>(orderState.entry);
  const [slPrice, setSlPrice] = useState<number>(orderState.sl);
  const [tpPrice, setTpPrice] = useState<number>(orderState.tp);
  const [slPipsInput, setSlPipsInput] = useState<number>(20);
  const [targetRrInput, setTargetRrInput] = useState<number>(2.0);

  // Hydrate modal inputs whenever opened
  useEffect(() => {
    if (!open) return;
    setPair(terminalPair);
    setDirection(orderState.direction);
    setBalanceInput(account.balance);
    setLeverage(account.leverage);
    setRiskPct(defaultRiskPct);
    setFixedRiskAmount(Number(((account.balance * defaultRiskPct) / 100).toFixed(2)));
    setEntryPrice(orderState.entry);
    setSlPrice(orderState.sl);
    setTpPrice(orderState.tp);
    const slPips = Math.max(2, Math.abs(priceDeltaToPips(orderState.entry - orderState.sl, terminalPair)));
    const tpPips = Math.max(2, Math.abs(priceDeltaToPips(orderState.tp - orderState.entry, terminalPair)));
    setSlPipsInput(Number(slPips.toFixed(1)));
    setTargetRrInput(Number((tpPips / Math.max(0.5, slPips)).toFixed(2)));
  }, [open, terminalPair, orderState, account.balance, account.leverage, defaultRiskPct]);

  const livePrices = useMemo(() => {
    const out: Partial<Record<ForexPair, number>> = {};
    for (const p of FOREX_PAIRS) {
      if (snapshots[p]?.mid) out[p] = snapshots[p].mid;
    }
    return out;
  }, [snapshots]);

  const spec = PAIR_SPECS[pair];
  const snap = snapshots[pair];

  const syncPairLevelsFromLive = (targetPair: ForexPair, targetDir: TradeDirection) => {
    const s = snapshots[targetPair];
    const pSpec = PAIR_SPECS[targetPair];
    const atr = s?.atr ?? pSpec.volatility * 2;
    const liveEntry = roundPrice(
      targetDir === 'BUY' ? (s?.ask ?? pSpec.initialPrice) : (s?.bid ?? pSpec.initialPrice),
      targetPair,
    );
    const sign = targetDir === 'BUY' ? 1 : -1;
    const nextSl = roundPrice(liveEntry - sign * atr * 1.4, targetPair);
    const nextTp = roundPrice(liveEntry + sign * atr * 2.8, targetPair);
    setEntryPrice(liveEntry);
    setSlPrice(nextSl);
    setTpPrice(nextTp);
    const computedSlPips = Math.max(2, Math.abs(priceDeltaToPips(liveEntry - nextSl, targetPair)));
    setSlPipsInput(Number(computedSlPips.toFixed(1)));
    setTargetRrInput(2.0);
  };

  const handlePairChange = (nextPair: ForexPair) => {
    setPair(nextPair);
    syncPairLevelsFromLive(nextPair, direction);
  };

  const handleDirectionChange = (nextDir: TradeDirection) => {
    setDirection(nextDir);
    if (levelMode === 'price') {
      const distSl = Math.max(spec.pipSize * 4, Math.abs(entryPrice - slPrice));
      const distTp = Math.max(spec.pipSize * 4, Math.abs(tpPrice - entryPrice));
      const sign = nextDir === 'BUY' ? 1 : -1;
      const liveE = roundPrice(
        nextDir === 'BUY' ? (snap?.ask ?? entryPrice) : (snap?.bid ?? entryPrice),
        pair,
      );
      setEntryPrice(liveE);
      setSlPrice(roundPrice(liveE - sign * distSl, pair));
      setTpPrice(roundPrice(liveE + sign * distTp, pair));
    }
  };

  const loadAiConfluenceLevels = () => {
    if (!confluence || confluence.pair !== pair) {
      syncPairLevelsFromLive(pair, direction);
      return;
    }
    const aiDir: TradeDirection = confluence.signal === 'SELL' ? 'SELL' : 'BUY';
    setDirection(aiDir);
    setEntryPrice(confluence.suggestedEntry);
    setSlPrice(confluence.suggestedSl);
    setTpPrice(confluence.suggestedTp2);
    const slP = Math.max(2, Math.abs(priceDeltaToPips(confluence.suggestedEntry - confluence.suggestedSl, pair)));
    const tpP = Math.max(2, Math.abs(priceDeltaToPips(confluence.suggestedTp2 - confluence.suggestedEntry, pair)));
    setSlPipsInput(Number(slP.toFixed(1)));
    setTargetRrInput(Number((tpP / Math.max(0.5, slP)).toFixed(2)));
  };

  const effectivePrices = useMemo(() => {
    if (levelMode === 'price') {
      return {
        entry: entryPrice,
        sl: slPrice,
        tp: tpPrice,
      };
    }
    const sign = direction === 'BUY' ? 1 : -1;
    const safeSlPips = Math.max(1, slPipsInput);
    const safeRr = Math.max(0.2, targetRrInput);
    return {
      entry: entryPrice,
      sl: roundPrice(entryPrice - sign * safeSlPips * spec.pipSize, pair),
      tp: roundPrice(entryPrice + sign * safeSlPips * safeRr * spec.pipSize, pair),
    };
  }, [levelMode, entryPrice, slPrice, tpPrice, slPipsInput, targetRrInput, direction, spec.pipSize, pair]);

  const effectiveRiskAmount =
    riskMode === 'pct'
      ? Math.max(0.5, (balanceInput * riskPct) / 100)
      : Math.max(0.5, fixedRiskAmount);

  const sizing = useMemo(
    () =>
      calculatePositionSizing({
        pair,
        direction,
        accountCurrency,
        accountBalance: balanceInput,
        leverage,
        riskAmount: effectiveRiskAmount,
        entryPrice: effectivePrices.entry,
        stopLoss: effectivePrices.sl,
        takeProfit: effectivePrices.tp,
        livePrices,
        winProbabilityPct: confluence?.pair === pair ? confluence.confluenceScore : 55,
      }),
    [
      pair,
      direction,
      accountCurrency,
      balanceInput,
      leverage,
      effectiveRiskAmount,
      effectivePrices,
      livePrices,
      confluence,
    ],
  );

  if (!open) return null;

  const sym = sizing.currencySymbol;
  const totalBar = Math.max(1, sizing.slPips + sizing.tpPips);
  const riskBarPct = Math.min(80, Math.max(15, (sizing.slPips / totalBar) * 100));
  const rewardBarPct = 100 - riskBarPct;

  const formatMoney = (val: number) =>
    `${sym}${val.toLocaleString('en-US', {
      minimumFractionDigits: accountCurrency === 'JPY' ? 0 : 2,
      maximumFractionDigits: accountCurrency === 'JPY' ? 0 : 2,
    })}`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Position Sizing and Risk-Reward Calculator"
    >
      <div className="w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl bg-[#0b111e] border border-white/15 shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-white/10 bg-[#0d1424]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-400 shrink-0">
              <Calculator className="w-4 h-4" />
            </div>
            <div>
              <h2
                className="text-base font-semibold text-white tracking-tight"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Position Sizing &amp; Risk-Reward Calculator
              </h2>
              <p className="text-xs text-slate-400">
                Live cross-rate pip value engine · {pair} ({spec.contractSize.toLocaleString()} units/lot)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close calculator"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Two-Column Calculator Body */}
        <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* LEFT COLUMN: Inputs */}
          <div className="lg:col-span-5 space-y-4">
            {/* Pair & Direction */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Currency Pair</label>
                <select
                  value={pair}
                  onChange={(e) => handlePairChange(e.target.value as ForexPair)}
                  className="w-full rounded-lg bg-slate-900 border border-white/10 px-3 py-2 text-xs font-semibold text-white focus:outline-none focus:border-cyan-400"
                >
                  {FOREX_PAIRS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Trade Direction</label>
                <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-900 border border-white/10">
                  {(['BUY', 'SELL'] as const).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => handleDirectionChange(dir)}
                      className={`py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                        direction === dir
                          ? dir === 'BUY'
                            ? 'bg-emerald-500 text-slate-950'
                            : 'bg-rose-500 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {dir}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Account Currency, Balance, Leverage */}
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Acct Currency</label>
                <select
                  value={accountCurrency}
                  onChange={(e) => setAccountCurrency(e.target.value as AccountCurrency)}
                  className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-2 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
                >
                  {ACCOUNT_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Balance ({sym})</label>
                <input
                  type="number"
                  min="100"
                  step="100"
                  value={balanceInput}
                  onChange={(e) => setBalanceInput(Math.max(100, Number(e.target.value) || 100))}
                  className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-2 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-cyan-400"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Leverage</label>
                <select
                  value={leverage}
                  onChange={(e) => setLeverage(Number(e.target.value))}
                  className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-2 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
                >
                  {LEVERAGE_PRESETS.map((lev) => (
                    <option key={lev} value={lev}>
                      1:{lev}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Risk Sizing Mode (% vs Fixed $) */}
            <div className="pt-2 border-t border-white/10 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">Risk Budget</span>
                <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-900 border border-white/10">
                  <button
                    type="button"
                    onClick={() => setRiskMode('pct')}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                      riskMode === 'pct' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-400'
                    }`}
                  >
                    % Balance
                  </button>
                  <button
                    type="button"
                    onClick={() => setRiskMode('amount')}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                      riskMode === 'amount'
                        ? 'bg-cyan-500 text-slate-950 font-semibold'
                        : 'text-slate-400'
                    }`}
                  >
                    Fixed {accountCurrency}
                  </button>
                </div>
              </div>

              {riskMode === 'pct' ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-5 gap-1.5">
                    {RISK_PCT_PRESETS.map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setRiskPct(pct)}
                        className={`py-1.5 rounded-lg border text-xs font-mono tabular-nums cursor-pointer ${
                          riskPct === pct
                            ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold'
                            : 'bg-slate-900 border-white/10 text-slate-400 hover:text-white'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-3">
                    <input
                      type="range"
                      min="0.1"
                      max="10"
                      step="0.05"
                      value={riskPct}
                      onChange={(e) => setRiskPct(Number(e.target.value))}
                      className="flex-1 accent-cyan-400"
                    />
                    <input
                      type="number"
                      min="0.1"
                      max="25"
                      step="0.1"
                      value={riskPct}
                      onChange={(e) =>
                        setRiskPct(Math.min(25, Math.max(0.1, Number(e.target.value) || 0.1)))
                      }
                      className="w-20 rounded-lg bg-slate-900 border border-white/10 px-2 py-1.5 text-xs font-mono tabular-nums text-white text-right focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="1"
                    step="10"
                    value={fixedRiskAmount}
                    onChange={(e) =>
                      setFixedRiskAmount(Math.max(1, Number(e.target.value) || 1))
                    }
                    className="flex-1 rounded-lg bg-slate-900 border border-white/10 px-3 py-2 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-cyan-400"
                  />
                  <span className="text-xs font-mono tabular-nums text-slate-400">
                    = {sizing.riskPct}% of balance
                  </span>
                </div>
              )}
            </div>

            {/* Price Levels vs Pip Distance */}
            <div className="pt-2 border-t border-white/10 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-300">Entry / Stop / Target</span>
                <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-900 border border-white/10">
                  <button
                    type="button"
                    onClick={() => setLevelMode('price')}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                      levelMode === 'price'
                        ? 'bg-cyan-500 text-slate-950 font-semibold'
                        : 'text-slate-400'
                    }`}
                  >
                    By Price
                  </button>
                  <button
                    type="button"
                    onClick={() => setLevelMode('pips')}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                      levelMode === 'pips'
                        ? 'bg-cyan-500 text-slate-950 font-semibold'
                        : 'text-slate-400'
                    }`}
                  >
                    By Pips &amp; R:R
                  </button>
                </div>
              </div>

              {levelMode === 'price' ? (
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Entry</label>
                    <input
                      type="number"
                      step={spec.pipSize}
                      value={entryPrice}
                      onChange={(e) => setEntryPrice(Number(e.target.value) || entryPrice)}
                      className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1.5 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-rose-300 mb-1">Stop Loss</label>
                    <input
                      type="number"
                      step={spec.pipSize}
                      value={slPrice}
                      onChange={(e) => setSlPrice(Number(e.target.value) || slPrice)}
                      className="w-full rounded-lg bg-slate-900 border border-rose-500/30 px-2.5 py-1.5 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-rose-400"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-emerald-300 mb-1">Take Profit</label>
                    <input
                      type="number"
                      step={spec.pipSize}
                      value={tpPrice}
                      onChange={(e) => setTpPrice(Number(e.target.value) || tpPrice)}
                      className="w-full rounded-lg bg-slate-900 border border-emerald-500/30 px-2.5 py-1.5 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Entry</label>
                      <input
                        type="number"
                        step={spec.pipSize}
                        value={entryPrice}
                        onChange={(e) => setEntryPrice(Number(e.target.value) || entryPrice)}
                        className="w-full rounded-lg bg-slate-900 border border-white/10 px-2 py-1.5 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-rose-300 mb-1">SL Pips</label>
                      <input
                        type="number"
                        min="1"
                        step="0.5"
                        value={slPipsInput}
                        onChange={(e) => setSlPipsInput(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full rounded-lg bg-slate-900 border border-rose-500/30 px-2 py-1.5 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-rose-400"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-emerald-300 mb-1">Target R:R</label>
                      <input
                        type="number"
                        min="0.2"
                        step="0.1"
                        value={targetRrInput}
                        onChange={(e) =>
                          setTargetRrInput(Math.max(0.2, Number(e.target.value) || 1))
                        }
                        className="w-full rounded-lg bg-slate-900 border border-emerald-500/30 px-2 py-1.5 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-emerald-400"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {RR_PRESETS.map((rr) => (
                      <button
                        key={rr}
                        type="button"
                        onClick={() => setTargetRrInput(rr)}
                        className={`py-1 rounded border text-[11px] font-mono cursor-pointer ${
                          targetRrInput === rr
                            ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                            : 'bg-slate-900 border-white/10 text-slate-400 hover:text-white'
                        }`}
                      >
                        1:{rr}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => syncPairLevelsFromLive(pair, direction)}
                  className="text-[11px] text-slate-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Sync Live Quote</span>
                </button>
                <button
                  type="button"
                  onClick={loadAiConfluenceLevels}
                  className="text-[11px] text-cyan-400 hover:text-cyan-300 cursor-pointer"
                >
                  Load AI Confluence Levels
                </button>
              </div>
            </div>

            {!sizing.isDirectionValid && (
              <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                <span>
                  {direction === 'BUY'
                    ? 'For a BUY order, Stop Loss should be below Entry and Take Profit above Entry.'
                    : 'For a SELL order, Stop Loss should be above Entry and Take Profit below Entry.'}
                </span>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN: Computed Sizing, Pip Value Matrix, R:R Bar & R-Multiple Ladder */}
          <div className="lg:col-span-7 space-y-4">
            {/* Top Primary Sizing & Outcome Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl bg-slate-900/70 border border-white/10 p-4 font-mono tabular-nums">
              <div>
                <div className="text-[11px] font-sans text-slate-400">Recommended Size</div>
                <div className="text-xl font-semibold text-cyan-300 mt-0.5">
                  {sizing.recommendedLots.toFixed(2)} lots
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {sizing.recommendedUnits.toLocaleString()} units
                </div>
              </div>
              <div>
                <div className="text-[11px] font-sans text-slate-400">Risk at SL</div>
                <div className="text-xl font-semibold text-rose-400 mt-0.5">
                  -{formatMoney(sizing.actualRiskAmount)}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {sizing.slPips} pips · {sizing.riskPct}%
                </div>
              </div>
              <div>
                <div className="text-[11px] font-sans text-slate-400">Reward at TP</div>
                <div className="text-xl font-semibold text-emerald-400 mt-0.5">
                  +{formatMoney(sizing.potentialProfit)}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {sizing.tpPips} pips · +{sizing.potentialReturnPct}%
                </div>
              </div>
              <div>
                <div className="text-[11px] font-sans text-slate-400">Required Margin</div>
                <div className="text-xl font-semibold text-white mt-0.5">
                  {formatMoney(sizing.requiredMargin)}
                </div>
                <div
                  className={`text-[11px] mt-0.5 ${
                    sizing.marginUtilizationPct > 70 ? 'text-amber-400' : 'text-slate-400'
                  }`}
                >
                  {sizing.marginUtilizationPct}% of balance
                </div>
              </div>
            </div>

            {/* Risk-to-Reward Visual Ratio Bar */}
            <div className="rounded-xl bg-slate-900/50 border border-white/10 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-3">
                  <span className="text-slate-400">Risk-Reward Ratio</span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      sizing.riskRewardRatio < 1.5 ? 'text-amber-400' : 'text-emerald-400'
                    }`}
                  >
                    1 : {sizing.riskRewardRatio}
                  </span>
                </div>
                <div className="flex items-center gap-4 text-[11px] font-mono tabular-nums text-slate-400">
                  <span>Break-even Win Rate: {sizing.breakEvenWinRatePct}%</span>
                  <span>Half-Kelly Risk: {sizing.kellyHalfPct}%</span>
                </div>
              </div>

              <div className="h-3 w-full rounded-full overflow-hidden flex bg-slate-800">
                <div
                  className="bg-rose-500/80 h-full transition-all"
                  style={{ width: `${riskBarPct}%` }}
                  title={`Risk ${sizing.slPips} pips`}
                />
                <div
                  className="bg-emerald-500/80 h-full transition-all"
                  style={{ width: `${rewardBarPct}%` }}
                  title={`Reward ${sizing.tpPips} pips`}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
                <span>SL {effectivePrices.sl.toFixed(spec.decimals)} (-{sizing.slPips}p)</span>
                <span>Entry {effectivePrices.entry.toFixed(spec.decimals)}</span>
                <span>TP {effectivePrices.tp.toFixed(spec.decimals)} (+{sizing.tpPips}p)</span>
              </div>
            </div>

            {/* Pip Value Breakdown Matrix */}
            <div className="rounded-xl bg-slate-900/50 border border-white/10 p-4">
              <div className="flex items-center justify-between mb-2.5">
                <h3 className="text-xs font-semibold text-slate-200">
                  Live Pip Value Calculations ({pair} in {accountCurrency})
                </h3>
                <span className="text-[11px] font-mono text-slate-400">
                  1 pip = {spec.pipSize}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
                <div>
                  <span className="text-[11px] font-sans text-slate-400 block">Standard (1.00)</span>
                  <span className="text-slate-100 font-semibold">
                    {sym}
                    {sizing.pipValueStandardLot.toFixed(2)} / pip
                  </span>
                </div>
                <div>
                  <span className="text-[11px] font-sans text-slate-400 block">Mini (0.10)</span>
                  <span className="text-slate-200">
                    {sym}
                    {sizing.pipValueMiniLot.toFixed(3)} / pip
                  </span>
                </div>
                <div>
                  <span className="text-[11px] font-sans text-slate-400 block">Micro (0.01)</span>
                  <span className="text-slate-300">
                    {sym}
                    {sizing.pipValueMicroLot.toFixed(4)} / pip
                  </span>
                </div>
                <div>
                  <span className="text-[11px] font-sans text-cyan-400 block">
                    Your {sizing.recommendedLots.toFixed(2)} Lots
                  </span>
                  <span className="text-cyan-300 font-semibold">
                    {sym}
                    {sizing.pipValueForPosition.toFixed(2)} / pip
                  </span>
                </div>
              </div>
            </div>

            {/* R-Multiple Scaling Ladder */}
            <div className="rounded-xl bg-slate-900/50 border border-white/10 overflow-hidden">
              <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-200">
                  R-Multiple Profit Scaling Ladder
                </h3>
                <span className="text-[11px] text-slate-400">
                  Based on {sizing.recommendedLots.toFixed(2)} lots
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono tabular-nums">
                  <thead className="text-[11px] font-sans text-slate-400 border-b border-white/10 bg-slate-950/50">
                    <tr>
                      <th className="px-3 py-2 font-medium">Multiple</th>
                      <th className="px-3 py-2 font-medium">Target Price</th>
                      <th className="px-3 py-2 font-medium text-right">Distance</th>
                      <th className="px-3 py-2 font-medium text-right">Projected Profit</th>
                      <th className="px-3 py-2 font-medium text-right">Return</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {sizing.rMultiples.map((row) => (
                      <tr key={row.multiple} className="hover:bg-white/[0.03]">
                        <td className="px-3 py-2 text-cyan-300 font-semibold">{row.multiple}R</td>
                        <td className="px-3 py-2 text-slate-200">
                          {row.price.toFixed(spec.decimals)}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-300">+{row.pips}p</td>
                        <td className="px-3 py-2 text-right text-emerald-400">
                          +{formatMoney(row.profit)}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-300">+{row.returnPct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-white/10 bg-[#0d1424]">
          <div className="text-xs text-slate-400 font-mono tabular-nums">
            Exact unrounded sizing: {sizing.exactLots} lots ({sizing.recommendedUnits.toLocaleString()} units)
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-white/15 text-xs font-medium text-slate-300 hover:bg-white/5 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onApplyToOrder({
                  pair,
                  direction,
                  lotSize: sizing.recommendedLots,
                  entry: roundPrice(effectivePrices.entry, pair),
                  sl: roundPrice(effectivePrices.sl, pair),
                  tp: roundPrice(effectivePrices.tp, pair),
                });
                onClose();
              }}
              className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Apply {sizing.recommendedLots.toFixed(2)} Lots to Order Ticket</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
