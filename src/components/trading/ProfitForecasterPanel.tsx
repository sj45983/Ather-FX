import React, { useMemo } from 'react';
import { AlertTriangle, TrendingUp } from 'lucide-react';
import { PAIR_SPECS } from '../../engine/quantEngine.ts';
import type { ProfitPrediction } from '../../types/forex.ts';

interface ProfitForecasterPanelProps {
  prediction: ProfitPrediction;
}

export function ProfitForecasterPanel({ prediction }: ProfitForecasterPanelProps) {
  const decimals = PAIR_SPECS[prediction.pair].decimals;

  const curveSvg = useMemo(() => {
    const pts = prediction.equityCurve20Trades;
    if (pts.length === 0) return { median: '', opt: '', cons: '', minVal: 0, maxVal: 0 };
    const w = 300;
    const h = 84;
    const pad = 6;
    const allVals = pts.flatMap((p) => [p.conservative, p.median, p.optimistic]);
    const minVal = Math.min(...allVals);
    const maxVal = Math.max(...allVals);
    const span = Math.max(100, maxVal - minVal);
    const toX = (i: number) => pad + (i / (pts.length - 1)) * (w - pad * 2);
    const toY = (v: number) => h - pad - ((v - minVal) / span) * (h - pad * 2);

    return {
      median: pts.map((p, i) => `${toX(i).toFixed(1)},${toY(p.median).toFixed(1)}`).join(' '),
      opt: pts.map((p, i) => `${toX(i).toFixed(1)},${toY(p.optimistic).toFixed(1)}`).join(' '),
      cons: pts.map((p, i) => `${toX(i).toFixed(1)},${toY(p.conservative).toFixed(1)}`).join(' '),
      minVal,
      maxVal,
    };
  }, [prediction.equityCurve20Trades]);

  const lastPoint = prediction.equityCurve20Trades[prediction.equityCurve20Trades.length - 1];

  return (
    <div className="border-t border-white/10 pt-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
          <TrendingUp className="w-3.5 h-3.5 text-cyan-400" />
          <span>AI Profit &amp; Probability Forecaster</span>
        </div>
        <span className="text-xs font-mono tabular-nums text-cyan-400">
          Win {prediction.winProbability}%
        </span>
      </div>

      {/* Win Probability Progress Bar */}
      <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
        <div
          className={`h-full transition-all duration-200 ${
            prediction.winProbability >= 60
              ? 'bg-emerald-500'
              : prediction.winProbability >= 48
                ? 'bg-cyan-500'
                : 'bg-amber-500'
          }`}
          style={{ width: `${Math.min(100, prediction.winProbability)}%` }}
        />
      </div>

      {/* Expected Value & R:R Row */}
      <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
        <div className="rounded-lg bg-slate-900/80 border border-white/10 px-2.5 py-2">
          <div className="text-[11px] font-sans text-slate-400">Risk : Reward</div>
          <div className={`font-semibold mt-0.5 ${prediction.rrWarning ? 'text-amber-400' : 'text-emerald-400'}`}>
            1 : {prediction.riskRewardRatio.toFixed(2)}
          </div>
        </div>
        <div className="rounded-lg bg-slate-900/80 border border-white/10 px-2.5 py-2">
          <div className="text-[11px] font-sans text-slate-400">Expected Value (EV)</div>
          <div className={`font-semibold mt-0.5 ${prediction.expectedValue >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {prediction.expectedValue >= 0 ? '+' : ''}${prediction.expectedValue.toFixed(2)}
          </div>
        </div>
      </div>

      {prediction.rrWarning && (
        <div className="flex items-center gap-2 rounded-lg bg-amber-500/10 border border-amber-500/30 px-2.5 py-1.5 text-[11px] text-amber-200">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>R:R is below 1:1.5 minimum institutional threshold.</span>
        </div>
      )}

      {/* TP1 / TP2 / TP3 / SL Scenario Matrix */}
      <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono tabular-nums">
        <div className="flex items-center justify-between px-2 py-1.5 rounded bg-emerald-500/10 text-emerald-300">
          <span>TP1 ({prediction.tp1Price.toFixed(decimals)})</span>
          <span>+${prediction.tp1Dollars.toFixed(0)}</span>
        </div>
        <div className="flex items-center justify-between px-2 py-1.5 rounded bg-emerald-500/15 text-emerald-200">
          <span>TP2 ({prediction.tp2Price.toFixed(decimals)})</span>
          <span>+${prediction.tp2Dollars.toFixed(0)}</span>
        </div>
        <div className="flex items-center justify-between px-2 py-1.5 rounded bg-cyan-500/10 text-cyan-200">
          <span>TP3 ({prediction.tp3Price.toFixed(decimals)})</span>
          <span>+${prediction.tp3Dollars.toFixed(0)}</span>
        </div>
        <div className="flex items-center justify-between px-2 py-1.5 rounded bg-rose-500/10 text-rose-300">
          <span>SL ({prediction.sl.toFixed(decimals)})</span>
          <span>-${prediction.slLossDollars.toFixed(0)}</span>
        </div>
      </div>

      {/* 20-Trade Monte Carlo Equity Projection */}
      <div className="rounded-lg bg-slate-900/70 border border-white/10 p-2.5">
        <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
          <span>20-Trade Equity Projection</span>
          {lastPoint && (
            <span className="font-mono tabular-nums text-slate-200">
              Median ${lastPoint.median.toLocaleString()}
            </span>
          )}
        </div>
        <svg viewBox="0 0 300 84" className="w-full h-16 overflow-visible">
          <polyline
            fill="none"
            stroke="rgba(16, 185, 129, 0.45)"
            strokeWidth="1.2"
            strokeDasharray="3 3"
            points={curveSvg.opt}
          />
          <polyline fill="none" stroke="#22d3ee" strokeWidth="2" points={curveSvg.median} />
          <polyline
            fill="none"
            stroke="rgba(244, 63, 94, 0.45)"
            strokeWidth="1.2"
            strokeDasharray="3 3"
            points={curveSvg.cons}
          />
        </svg>
        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500 mt-1">
          <span>25th: ${lastPoint?.conservative.toLocaleString()}</span>
          <span>75th: ${lastPoint?.optimistic.toLocaleString()}</span>
        </div>
      </div>
    </div>
  );
}
