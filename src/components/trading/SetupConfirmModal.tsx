import React, { useMemo } from 'react';
import { CheckCircle2, ShieldAlert, X } from 'lucide-react';
import {
  PAIR_SPECS,
  calculateRequiredMargin,
  predictTradeProfitAndProbability,
} from '../../engine/quantEngine.ts';
import type { TradeSetup, TradingAccount } from '../../types/forex.ts';

interface SetupConfirmModalProps {
  setup: TradeSetup | null;
  account: TradingAccount;
  defaultRiskPct: number;
  onClose: () => void;
  onConfirmExecute: (finalSetup: TradeSetup) => Promise<void>;
}

export function SetupConfirmModal({
  setup,
  account,
  defaultRiskPct,
  onClose,
  onConfirmExecute,
}: SetupConfirmModalProps) {
  const [submitting, setSubmitting] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  const safeLotSize = useMemo(() => {
    if (!setup) return 0.1;
    const spec = PAIR_SPECS[setup.pair];
    const slDist = Math.max(spec.pipSize * 4, Math.abs(setup.entry - setup.sl));
    const slPips = slDist / spec.pipSize;
    const riskDollars = account.balance * (defaultRiskPct / 100);
    const computed = riskDollars / (slPips * spec.pipValuePerLot);
    return Number(Math.min(10, Math.max(0.01, computed || setup.lotSize)).toFixed(2));
  }, [setup, account.balance, defaultRiskPct]);

  const [lotSize, setLotSize] = React.useState(safeLotSize);

  React.useEffect(() => {
    setLotSize(safeLotSize);
    setErr(null);
  }, [safeLotSize, setup]);

  if (!setup) return null;

  const spec = PAIR_SPECS[setup.pair];
  const prediction = predictTradeProfitAndProbability({
    pair: setup.pair,
    direction: setup.direction,
    lotSize,
    entry: setup.entry,
    sl: setup.sl,
    tp: setup.tp,
    confluenceScore: setup.winProbability,
    accountBalance: account.balance,
  });

  const requiredMargin = calculateRequiredMargin(setup.pair, lotSize, setup.entry, account.leverage);

  const handleConfirm = async () => {
    setErr(null);
    setSubmitting(true);
    try {
      await onConfirmExecute({
        ...setup,
        lotSize,
        winProbability: prediction.winProbability,
        expectedValue: prediction.expectedValue,
        riskRewardRatio: prediction.riskRewardRatio,
      });
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Execution failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#0d1422] border border-white/15 p-6 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <div>
            <h3
              className="text-lg font-semibold text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Confirm Verified Order Setup
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {setup.strategyTag} · {setup.pair}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs font-mono tabular-nums">
          <div className="rounded-xl bg-slate-900/90 border border-white/10 p-3">
            <div className="font-sans text-[11px] text-slate-400">Direction</div>
            <div
              className={`text-sm font-semibold mt-0.5 ${
                setup.direction === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {setup.direction} ({setup.orderType})
            </div>
          </div>
          <div className="rounded-xl bg-slate-900/90 border border-white/10 p-3">
            <div className="font-sans text-[11px] text-slate-400">Win Probability</div>
            <div className="text-sm font-semibold text-cyan-400 mt-0.5">
              {prediction.winProbability}% (EV {prediction.expectedValue >= 0 ? '+' : ''}${prediction.expectedValue})
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
          <div className="rounded-lg bg-slate-900/80 border border-white/10 p-2.5">
            <span className="font-sans text-[11px] text-slate-400 block">Entry</span>
            <span className="text-white">{setup.entry.toFixed(spec.decimals)}</span>
          </div>
          <div className="rounded-lg bg-slate-900/80 border border-rose-500/30 p-2.5">
            <span className="font-sans text-[11px] text-rose-300 block">Stop Loss</span>
            <span className="text-rose-200">{setup.sl.toFixed(spec.decimals)}</span>
          </div>
          <div className="rounded-lg bg-slate-900/80 border border-emerald-500/30 p-2.5">
            <span className="font-sans text-[11px] text-emerald-300 block">Take Profit</span>
            <span className="text-emerald-200">{setup.tp.toFixed(spec.decimals)}</span>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="text-slate-300">Safe Lot Size ({defaultRiskPct}% risk model)</span>
            <span className="font-mono tabular-nums text-slate-400">Margin ${requiredMargin}</span>
          </div>
          <input
            type="number"
            min="0.01"
            max="10"
            step="0.01"
            value={lotSize}
            onChange={(e) => setLotSize(Math.min(10, Math.max(0.01, Number(e.target.value) || 0.01)))}
            className="w-full rounded-xl bg-slate-900 border border-white/10 px-3 py-2 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-cyan-400"
          />
        </div>

        <div className="flex items-center justify-between text-xs font-mono tabular-nums rounded-xl bg-slate-900/60 border border-white/10 px-3 py-2.5">
          <span className="text-rose-300">Risk -${prediction.slLossDollars}</span>
          <span className="text-slate-300">R:R 1:{prediction.riskRewardRatio}</span>
          <span className="text-emerald-300">Target +${prediction.tp2Dollars}</span>
        </div>

        {setup.rationale && (
          <p className="text-xs text-slate-300 leading-relaxed">{setup.rationale}</p>
        )}

        {err && (
          <div className="flex items-center gap-2 rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-200">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{err}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-white/15 text-xs font-medium text-slate-300 hover:bg-white/5 cursor-pointer whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={handleConfirm}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{submitting ? 'Executing...' : 'Confirm & Execute Order'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
