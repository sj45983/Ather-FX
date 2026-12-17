import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Bot, Box, Calculator, CandlestickChart, LogOut, Server, SlidersHorizontal, X } from 'lucide-react';
import {
  FOREX_PAIRS,
  PAIR_SPECS,
  calculatePositionPnl,
  calculateRequiredMargin,
  computeMultiIndicatorConfluence,
  computeTradingViewTechnicals,
  roundPrice,
  scanFamousStrategies,
} from '../engine/quantEngine.ts';
import { authFetch, logOut } from '../lib/firebase.ts';
import {
  closePositionTransaction,
  placeOrderTransaction,
  updateAccountLeverage,
  updateStrategyConfig,
} from '../lib/firestoreService.ts';
import type {
  AiChatSession,
  Candle,
  ForexPair,
  ForexSessionStatus,
  IndicatorId,
  OpenPosition,
  OrderType,
  PriceAlert,
  StrategyConfig,
  StrategyName,
  TickSnapshot,
  Timeframe,
  TradeDirection,
  TradeHistoryItem,
  TradeSetup,
  TradingAccount,
  TradingViewScreenerRow,
  UserProfile,
} from '../types/forex.ts';
import { TradingViewChart } from './charts/TradingViewChart.tsx';
import { AiCommandCenter } from './chat/AiCommandCenter.tsx';
import { McpHubModal } from './mcp/McpHubModal.tsx';
import { ForexVolumetric3D } from './three/ForexVolumetric3D.tsx';
import { IndicatorsStrategiesPanel } from './trading/IndicatorsStrategiesPanel.tsx';
import { OrderExecutionDeck } from './trading/OrderExecutionDeck.tsx';
import { PositionSizingCalculatorModal } from './trading/PositionSizingCalculatorModal.tsx';
import { PositionsAndJournalPanel } from './trading/PositionsAndJournalPanel.tsx';
import { PriceAlertsModal } from './trading/PriceAlertsModal.tsx';
import { SetupConfirmModal } from './trading/SetupConfirmModal.tsx';

interface TradingTerminalProps {
  profile: UserProfile;
  initialAccount: TradingAccount;
  initialStrategyConfig: StrategyConfig;
  initialPositions: OpenPosition[];
  initialTradeHistory: TradeHistoryItem[];
  initialChatSessions: AiChatSession[];
  initialSnapshots: Record<ForexPair, TickSnapshot>;
  initialSessions: ForexSessionStatus[];
}

const TIMEFRAMES: Timeframe[] = ['M5', 'M15', 'H1', 'H4', 'D1'];

export function TradingTerminal({
  profile,
  initialAccount,
  initialStrategyConfig,
  initialPositions,
  initialTradeHistory,
  initialChatSessions,
  initialSnapshots,
  initialSessions,
}: TradingTerminalProps) {
  const [account, setAccount] = useState<TradingAccount>(initialAccount);
  const [positions, setPositions] = useState<OpenPosition[]>(initialPositions);
  const [tradeHistory, setTradeHistory] = useState<TradeHistoryItem[]>(initialTradeHistory);
  const [chatSessions, setChatSessions] = useState<AiChatSession[]>(initialChatSessions);

  const [pair, setPair] = useState<ForexPair>(initialStrategyConfig.preferredPair || 'EUR/USD');
  const [timeframe, setTimeframe] = useState<Timeframe>(initialStrategyConfig.preferredTimeframe || 'M15');
  const [chartMode, setChartMode] = useState<'2D' | '3D'>('2D');
  const [rightTab, setRightTab] = useState<'execution' | 'ai'>('execution');

  const [enabledIndicators, setEnabledIndicators] = useState<IndicatorId[]>(
    initialStrategyConfig.enabledIndicators.length
      ? initialStrategyConfig.enabledIndicators
      : ['adaptive_trend', 'smc_order_blocks', 'momentum_divergence', 'volatility_heatmap'],
  );
  const [activeStrategy, setActiveStrategy] = useState<StrategyName>(
    initialStrategyConfig.activeStrategy || 'SMC / ICT Institutional',
  );

  const [snapshots, setSnapshots] = useState<Record<ForexPair, TickSnapshot>>(initialSnapshots);
  const [sessions, setSessions] = useState<ForexSessionStatus[]>(initialSessions);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [screenerRows, setScreenerRows] = useState<TradingViewScreenerRow[]>([]);
  const [confirmSetup, setConfirmSetup] = useState<TradeSetup | null>(null);
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [mcpHubOpen, setMcpHubOpen] = useState(false);
  const [alertsModalOpen, setAlertsModalOpen] = useState(false);
  const [priceAlerts, setPriceAlerts] = useState<PriceAlert[]>(() => {
    try {
      const raw = localStorage.getItem('aetherfx_price_alerts');
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as PriceAlert[]) : [];
    } catch {
      return [];
    }
  });
  const [alertToasts, setAlertToasts] = useState<Array<{ id: string; text: string }>>([]);

  const [orderState, setOrderState] = useState<{
    direction: TradeDirection;
    orderType: OrderType;
    lotSize: number;
    entry: number;
    sl: number;
    tp: number;
  }>(() => {
    const snap = initialSnapshots[initialStrategyConfig.preferredPair || 'EUR/USD'];
    const p = initialStrategyConfig.preferredPair || 'EUR/USD';
    const spec = PAIR_SPECS[p];
    const entry = snap?.ask ?? spec.initialPrice;
    const atr = snap?.atr ?? spec.volatility * 2;
    return {
      direction: 'BUY',
      orderType: 'MARKET',
      lotSize: 0.1,
      entry: roundPrice(entry, p),
      sl: roundPrice(entry - atr * 1.4, p),
      tp: roundPrice(entry + atr * 2.8, p),
    };
  });

  const pairRef = useRef(pair);
  pairRef.current = pair;
  const skipNextOrderResetRef = useRef(false);

  // Fetch OHLCV candles when pair or timeframe changes
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/market/analysis?pair=${encodeURIComponent(pair)}&timeframe=${timeframe}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (Array.isArray(data.candles)) {
          setCandles(data.candles);
        }
        if (data.snapshot) {
          setSnapshots((prev) => ({ ...prev, [pair]: data.snapshot }));
          if (skipNextOrderResetRef.current) {
            skipNextOrderResetRef.current = false;
          } else {
            const atr = data.snapshot.atr || PAIR_SPECS[pair].volatility * 2;
            const entry = data.snapshot.ask;
            setOrderState((prev) => ({
              ...prev,
              entry: roundPrice(entry, pair),
              sl: roundPrice(
                prev.direction === 'BUY' ? entry - atr * 1.4 : entry + atr * 1.4,
                pair,
              ),
              tp: roundPrice(
                prev.direction === 'BUY' ? entry + atr * 2.8 : entry - atr * 2.8,
                pair,
              ),
            }));
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [pair, timeframe]);

  const fetchScreener = useCallback(() => {
    fetch(`/api/market/screener?timeframe=${timeframe}`)
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data.rows)) {
          setScreenerRows(data.rows as TradingViewScreenerRow[]);
        }
      })
      .catch(() => {});
  }, [timeframe]);

  useEffect(() => {
    fetchScreener();
    const timer = setInterval(fetchScreener, 10000);
    return () => clearInterval(timer);
  }, [fetchScreener]);

  useEffect(() => {
    try {
      localStorage.setItem('aetherfx_price_alerts', JSON.stringify(priceAlerts));
    } catch {
      // Ignore storage quota errors
    }
  }, [priceAlerts]);

  // Evaluate active price alerts whenever live snapshots update
  useEffect(() => {
    const active = priceAlerts.filter((a) => a.active);
    if (active.length === 0) return;

    const triggeredIds = new Set<string>();
    const newlyTriggeredToasts: Array<{ id: string; text: string }> = [];

    for (const al of active) {
      const snap = snapshots[al.pair];
      if (!snap) continue;
      const crossed =
        (al.condition === 'ABOVE' && snap.mid >= al.targetPrice) ||
        (al.condition === 'BELOW' && snap.mid <= al.targetPrice);
      if (crossed) {
        triggeredIds.add(al.id);
        const dec = PAIR_SPECS[al.pair].decimals;
        newlyTriggeredToasts.push({
          id: `${al.id}-${Date.now()}`,
          text: `${al.pair} crossed ${al.condition === 'ABOVE' ? 'above' : 'below'} ${al.targetPrice.toFixed(dec)}${al.note ? ` · ${al.note}` : ''}`,
        });
      }
    }

    if (triggeredIds.size > 0) {
      const now = Date.now();
      setPriceAlerts((prev) =>
        prev.map((a) => (triggeredIds.has(a.id) ? { ...a, active: false, triggeredAtMs: now } : a)),
      );
      setAlertToasts((prev) => [...newlyTriggeredToasts, ...prev].slice(0, 3));
    }
  }, [snapshots, priceAlerts]);

  // Sub-second WebSocket stream with automatic reconnect
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let unmounted = false;

    const connect = () => {
      if (unmounted) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws/forex`);

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as {
            type?: string;
            snapshots?: Record<ForexPair, TickSnapshot>;
            sessions?: ForexSessionStatus[];
          };
          if (msg.snapshots) {
            setSnapshots(msg.snapshots);
            const activeSnap = msg.snapshots[pairRef.current];
            if (activeSnap) {
              setCandles((prev) => {
                if (prev.length === 0) return prev;
                const copy = [...prev];
                const last = { ...copy[copy.length - 1] };
                last.close = activeSnap.mid;
                last.high = Math.max(last.high, activeSnap.mid);
                last.low = Math.min(last.low, activeSnap.mid);
                copy[copy.length - 1] = last;
                return copy;
              });
            }
          }
          if (msg.sessions) {
            setSessions(msg.sessions);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (!unmounted) {
          reconnectTimer = setTimeout(connect, 2000);
        }
      };
    };

    connect();
    return () => {
      unmounted = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  const currentSnap = snapshots[pair];

  const confluence = useMemo(() => {
    if (candles.length < 15) return null;
    return computeMultiIndicatorConfluence(candles, pair, timeframe);
  }, [candles, pair, timeframe]);

  const strategies = useMemo(() => {
    if (candles.length < 15) return [];
    return scanFamousStrategies(candles, pair, timeframe);
  }, [candles, pair, timeframe]);

  const tvSummary = useMemo(() => {
    if (candles.length < 15) return null;
    return computeTradingViewTechnicals(candles, pair, timeframe);
  }, [candles, pair, timeframe]);

  const { floatingPnl, usedMargin } = useMemo(() => {
    let pnl = 0;
    let margin = 0;
    for (const pos of positions) {
      if (pos.status === 'CLOSED') continue;
      const snap = snapshots[pos.pair];
      const mark =
        pos.direction === 'BUY'
          ? (snap?.bid ?? pos.entryPrice)
          : (snap?.ask ?? pos.entryPrice);
      pnl += calculatePositionPnl(pos.pair, pos.direction, pos.lotSize, pos.entryPrice, mark)
        .pnlDollars;
      margin += calculateRequiredMargin(pos.pair, pos.lotSize, pos.entryPrice, account.leverage);
    }
    return {
      floatingPnl: Number(pnl.toFixed(2)),
      usedMargin: Number(margin.toFixed(2)),
    };
  }, [positions, snapshots, account.leverage]);

  const persistStrategyPrefs = useCallback(
    (nextInds: IndicatorId[], nextStrat: StrategyName, nextPair: ForexPair, nextTf: Timeframe) => {
      void updateStrategyConfig(profile.uid, {
        enabledIndicators: nextInds,
        activeStrategy: nextStrat,
        preferredPair: nextPair,
        preferredTimeframe: nextTf,
      });
    },
    [profile.uid],
  );

  const handleToggleIndicator = (id: IndicatorId) => {
    const next = enabledIndicators.includes(id)
      ? enabledIndicators.filter((i) => i !== id)
      : [...enabledIndicators, id];
    setEnabledIndicators(next);
    persistStrategyPrefs(next, activeStrategy, pair, timeframe);
  };

  const handleSetIndicators = (next: IndicatorId[]) => {
    setEnabledIndicators(next);
    persistStrategyPrefs(next, activeStrategy, pair, timeframe);
  };

  const handleSelectStrategy = (name: StrategyName) => {
    setActiveStrategy(name);
    persistStrategyPrefs(enabledIndicators, name, pair, timeframe);
  };

  const handleSelectPair = (p: ForexPair) => {
    setPair(p);
    persistStrategyPrefs(enabledIndicators, activeStrategy, p, timeframe);
  };

  const handleSelectTimeframe = (tf: Timeframe) => {
    setTimeframe(tf);
    persistStrategyPrefs(enabledIndicators, activeStrategy, pair, tf);
  };

  const handleExecuteOrder = async (payload: {
    pair: ForexPair;
    direction: TradeDirection;
    orderType: OrderType;
    lotSize: number;
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    strategyTag: string;
    winProbability: number;
  }) => {
    // Validate with backend server first
    const valRes = await authFetch('/api/orders/validate', {
      method: 'POST',
      body: JSON.stringify({
        pair: payload.pair,
        direction: payload.direction,
        lotSize: payload.lotSize,
        entry: payload.entryPrice,
        sl: payload.stopLoss,
        tp: payload.takeProfit,
        accountBalance: account.balance,
      }),
    });
    if (!valRes.ok) {
      const errData = await valRes.json().catch(() => ({}));
      throw new Error(errData.error || 'Server order validation rejected.');
    }

    const created = await placeOrderTransaction(profile.uid, payload);
    setPositions((prev) => [created, ...prev]);
    setAccount((prev) => ({
      ...prev,
      activePositionsCount: prev.activePositionsCount + 1,
    }));
  };

  const handleClosePosition = async (
    pos: OpenPosition,
    exitPrice: number,
    realizedPnl: number,
    pips: number,
  ) => {
    const histItem = await closePositionTransaction(
      profile.uid,
      pos,
      exitPrice,
      realizedPnl,
      pips,
    );
    setPositions((prev) => prev.filter((p) => p.id !== pos.id));
    setTradeHistory((prev) => [histItem, ...prev]);
    setAccount((prev) => ({
      ...prev,
      balance: Number(Math.max(0, prev.balance + realizedPnl).toFixed(2)),
      activePositionsCount: Math.max(0, prev.activePositionsCount - 1),
      closedTradesCount: prev.closedTradesCount + 1,
    }));
  };

  const handleChangeLeverage = async (lev: number) => {
    await updateAccountLeverage(profile.uid, lev);
    setAccount((prev) => ({ ...prev, leverage: lev }));
  };

  const activeAlertsCount = priceAlerts.filter((a) => a.active).length;

  const openSessionNames = sessions
    .filter((s) => s.isOpen)
    .map((s) => (s.isKillzone ? `${s.name} Killzone` : s.name))
    .join(' · ');

  return (
    <div className="min-h-screen flex flex-col bg-[#080c14] text-slate-100">
      {/* Clean Three-Zone Top Bar */}
      <header className="flex items-center justify-between gap-6 px-5 py-3 border-b border-white/10 bg-[#090e18]">
        <div
          className="text-lg font-semibold tracking-tight text-white whitespace-nowrap shrink-0"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          AetherFX
        </div>

        {/* Live Pair Ticker Strip */}
        <nav className="flex items-center gap-2 overflow-x-auto">
          {FOREX_PAIRS.map((p) => {
            const snap = snapshots[p];
            const dec = PAIR_SPECS[p].decimals;
            const active = p === pair;
            return (
              <button
                key={p}
                type="button"
                onClick={() => handleSelectPair(p)}
                className={`px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-2 ${
                  active
                    ? 'bg-cyan-500/15 text-white border border-cyan-400/50'
                    : 'text-slate-400 hover:text-slate-100 border border-transparent hover:bg-white/5'
                }`}
              >
                <span className="font-semibold">{p}</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {snap ? snap.bid.toFixed(dec) : '--'}
                </span>
                <span
                  className={`font-mono tabular-nums text-[11px] ${
                    (snap?.changePct24h ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {(snap?.changePct24h ?? 0) >= 0 ? '+' : ''}
                  {snap?.changePct24h ?? 0}%
                </span>
              </button>
            );
          })}
        </nav>

        {/* User Profile & Sign Out */}
        <div className="flex items-center gap-4 shrink-0">
          <div className="hidden md:flex items-center gap-2 text-xs text-slate-300 whitespace-nowrap">
            <span>{profile.fullName}</span>
            <span className="text-slate-600">·</span>
            <span className="text-cyan-400">
              {account.accountMode === 'Demo Paper Account' ? 'Paper' : 'Live API'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void logOut()}
            className="px-3 py-1.5 rounded-lg border border-white/15 text-xs font-medium text-slate-200 hover:bg-white/5 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      {/* Main Terminal Workspace */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0">
        {/* Left/Center Charting, Indicators, Strategies, and Positions */}
        <div className="lg:col-span-8 xl:col-span-7 flex flex-col min-w-0">
          {/* Chart Workspace Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-white/10 bg-[#0a0f1a]">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-900 border border-white/10">
                <button
                  type="button"
                  onClick={() => setChartMode('2D')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    chartMode === '2D'
                      ? 'bg-cyan-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <CandlestickChart className="w-3.5 h-3.5" />
                  <span>TradingView</span>
                </button>
                <button
                  type="button"
                  onClick={() => setChartMode('3D')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    chartMode === '3D'
                      ? 'bg-cyan-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Box className="w-3.5 h-3.5" />
                  <span>3D Volumetric</span>
                </button>
              </div>

              <div className="flex items-center gap-1">
                {TIMEFRAMES.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => handleSelectTimeframe(tf)}
                    className={`px-2 py-1 rounded text-xs font-mono cursor-pointer whitespace-nowrap ${
                      timeframe === tf
                        ? 'bg-slate-800 text-white font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-400">
              {currentSnap?.source === 'external' && (
                <>
                  <span className="font-sans font-medium text-emerald-400 whitespace-nowrap">
                    FastForex Live
                  </span>
                  <span>·</span>
                </>
              )}
              <span>Spread {currentSnap?.spreadPips ?? '--'}p</span>
              <span>·</span>
              <span>ATR {currentSnap?.atr ?? '--'}</span>
              <span className="hidden sm:inline">·</span>
              <span className="hidden sm:inline font-sans text-slate-300">
                {openSessionNames || 'Asian Session'}
              </span>
              <button
                type="button"
                onClick={() => setAlertsModalOpen(true)}
                className="font-sans px-2.5 py-1 rounded-lg border border-amber-400/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>Alerts{activeAlertsCount > 0 ? ` (${activeAlertsCount})` : ''}</span>
              </button>
              <button
                type="button"
                onClick={() => setMcpHubOpen(true)}
                className="font-sans px-2.5 py-1 rounded-lg border border-emerald-400/35 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Server className="w-3.5 h-3.5" />
                <span>TV MCP</span>
              </button>
              <button
                type="button"
                onClick={() => setCalculatorOpen(true)}
                className="font-sans px-2.5 py-1 rounded-lg border border-cyan-400/40 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Calculator className="w-3.5 h-3.5" />
                <span>Position &amp; Pip Calc</span>
              </button>
            </div>
          </div>

          {alertToasts.length > 0 && (
            <div className="px-4 py-2 bg-amber-500/10 border-b border-amber-400/30 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-amber-100">
                <Bell className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>{alertToasts[0].text}</span>
              </div>
              <button
                type="button"
                onClick={() => setAlertToasts((prev) => prev.slice(1))}
                className="p-0.5 text-amber-200 hover:text-white cursor-pointer"
                aria-label="Dismiss alert notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* 2D TradingView / 3D Volumetric Viewport */}
          <div
            className={`w-full relative ${
              chartMode === '2D' ? 'h-[500px] xl:h-[540px]' : 'h-[420px] xl:h-[460px]'
            }`}
          >
            {chartMode === '2D' ? (
              <TradingViewChart
                pair={pair}
                timeframe={timeframe}
                candles={candles}
                confluence={confluence}
                enabledIndicators={enabledIndicators}
                orderPreview={{
                  direction: orderState.direction,
                  entry: orderState.entry,
                  sl: orderState.sl,
                  tp: orderState.tp,
                }}
                openPositions={positions}
              />
            ) : (
              <ForexVolumetric3D
                pair={pair}
                candles={candles}
                orderBook={currentSnap?.orderBook ?? []}
                confluence={confluence}
                enabledIndicators={enabledIndicators}
                orderPreview={{
                  direction: orderState.direction,
                  entry: orderState.entry,
                  sl: orderState.sl,
                  tp: orderState.tp,
                }}
              />
            )}
          </div>

          {/* Multi-AI Indicators, Institutional Strategies, AI Decision Analyst, TV Ratings & Screener */}
          <IndicatorsStrategiesPanel
            uid={profile.uid}
            timeframe={timeframe}
            accountBalance={account.balance}
            defaultRiskPct={profile.defaultRiskPct}
            experienceLevel={profile.experienceLevel}
            snapshot={currentSnap}
            tradeHistory={tradeHistory}
            confluence={confluence}
            strategies={strategies}
            tvSummary={tvSummary}
            screenerRows={screenerRows}
            enabledIndicators={enabledIndicators}
            activeStrategy={activeStrategy}
            onToggleIndicator={handleToggleIndicator}
            onSetIndicators={handleSetIndicators}
            onSelectStrategy={handleSelectStrategy}
            onSelectPair={handleSelectPair}
            onRefreshScreener={fetchScreener}
            onApplySetup={(s) => {
              setOrderState((prev) => ({
                ...prev,
                direction: s.direction,
                entry: s.entry,
                sl: s.sl,
                tp: s.tp,
                lotSize: s.lotSize ?? prev.lotSize,
              }));
              setRightTab('execution');
            }}
          />

          {/* Open Positions & Trade History Journal */}
          <PositionsAndJournalPanel
            positions={positions}
            tradeHistory={tradeHistory}
            snapshots={snapshots}
            onClosePosition={handleClosePosition}
          />
        </div>

        {/* Right Workspace: Order Execution Deck + MCP AI Command Center */}
        <div className="lg:col-span-4 xl:col-span-5 flex flex-col min-h-[600px]">
          {/* On xl+ show both side-by-side; on lg show tabbed switcher */}
          <div className="flex xl:hidden items-center gap-1 p-1.5 bg-[#0a0f1a] border-b border-l border-white/10">
            <button
              type="button"
              onClick={() => setRightTab('execution')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                rightTab === 'execution'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Execution &amp; Profit AI</span>
            </button>
            <button
              type="button"
              onClick={() => setRightTab('ai')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                rightTab === 'ai'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Bot className="w-3.5 h-3.5" />
              <span>MCP AI Agents</span>
            </button>
          </div>

          <div className="flex-1 grid grid-cols-1 xl:grid-cols-12 min-h-0">
            <div
              className={`xl:col-span-6 min-h-0 ${
                rightTab === 'execution' ? 'block' : 'hidden xl:block'
              }`}
            >
              <OrderExecutionDeck
                pair={pair}
                snapshot={currentSnap}
                confluence={confluence}
                account={account}
                defaultRiskPct={profile.defaultRiskPct}
                experienceLevel={profile.experienceLevel}
                tradeHistory={tradeHistory}
                floatingPnl={floatingPnl}
                usedMargin={usedMargin}
                orderState={orderState}
                onChangeOrderState={setOrderState}
                onChangeLeverage={handleChangeLeverage}
                onOpenCalculator={() => setCalculatorOpen(true)}
                onExecuteOrder={handleExecuteOrder}
              />
            </div>
            <div
              className={`xl:col-span-6 min-h-0 ${
                rightTab === 'ai' ? 'block' : 'hidden xl:block'
              }`}
            >
              <AiCommandCenter
                uid={profile.uid}
                pair={pair}
                timeframe={timeframe}
                confluence={confluence}
                accountBalance={account.balance}
                tradeHistory={tradeHistory}
                sessions={chatSessions}
                onSessionsChange={setChatSessions}
                onExecuteSetupRequest={(setup) => setConfirmSetup(setup)}
                onOpenMcpHub={() => setMcpHubOpen(true)}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Advanced Position Sizing & Risk-Reward Calculator Modal */}
      <PositionSizingCalculatorModal
        open={calculatorOpen}
        onClose={() => setCalculatorOpen(false)}
        pair={pair}
        snapshots={snapshots}
        confluence={confluence}
        account={account}
        defaultRiskPct={profile.defaultRiskPct}
        orderState={orderState}
        onApplyToOrder={(next) => {
          if (next.pair !== pair) {
            skipNextOrderResetRef.current = true;
            handleSelectPair(next.pair);
          }
          setOrderState((prev) => ({
            ...prev,
            direction: next.direction,
            lotSize: next.lotSize,
            entry: next.entry,
            sl: next.sl,
            tp: next.tp,
          }));
          setRightTab('execution');
        }}
      />

      {/* Verified AI Setup Execution Confirmation Modal */}
      <SetupConfirmModal
        setup={confirmSetup}
        account={account}
        defaultRiskPct={profile.defaultRiskPct}
        onClose={() => setConfirmSetup(null)}
        onConfirmExecute={async (finalSetup) => {
          setPair(finalSetup.pair);
          await handleExecuteOrder({
            pair: finalSetup.pair,
            direction: finalSetup.direction,
            orderType: finalSetup.orderType,
            lotSize: finalSetup.lotSize,
            entryPrice: finalSetup.entry,
            stopLoss: finalSetup.sl,
            takeProfit: finalSetup.tp,
            strategyTag: finalSetup.strategyTag,
            winProbability: finalSetup.winProbability,
          });
        }}
      />

      {/* TradingView & Quant MCP Server Hub Modal */}
      <McpHubModal
        open={mcpHubOpen}
        onClose={() => setMcpHubOpen(false)}
        pair={pair}
        timeframe={timeframe}
        accountBalance={account.balance}
        tradeHistory={tradeHistory}
        uid={profile.uid}
      />

      {/* Real-Time Price Alerts Modal */}
      <PriceAlertsModal
        open={alertsModalOpen}
        onClose={() => setAlertsModalOpen(false)}
        pair={pair}
        snapshots={snapshots}
        alerts={priceAlerts}
        onAddAlert={(draft) => {
          const item: PriceAlert = {
            ...draft,
            id: `al_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            active: true,
            createdAtMs: Date.now(),
          };
          setPriceAlerts((prev) => [item, ...prev]);
        }}
        onDeleteAlert={(id) => {
          setPriceAlerts((prev) => prev.filter((a) => a.id !== id));
        }}
        onReactivateAlert={(id) => {
          setPriceAlerts((prev) =>
            prev.map((a) => (a.id === id ? { ...a, active: true, triggeredAtMs: undefined } : a)),
          );
        }}
      />
    </div>
  );
}
