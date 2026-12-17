import React, { useState } from 'react';
import { BookOpen, Layers3 } from 'lucide-react';
import { PAIR_SPECS, calculatePositionPnl, summarizeJournalStats } from '../../engine/quantEngine.ts';
import type { ForexPair, OpenPosition, TickSnapshot, TradeHistoryItem } from '../../types/forex.ts';

interface PositionsAndJournalPanelProps {
  positions: OpenPosition[];
  tradeHistory: TradeHistoryItem[];
  snapshots: Record<ForexPair, TickSnapshot>;
  onClosePosition: (pos: OpenPosition, exitPrice: number, pnl: number, pips: number) => Promise<void>;
}

export function PositionsAndJournalPanel({
  positions,
  tradeHistory,
  snapshots,
  onClosePosition,
}: PositionsAndJournalPanelProps) {
  const [tab, setTab] = useState<'positions' | 'journal'>('positions');
  const [closingId, setClosingId] = useState<string | null>(null);

  const journalStats = summarizeJournalStats(tradeHistory);

  const handleClose = async (pos: OpenPosition) => {
    const snap = snapshots[pos.pair];
    const exitPrice = pos.direction === 'BUY' ? (snap?.bid ?? pos.entryPrice) : (snap?.ask ?? pos.entryPrice);
    const { pnlDollars, pips } = calculatePositionPnl(
      pos.pair,
      pos.direction,
      pos.lotSize,
      pos.entryPrice,
      exitPrice,
    );
    setClosingId(pos.id);
    try {
      await onClosePosition(pos, exitPrice, pnlDollars, pips);
    } finally {
      setClosingId(null);
    }
  };

  return (
    <div className="bg-[#0a0f1a] border-t border-white/10">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-white/10">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-900 border border-white/10">
          <button
            type="button"
            onClick={() => setTab('positions')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              tab === 'positions' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Layers3 className="w-3.5 h-3.5" />
            <span>Open Positions ({positions.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('journal')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              tab === 'journal' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Trade Journal ({tradeHistory.length})</span>
          </button>
        </div>

        <div className="flex items-center gap-4 text-xs font-mono tabular-nums text-slate-400">
          <span>Closed: {journalStats.totalTrades}</span>
          <span>·</span>
          <span>Win Rate: {journalStats.winRate}%</span>
          <span>·</span>
          <span className={journalStats.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
            Realized: {journalStats.netPnl >= 0 ? '+' : ''}${journalStats.netPnl.toFixed(2)}
          </span>
        </div>
      </div>

      {tab === 'positions' ? (
        positions.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-slate-400">
            Zero active positions. Place an order from the Execution Deck or run AI Trade Buddy to execute a verified setup.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="text-[11px] text-slate-400 border-b border-white/10">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Pair</th>
                  <th className="py-2.5 px-3 font-medium">Side</th>
                  <th className="py-2.5 px-3 font-medium text-right">Lots</th>
                  <th className="py-2.5 px-3 font-medium text-right">Entry</th>
                  <th className="py-2.5 px-3 font-medium text-right">Mark</th>
                  <th className="py-2.5 px-3 font-medium text-right">SL / TP</th>
                  <th className="py-2.5 px-3 font-medium text-right">Floating P&amp;L</th>
                  <th className="py-2.5 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                {positions.map((pos) => {
                  const snap = snapshots[pos.pair];
                  const mark =
                    pos.direction === 'BUY'
                      ? (snap?.bid ?? pos.entryPrice)
                      : (snap?.ask ?? pos.entryPrice);
                  const { pnlDollars, pips } = calculatePositionPnl(
                    pos.pair,
                    pos.direction,
                    pos.lotSize,
                    pos.entryPrice,
                    mark,
                  );
                  const dec = PAIR_SPECS[pos.pair].decimals;
                  return (
                    <tr key={pos.id} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 px-4 font-sans font-semibold text-white">{pos.pair}</td>
                      <td
                        className={`py-2.5 px-3 font-semibold ${
                          pos.direction === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {pos.direction}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-200">{pos.lotSize.toFixed(2)}</td>
                      <td className="py-2.5 px-3 text-right text-slate-300">{pos.entryPrice.toFixed(dec)}</td>
                      <td className="py-2.5 px-3 text-right text-slate-200">{mark.toFixed(dec)}</td>
                      <td className="py-2.5 px-3 text-right text-slate-400">
                        {pos.stopLoss.toFixed(dec)} / {pos.takeProfit.toFixed(dec)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-semibold ${
                          pnlDollars >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {pnlDollars >= 0 ? '+' : ''}${pnlDollars.toFixed(2)} ({pips >= 0 ? '+' : ''}
                        {pips}p)
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          disabled={closingId === pos.id}
                          onClick={() => void handleClose(pos)}
                          className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-rose-500/20 border border-white/10 hover:border-rose-500/40 text-slate-200 text-[11px] font-sans cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          {closingId === pos.id ? 'Closing...' : 'Close'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : tradeHistory.length === 0 ? (
        <div className="px-6 py-8 text-center text-xs text-slate-400">
          Clean journal state (0 closed trades). Closed positions are recorded automatically with exact realized P&amp;L and pips.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-[11px] text-slate-400 border-b border-white/10">
              <tr>
                <th className="py-2.5 px-4 font-medium">Pair</th>
                <th className="py-2.5 px-3 font-medium">Side</th>
                <th className="py-2.5 px-3 font-medium text-right">Lots</th>
                <th className="py-2.5 px-3 font-medium text-right">Entry → Exit</th>
                <th className="py-2.5 px-3 font-medium">Strategy</th>
                <th className="py-2.5 px-4 font-medium text-right">Realized P&amp;L</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 font-mono tabular-nums">
              {tradeHistory.map((tr) => {
                const dec = PAIR_SPECS[tr.pair].decimals;
                return (
                  <tr key={tr.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 px-4 font-sans font-semibold text-white">{tr.pair}</td>
                    <td
                      className={`py-2.5 px-3 font-semibold ${
                        tr.direction === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {tr.direction}
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-200">{tr.lotSize.toFixed(2)}</td>
                    <td className="py-2.5 px-3 text-right text-slate-300">
                      {tr.entryPrice.toFixed(dec)} → {tr.exitPrice.toFixed(dec)}
                    </td>
                    <td className="py-2.5 px-3 font-sans text-slate-400">{tr.strategyTag || 'Manual'}</td>
                    <td
                      className={`py-2.5 px-4 text-right font-semibold ${
                        tr.realizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {tr.realizedPnl >= 0 ? '+' : ''}${tr.realizedPnl.toFixed(2)} ({tr.pips >= 0 ? '+' : ''}
                      {tr.pips}p)
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
