import React, { useEffect, useState } from 'react';
import { Bell, BellRing, Plus, Trash2, X } from 'lucide-react';
import { FOREX_PAIRS, PAIR_SPECS, roundPrice } from '../../engine/quantEngine.ts';
import type { ForexPair, PriceAlert, TickSnapshot } from '../../types/forex.ts';

interface PriceAlertsModalProps {
  open: boolean;
  onClose: () => void;
  pair: ForexPair;
  snapshots: Record<ForexPair, TickSnapshot>;
  alerts: PriceAlert[];
  onAddAlert: (alert: Omit<PriceAlert, 'id' | 'active' | 'createdAtMs'>) => void;
  onDeleteAlert: (id: string) => void;
  onReactivateAlert: (id: string) => void;
}

export function PriceAlertsModal({
  open,
  onClose,
  pair,
  snapshots,
  alerts,
  onAddAlert,
  onDeleteAlert,
  onReactivateAlert,
}: PriceAlertsModalProps) {
  const [alertPair, setAlertPair] = useState<ForexPair>(pair);
  const [condition, setCondition] = useState<'ABOVE' | 'BELOW'>('ABOVE');
  const [targetPrice, setTargetPrice] = useState<string>(() => {
    const snap = snapshots[pair];
    const p = snap?.mid ?? PAIR_SPECS[pair].initialPrice;
    const atr = snap?.atr ?? PAIR_SPECS[pair].volatility * 2;
    return String(roundPrice(p + atr, pair));
  });
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!open) return;
    setAlertPair(pair);
    const snap = snapshots[pair];
    const p = snap?.mid ?? PAIR_SPECS[pair].initialPrice;
    const atr = snap?.atr ?? PAIR_SPECS[pair].volatility * 2;
    setTargetPrice(String(roundPrice(condition === 'ABOVE' ? p + atr : p - atr, pair)));
  }, [open, pair]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const snap = snapshots[alertPair];
  const decimals = PAIR_SPECS[alertPair].decimals;
  const currentMid = snap?.mid ?? PAIR_SPECS[alertPair].initialPrice;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(targetPrice);
    if (!Number.isFinite(numeric) || numeric <= 0) return;
    onAddAlert({
      pair: alertPair,
      condition,
      targetPrice: roundPrice(numeric, alertPair),
      note: note.trim() || undefined,
    });
    setNote('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-[#0a0f1a] border border-white/15 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 bg-[#080c14]">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">Live Price Alerts</h2>
              <p className="text-[11px] text-slate-400">
                Triggered in real time on every WebSocket price tick
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Price Alerts"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          <form
            onSubmit={handleSubmit}
            className="rounded-xl bg-slate-900/70 border border-white/10 p-3.5 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Pair</label>
                <select
                  value={alertPair}
                  onChange={(e) => {
                    const nextP = e.target.value as ForexPair;
                    setAlertPair(nextP);
                    const s = snapshots[nextP];
                    const mid = s?.mid ?? PAIR_SPECS[nextP].initialPrice;
                    const atr = s?.atr ?? PAIR_SPECS[nextP].volatility * 2;
                    setTargetPrice(
                      String(roundPrice(condition === 'ABOVE' ? mid + atr : mid - atr, nextP)),
                    );
                  }}
                  className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white"
                >
                  {FOREX_PAIRS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Condition</label>
                <select
                  value={condition}
                  onChange={(e) => setCondition(e.target.value as 'ABOVE' | 'BELOW')}
                  className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="ABOVE">Crosses Above (&ge;)</option>
                  <option value="BELOW">Crosses Below (&le;)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Target (Now {currentMid.toFixed(decimals)})
                </label>
                <input
                  type="number"
                  step={PAIR_SPECS[alertPair].pipSize}
                  required
                  value={targetPrice}
                  onChange={(e) => setTargetPrice(e.target.value)}
                  className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-cyan-400"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional note (e.g. London liquidity sweep level)"
                className="flex-1 rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
              />
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Alert</span>
              </button>
            </div>
          </form>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-300">
              Configured Alerts ({alerts.length})
            </div>
            {alerts.length === 0 ? (
              <div className="rounded-xl bg-slate-900/40 border border-white/10 p-4 text-center text-xs text-slate-500">
                No price alerts configured yet.
              </div>
            ) : (
              alerts.map((al) => {
                const dec = PAIR_SPECS[al.pair].decimals;
                return (
                  <div
                    key={al.id}
                    className={`rounded-xl border p-3 flex items-center justify-between gap-3 ${
                      al.active
                        ? 'bg-slate-900/70 border-white/10'
                        : 'bg-emerald-500/10 border-emerald-500/30'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 text-xs">
                        {al.active ? (
                          <Bell className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        ) : (
                          <BellRing className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        )}
                        <span className="font-semibold text-white">{al.pair}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono tabular-nums text-cyan-300">
                          {al.condition === 'ABOVE' ? '≥' : '≤'} {al.targetPrice.toFixed(dec)}
                        </span>
                        <span
                          className={`text-[10px] font-medium ${
                            al.active ? 'text-amber-300' : 'text-emerald-300'
                          }`}
                        >
                          {al.active ? 'Watching' : 'Triggered'}
                        </span>
                      </div>
                      {al.note && (
                        <div className="text-[11px] text-slate-400 truncate pl-5">{al.note}</div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!al.active && (
                        <button
                          type="button"
                          onClick={() => onReactivateAlert(al.id)}
                          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 cursor-pointer"
                        >
                          Re-arm
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteAlert(al.id)}
                        title="Delete alert"
                        className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
