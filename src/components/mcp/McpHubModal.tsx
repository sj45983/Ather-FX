import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Globe,
  Link2,
  Play,
  Plus,
  Server,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import type {
  ExternalMcpServerConfig,
  ExternalMcpTool,
  ForexPair,
  Timeframe,
  TradeHistoryItem,
} from '../../types/forex.ts';

interface McpHubModalProps {
  open: boolean;
  onClose: () => void;
  pair: ForexPair;
  timeframe: Timeframe;
  accountBalance: number;
  tradeHistory: TradeHistoryItem[];
  uid: string;
}

const STORAGE_KEY = 'aetherfx_external_mcp_servers';

const PRESET_EXTERNAL_SERVERS: ExternalMcpServerConfig[] = [
  {
    id: 'preset_fastforex_mcp',
    name: 'FastForex Official MCP',
    url: 'https://mcp.fastforex.io/mcp',
  },
];

function getSmartExternalDefaultArgs(
  toolName: string,
  pair: ForexPair,
  timeframe: Timeframe,
): Record<string, unknown> {
  const cleanPair = pair.replace('/', '');
  const tfMap: Record<Timeframe, string> = {
    M5: 'PT1M',
    M15: 'PT1H',
    H1: 'PT1H',
    H4: 'PT1H',
    D1: 'P1D',
  };
  const interval = tfMap[timeframe] ?? 'PT1H';

  if (toolName === 'fx_quote') {
    return { pairs: 'EURUSD,GBPUSD,USDJPY,AUDUSD,USDCAD' };
  }
  if (toolName === 'metals_quote') {
    return { instruments: 'XAUUSD' };
  }
  if (toolName === 'fx_ohlc_time_series') {
    return {
      pair: cleanPair === 'XAUUSD' ? 'EURUSD' : cleanPair,
      interval,
      limit: 24,
    };
  }
  if (toolName === 'metals_ohlc_time_series') {
    return { instrument: 'XAUUSD', interval, limit: 24 };
  }
  if (toolName === 'fetch_multi') {
    return { from: 'USD', to: 'EUR,GBP,JPY,AUD,CAD' };
  }
  if (toolName === 'fetch_one') {
    const [from, to] = pair.split('/');
    return { from: from || 'EUR', to: to || 'USD' };
  }
  if (toolName === 'convert') {
    return { from: 'EUR', to: 'USD', amount: 1000 };
  }
  return {};
}

interface BuiltInToolMeta {
  name: string;
  category: 'TradingView' | 'Market' | 'Strategy' | 'Risk & Journal' | 'External Bridge';
  description: string;
  defaultArgs: (pair: ForexPair, tf: Timeframe, uid: string) => Record<string, unknown>;
}

const BUILT_IN_TOOLS: BuiltInToolMeta[] = [
  {
    name: 'get_tradingview_technical_summary',
    category: 'TradingView',
    description:
      'Oscillators (RSI, Stoch, CCI, ADX, AO, MOM, MACD, W%R) + Moving Averages ratings & consensus.',
    defaultArgs: (pair, tf) => ({ pair, timeframe: tf }),
  },
  {
    name: 'scan_tradingview_screener',
    category: 'TradingView',
    description:
      'Scans all 6 Forex & Gold pairs like TradingView Screener with RSI, ADX, and Buy/Sell ratings.',
    defaultArgs: (_pair, tf) => ({ timeframe: tf, filter_rating: 'ALL' }),
  },
  {
    name: 'get_tradingview_chart_levels',
    category: 'TradingView',
    description:
      'Classic Pivot Points (S3–R3), Fibonacci Pivots, and Fibonacci Retracement levels.',
    defaultArgs: (pair, tf) => ({ pair, timeframe: tf }),
  },
  {
    name: 'query_fastforex_mcp',
    category: 'External Bridge',
    description:
      'Queries https://mcp.fastforex.io/mcp using server-side FASTFOREX_API_KEY to discover or run FastForex tools.',
    defaultArgs: () => ({ action: 'discover' }),
  },
  {
    name: 'get_twelvedata_time_series',
    category: 'External Bridge',
    description:
      'Queries Twelve Data /time_series (via server-side TWELVEDATA_API_KEY) for OHLCV candles on Forex pairs or equities like AAPL.',
    defaultArgs: (pair, tf) => {
      const tfMap: Record<Timeframe, string> = {
        M5: '5min',
        M15: '15min',
        H1: '1h',
        H4: '4h',
        D1: '1day',
      };
      return { symbol: pair, interval: tfMap[tf] ?? '15min', outputsize: 30 };
    },
  },
  {
    name: 'get_live_forex_stream',
    category: 'Market',
    description: 'Real-time Bid, Ask, Spread, 24h change, ATR, and active global sessions.',
    defaultArgs: (pair) => ({ pair }),
  },
  {
    name: 'run_multi_indicator_confluence',
    category: 'Strategy',
    description: 'AI Adaptive Trend Ribbon, SMC Order Blocks, FVG, Divergence, and Readiness Score.',
    defaultArgs: (pair, tf) => ({ pair, timeframe: tf }),
  },
  {
    name: 'scan_famous_strategies',
    category: 'Strategy',
    description: 'Scores all 5 institutional strategies (SMC/ICT, London Breakout, Fib 0.618, etc.).',
    defaultArgs: (pair, tf) => ({ pair, timeframe: tf }),
  },
  {
    name: 'predict_trade_profit_and_probability',
    category: 'Risk & Journal',
    description: 'Monte Carlo win probability, EV, R:R ratio, and TP1/TP2/TP3 outcomes.',
    defaultArgs: (pair) => ({
      pair,
      direction: 'BUY',
      lot_size: 0.1,
    }),
  },
  {
    name: 'place_verified_order',
    category: 'Risk & Journal',
    description: 'Validates and builds a structured order setup card for one-click confirmation.',
    defaultArgs: (pair) => ({
      pair,
      direction: 'BUY',
      lot_size: 0.1,
    }),
  },
  {
    name: 'review_trader_journal_stats',
    category: 'Risk & Journal',
    description: 'Audits closed trade win rate, profit factor, net P&L, and coaching insights.',
    defaultArgs: (_pair, _tf, uid) => ({ user_id: uid }),
  },
];

export function McpHubModal({
  open,
  onClose,
  pair,
  timeframe,
  accountBalance,
  tradeHistory,
  uid,
}: McpHubModalProps) {
  const [activeTab, setActiveTab] = useState<'builtin' | 'external'>('builtin');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Built-in tool runner state
  const [selectedTool, setSelectedTool] = useState<string>(BUILT_IN_TOOLS[0].name);
  const [builtInArgsText, setBuiltInArgsText] = useState<string>(() =>
    JSON.stringify(BUILT_IN_TOOLS[0].defaultArgs(pair, timeframe, uid), null, 2),
  );
  const [builtInRunning, setBuiltInRunning] = useState(false);
  const [builtInOutput, setBuiltInOutput] = useState<string>('');
  const [builtInError, setBuiltInError] = useState<string | null>(null);

  // External MCP server state (FastForex Official MCP is pre-configured; secrets stay strictly server-side)
  const [externalServers, setExternalServers] = useState<ExternalMcpServerConfig[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const saved: ExternalMcpServerConfig[] = raw
        ? (JSON.parse(raw) as unknown[]).filter(
            (item): item is ExternalMcpServerConfig =>
              Boolean(
                item &&
                  typeof (item as ExternalMcpServerConfig).id === 'string' &&
                  typeof (item as ExternalMcpServerConfig).name === 'string' &&
                  typeof (item as ExternalMcpServerConfig).url === 'string' &&
                  (item as ExternalMcpServerConfig).url.startsWith('https://'),
              ),
          )
        : [];
      const merged = [...saved];
      for (const preset of PRESET_EXTERNAL_SERVERS) {
        if (!merged.some((s) => s.url === preset.url)) {
          merged.unshift(preset);
        }
      }
      return merged;
    } catch {
      return PRESET_EXTERNAL_SERVERS;
    }
  });
  const [fastforexConfigured, setFastforexConfigured] = useState<boolean | null>(null);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [selectedServerId, setSelectedServerId] = useState<string>(PRESET_EXTERNAL_SERVERS[0].id);
  const [discovering, setDiscovering] = useState(false);
  const [externalTools, setExternalTools] = useState<ExternalMcpTool[]>([]);
  const [externalServerInfo, setExternalServerInfo] = useState<string | null>(null);
  const [selectedExternalTool, setSelectedExternalTool] = useState<string>('');
  const [externalArgsText, setExternalArgsText] = useState<string>('{}');
  const [externalRunning, setExternalRunning] = useState(false);
  const [externalOutput, setExternalOutput] = useState<string>('');
  const [externalError, setExternalError] = useState<string | null>(null);

  const autoDiscoveredRef = useRef(false);

  useEffect(() => {
    if (!open) {
      autoDiscoveredRef.current = false;
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    authFetch('/api/mcp/fastforex/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { configured?: boolean } | null) => {
        if (data && typeof data.configured === 'boolean') {
          setFastforexConfigured(data.configured);
        }
      })
      .catch(() => {});
  }, [open]);

  useEffect(() => {
    const meta = BUILT_IN_TOOLS.find((t) => t.name === selectedTool);
    if (meta) {
      setBuiltInArgsText(JSON.stringify(meta.defaultArgs(pair, timeframe, uid), null, 2));
    }
  }, [selectedTool, pair, timeframe, uid]);

  useEffect(() => {
    if (!selectedExternalTool) return;
    setExternalArgsText(
      JSON.stringify(getSmartExternalDefaultArgs(selectedExternalTool, pair, timeframe), null, 2),
    );
  }, [selectedExternalTool, pair, timeframe]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(externalServers));
    } catch {
      // Ignore storage quota errors
    }
  }, [externalServers]);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://localhost:3000';
  const mcpEndpointUrl = `${origin}/api/mcp`;
  const clientConfigJson = JSON.stringify(
    {
      mcpServers: {
        'aetherfx-tradingview': {
          type: 'http',
          url: mcpEndpointUrl,
        },
        fastforex: {
          type: 'http',
          url: 'https://mcp.fastforex.io/mcp',
        },
      },
    },
    null,
    2,
  );

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleRunBuiltIn = async () => {
    setBuiltInError(null);
    let parsedArgs: Record<string, unknown> = {};
    try {
      parsedArgs = JSON.parse(builtInArgsText || '{}') as Record<string, unknown>;
    } catch {
      setBuiltInError('Invalid JSON arguments.');
      return;
    }

    setBuiltInRunning(true);
    try {
      const res = await authFetch('/api/mcp/tool', {
        method: 'POST',
        body: JSON.stringify({
          name: selectedTool,
          arguments: parsedArgs,
          accountBalance,
          tradeHistory,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `MCP tool call failed (${res.status})`);
      }
      setBuiltInOutput(JSON.stringify(data, null, 2));
    } catch (err) {
      setBuiltInError(err instanceof Error ? err.message : 'Failed to run MCP tool');
    } finally {
      setBuiltInRunning(false);
    }
  };

  const handleAddExternalServer = (e: React.FormEvent) => {
    e.preventDefault();
    setExternalError(null);
    const trimmedUrl = newUrl.trim();
    if (!trimmedUrl.startsWith('https://')) {
      setExternalError('External MCP endpoint must start with https://');
      return;
    }
    let sanitizedUrl = trimmedUrl;
    let hostname = '';
    try {
      const parsed = new URL(trimmedUrl);
      for (const secretParam of ['api_key', 'apikey', 'key', 'token', 'secret']) {
        parsed.searchParams.delete(secretParam);
      }
      sanitizedUrl = parsed.toString();
      hostname = parsed.hostname;
    } catch {
      setExternalError('Invalid HTTPS URL format.');
      return;
    }
    if (externalServers.some((s) => s.url === sanitizedUrl)) {
      const existing = externalServers.find((s) => s.url === sanitizedUrl);
      if (existing) setSelectedServerId(existing.id);
      setNewName('');
      setNewUrl('');
      setExternalError(
        sanitizedUrl === 'https://mcp.fastforex.io/mcp'
          ? 'FastForex Official MCP is already registered and uses FASTFOREX_API_KEY from server Secrets.'
          : 'That MCP endpoint is already in your list.',
      );
      return;
    }
    const id = `mcp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const cleanName = newName.trim() || hostname;
    const entry: ExternalMcpServerConfig = { id, name: cleanName, url: sanitizedUrl };
    setExternalServers((prev) => [...prev, entry]);
    setSelectedServerId(id);
    setNewName('');
    setNewUrl('');
  };

  const handleRemoveExternalServer = (id: string) => {
    setExternalServers((prev) => prev.filter((s) => s.id !== id));
    if (selectedServerId === id) {
      setSelectedServerId('');
      setExternalTools([]);
      setExternalServerInfo(null);
      setExternalOutput('');
    }
  };

  const activeExternalServer = externalServers.find((s) => s.id === selectedServerId);

  const handleDiscoverExternal = useCallback(
    async (srv: ExternalMcpServerConfig) => {
      setExternalError(null);
      setDiscovering(true);
      setExternalTools([]);
      setExternalServerInfo(null);
      try {
        const res = await authFetch('/api/mcp/external/discover', {
          method: 'POST',
          body: JSON.stringify({
            url: srv.url,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          serverInfo?: { name?: string; version?: string };
          tools?: ExternalMcpTool[];
          error?: string;
        };
        if (!res.ok || data.error) {
          throw new Error(data.error || `Discovery failed (${res.status})`);
        }
        const list = Array.isArray(data.tools) ? data.tools : [];
        setExternalTools(list);
        setExternalServerInfo(
          data.serverInfo?.name
            ? `${data.serverInfo.name}${data.serverInfo.version ? ` v${data.serverInfo.version}` : ''}`
            : srv.name,
        );
        if (list[0]) {
          const preferred = list.find((t) => t.name === 'fx_quote') ?? list[0];
          setSelectedExternalTool(preferred.name);
          setExternalArgsText(
            JSON.stringify(getSmartExternalDefaultArgs(preferred.name, pair, timeframe), null, 2),
          );
        }
      } catch (err) {
        setExternalError(err instanceof Error ? err.message : 'Unable to discover external tools');
      } finally {
        setDiscovering(false);
      }
    },
    [pair, timeframe],
  );

  useEffect(() => {
    if (
      open &&
      activeTab === 'external' &&
      fastforexConfigured === true &&
      externalTools.length === 0 &&
      !discovering &&
      !autoDiscoveredRef.current &&
      activeExternalServer?.url === 'https://mcp.fastforex.io/mcp'
    ) {
      autoDiscoveredRef.current = true;
      void handleDiscoverExternal(activeExternalServer);
    }
  }, [
    open,
    activeTab,
    fastforexConfigured,
    externalTools.length,
    discovering,
    activeExternalServer,
    handleDiscoverExternal,
  ]);

  if (!open) return null;

  const handleRunExternalTool = async () => {
    if (!activeExternalServer || !selectedExternalTool) return;
    setExternalError(null);
    let parsedArgs: Record<string, unknown> = {};
    try {
      parsedArgs = JSON.parse(externalArgsText || '{}') as Record<string, unknown>;
    } catch {
      setExternalError('Invalid JSON arguments.');
      return;
    }

    setExternalRunning(true);
    try {
      const res = await authFetch('/api/mcp/external/call', {
        method: 'POST',
        body: JSON.stringify({
          url: activeExternalServer.url,
          toolName: selectedExternalTool,
          arguments: parsedArgs,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || `External tool call failed (${res.status})`);
      }
      setExternalOutput(JSON.stringify(data.result, null, 2));
    } catch (err) {
      setExternalError(err instanceof Error ? err.message : 'External MCP call failed');
    } finally {
      setExternalRunning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl bg-[#0a0f1a] border border-white/15 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/10 bg-[#080c14]">
          <div className="flex items-center gap-2.5">
            <Server className="w-4 h-4 text-cyan-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                TradingView &amp; FastForex MCP Hub
              </h2>
              <p className="text-[11px] text-slate-400">
                Built-in Streamable HTTP MCP ({BUILT_IN_TOOLS.length} tools) + FastForex Official MCP
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-900 border border-white/10">
              <button
                type="button"
                onClick={() => setActiveTab('builtin')}
                className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                  activeTab === 'builtin'
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Built-in MCP ({BUILT_IN_TOOLS.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('external')}
                className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                  activeTab === 'external'
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                External MCP ({externalServers.length})
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close MCP Hub"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {activeTab === 'builtin' ? (
            <>
              {/* Endpoint & Client Config Strip */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl bg-slate-900/70 border border-white/10 p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Link2 className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Streamable HTTP Endpoint</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('url', mcpEndpointUrl)}
                      className="text-[11px] text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === 'url' ? (
                        <>
                          <Check className="w-3 h-3" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy URL</span>
                        </>
                      )}
                    </button>
                  </div>
                  <div className="rounded-lg bg-slate-950 border border-white/10 px-3 py-2 text-xs font-mono text-cyan-200 break-all">
                    {mcpEndpointUrl}
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Connect Claude Desktop, Cursor, Windsurf, or any MCP Inspector directly to this
                    endpoint to query TradingView Oscillators/MAs, Screener scans, Pivot levels, and
                    real-time Forex confluence.
                  </p>
                </div>

                <div className="rounded-xl bg-slate-900/70 border border-white/10 p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">
                      MCP Client JSON Snippet
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('cfg', clientConfigJson)}
                      className="text-[11px] text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === 'cfg' ? (
                        <>
                          <Check className="w-3 h-3" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy JSON</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="rounded-lg bg-slate-950 border border-white/10 p-2.5 text-[11px] font-mono text-slate-300 overflow-x-auto">
                    {clientConfigJson}
                  </pre>
                </div>
              </div>

              {/* Interactive Tool Catalog & Runner */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-5 space-y-2">
                  <div className="text-xs font-semibold text-slate-200">
                    Registered MCP Tools ({BUILT_IN_TOOLS.length})
                  </div>
                  <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-1">
                    {BUILT_IN_TOOLS.map((tool) => {
                      const active = selectedTool === tool.name;
                      return (
                        <button
                          key={tool.name}
                          type="button"
                          onClick={() => setSelectedTool(tool.name)}
                          className={`w-full text-left rounded-xl p-2.5 border transition-colors cursor-pointer ${
                            active
                              ? 'bg-cyan-500/15 border-cyan-400/60 text-white'
                              : 'bg-slate-900/60 border-white/10 text-slate-300 hover:border-white/25'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-mono font-semibold truncate">
                              {tool.name}
                            </span>
                            <span className="text-[10px] font-medium text-cyan-300 shrink-0">
                              {tool.category}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 mt-1 line-clamp-2">
                            {tool.description}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="lg:col-span-7 rounded-xl bg-slate-900/70 border border-white/10 p-3.5 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-semibold text-cyan-300 flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5" />
                      <span>{selectedTool}</span>
                    </span>
                    <button
                      type="button"
                      disabled={builtInRunning}
                      onClick={() => void handleRunBuiltIn()}
                      className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>{builtInRunning ? 'Running...' : 'Execute Tool'}</span>
                    </button>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Arguments (JSON)
                    </label>
                    <textarea
                      rows={4}
                      value={builtInArgsText}
                      onChange={(e) => setBuiltInArgsText(e.target.value)}
                      className="w-full rounded-lg bg-slate-950 border border-white/10 p-2.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-cyan-400"
                    />
                  </div>

                  {builtInError && (
                    <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-2 text-xs text-rose-200">
                      {builtInError}
                    </div>
                  )}

                  <div className="flex-1 flex flex-col min-h-[160px]">
                    <div className="text-[11px] text-slate-400 mb-1">Live Output</div>
                    <pre className="flex-1 rounded-lg bg-slate-950 border border-white/10 p-2.5 text-[11px] font-mono text-emerald-200 overflow-auto max-h-[220px]">
                      {builtInOutput || '// Click "Execute Tool" to inspect live MCP output.'}
                    </pre>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              {/* Security & Compatibility Notice */}
              <div className="rounded-xl bg-slate-900/70 border border-cyan-500/25 p-3 flex items-start justify-between gap-3 text-xs text-slate-300">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-semibold text-white">
                      Pre-Configured: FastForex Official MCP (https://mcp.fastforex.io/mcp)
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      FastForex MCP is pre-registered and authenticated strictly on the backend via{' '}
                      <span className="font-mono text-slate-200">FASTFOREX_API_KEY</span> in AI
                      Studio Secrets. Private networks and non-HTTPS endpoints are blocked.
                    </p>
                  </div>
                </div>
                {fastforexConfigured !== null && (
                  <span
                    className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-medium border ${
                      fastforexConfigured
                        ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                        : 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                    }`}
                  >
                    {fastforexConfigured ? 'FASTFOREX_API_KEY Active' : 'Set FASTFOREX_API_KEY in Secrets'}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Left: Add & Manage External Servers */}
                <div className="lg:col-span-5 space-y-3">
                  <form
                    onSubmit={handleAddExternalServer}
                    className="rounded-xl bg-slate-900/70 border border-white/10 p-3.5 space-y-2.5"
                  >
                    <div className="text-xs font-semibold text-white">Add External MCP Server</div>
                    <input
                      type="text"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="Display name (e.g. TradingView Screener)"
                      className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
                    />
                    <input
                      type="url"
                      required
                      value={newUrl}
                      onChange={(e) => setNewUrl(e.target.value)}
                      placeholder="https://your-mcp-server.example.com/mcp"
                      className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
                    />
                    <button
                      type="submit"
                      className="w-full py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Save Endpoint</span>
                    </button>
                  </form>

                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-300">
                      Registered Endpoints ({externalServers.length})
                    </div>
                    {externalServers.map((srv) => {
                      const selected = srv.id === selectedServerId;
                      const isPreset = srv.url === 'https://mcp.fastforex.io/mcp';
                      return (
                        <div
                          key={srv.id}
                          className={`rounded-xl p-3 border space-y-2 ${
                            selected
                              ? 'bg-cyan-500/10 border-cyan-400/50'
                              : 'bg-slate-900/60 border-white/10'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedServerId(srv.id)}
                              className="text-left min-w-0 flex-1 cursor-pointer"
                            >
                              <div className="text-xs font-semibold text-white truncate flex items-center gap-1.5">
                                <Globe className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                                <span className="truncate">{srv.name}</span>
                                {isPreset && (
                                  <span className="text-[10px] font-medium text-emerald-300 shrink-0">
                                    · Official
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                                {srv.url}
                              </div>
                            </button>
                            {!isPreset && (
                              <button
                                type="button"
                                onClick={() => handleRemoveExternalServer(srv.id)}
                                title="Remove server"
                                className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={discovering}
                            onClick={() => {
                              setSelectedServerId(srv.id);
                              void handleDiscoverExternal(srv);
                            }}
                            className="w-full py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-cyan-200 cursor-pointer disabled:opacity-50"
                          >
                            {discovering && selected ? 'Connecting...' : 'Connect & Discover Tools'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Right: Discovered Tools & Runner */}
                <div className="lg:col-span-7 rounded-xl bg-slate-900/70 border border-white/10 p-3.5 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-white">
                      {externalServerInfo
                        ? `Connected: ${externalServerInfo} (${externalTools.length} tools)`
                        : 'Discovered Remote Tools'}
                    </div>
                    {selectedExternalTool && (
                      <button
                        type="button"
                        disabled={externalRunning}
                        onClick={() => void handleRunExternalTool()}
                        className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{externalRunning ? 'Calling...' : 'Run External Tool'}</span>
                      </button>
                    )}
                  </div>

                  {externalError && (
                    <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-2.5 text-xs text-rose-200">
                      {externalError}
                    </div>
                  )}

                  {externalTools.length > 0 && (
                    <>
                      <div className="flex flex-wrap gap-1.5">
                        {externalTools.map((tool) => (
                          <button
                            key={tool.name}
                            type="button"
                            onClick={() => setSelectedExternalTool(tool.name)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border cursor-pointer ${
                              selectedExternalTool === tool.name
                                ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                                : 'bg-slate-950 border-white/10 text-slate-300'
                            }`}
                          >
                            {tool.name}
                          </button>
                        ))}
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Tool Arguments (JSON)
                        </label>
                        <textarea
                          rows={3}
                          value={externalArgsText}
                          onChange={(e) => setExternalArgsText(e.target.value)}
                          className="w-full rounded-lg bg-slate-950 border border-white/10 p-2.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-cyan-400"
                        />
                      </div>
                    </>
                  )}

                  <pre className="flex-1 min-h-[180px] max-h-[260px] rounded-lg bg-slate-950 border border-white/10 p-2.5 text-[11px] font-mono text-slate-300 overflow-auto">
                    {externalOutput ||
                      '// Select an HTTPS MCP server and click "Connect & Discover Tools".'}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
