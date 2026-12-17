import React, { useEffect, useState } from 'react';
import {
  Bot,
  Cpu,
  Edit3,
  ExternalLink,
  MessageSquarePlus,
  PlayCircle,
  Send,
  Server,
  Trash2,
} from 'lucide-react';
import { FOREX_PAIRS, PAIR_SPECS } from '../../engine/quantEngine.ts';
import { authFetch } from '../../lib/firebase.ts';
import {
  createChatSession,
  loadChatMessages,
  removeChatSession,
  renameChatSession,
  saveChatMessage,
} from '../../lib/firestoreService.ts';
import type {
  AiChatMessage,
  AiChatSession,
  ChatChannelType,
  ConfluenceAnalysis,
  ForexPair,
  McpToolCallBadge,
  Timeframe,
  TradeHistoryItem,
  TradeSetup,
  WebCitationSource,
} from '../../types/forex.ts';

interface AiCommandCenterProps {
  uid: string;
  pair: ForexPair;
  timeframe: Timeframe;
  confluence: ConfluenceAnalysis | null;
  accountBalance: number;
  tradeHistory: TradeHistoryItem[];
  sessions: AiChatSession[];
  onSessionsChange: (next: AiChatSession[]) => void;
  onExecuteSetupRequest: (setup: TradeSetup) => void;
  onOpenMcpHub?: () => void;
}

const CHANNEL_OPTIONS: Array<{ type: ChatChannelType; label: string }> = [
  { type: 'trade-buddy', label: 'AI Trade Buddy' },
  { type: 'technical-analyst', label: 'Technical Analyst' },
  { type: 'pair-specific', label: 'Pair Desk' },
  { type: 'strategy-lab', label: 'Strategy Lab' },
  { type: 'fundamental-news', label: 'Fundamental & News' },
  { type: 'journal-coach', label: 'Journal Coach' },
];

export function AiCommandCenter({
  uid,
  pair,
  timeframe,
  confluence,
  accountBalance,
  tradeHistory,
  sessions,
  onSessionsChange,
  onExecuteSetupRequest,
  onOpenMcpHub,
}: AiCommandCenterProps) {
  const [activeSessionId, setActiveSessionId] = useState<string>(sessions[0]?.id ?? '');
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Create / Rename controls
  const [showNewRoom, setShowNewRoom] = useState(false);
  const [newRoomTitle, setNewRoomTitle] = useState('');
  const [newRoomType, setNewRoomType] = useState<ChatChannelType>('pair-specific');
  const [newRoomPair, setNewRoomPair] = useState<ForexPair>(pair);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? sessions[0];

  useEffect(() => {
    if (!activeSession) return;
    let cancelled = false;
    setLoadingMessages(true);
    setErrorBanner(null);

    loadChatMessages(uid, activeSession.id)
      .then((loaded) => {
        if (!cancelled) setMessages(loaded);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorBanner(err instanceof Error ? err.message : 'Unable to load chat history');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });

    return () => {
      cancelled = true;
    };
  }, [uid, activeSession?.id]);

  const sendMessage = async (promptText?: string) => {
    if (!activeSession) return;
    const text = (promptText ?? inputText).trim();
    if (!text || sending) return;

    setErrorBanner(null);
    if (!promptText) setInputText('');
    setSending(true);

    try {
      const savedUser = await saveChatMessage(uid, activeSession.id, {
        role: 'user',
        content: text,
      });
      setMessages((prev) => [...prev, savedUser]);

      const response = await authFetch('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          channelType: activeSession.channelType,
          pair: activeSession.channelType === 'pair-specific' ? activeSession.pair : pair,
          timeframe,
          message: text,
          history: messages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
          accountBalance,
          tradeHistory,
        }),
      });

      const data = (await response.json()) as {
        reply?: string;
        toolCalls?: McpToolCallBadge[];
        tradeSetup?: TradeSetup;
        sources?: WebCitationSource[];
        error?: string;
      };

      if (!response.ok || data.error) {
        throw new Error(data.error || `AI request failed (${response.status})`);
      }

      const savedAssistant = await saveChatMessage(uid, activeSession.id, {
        role: 'assistant',
        content: data.reply || 'Analysis complete.',
        toolCalls: data.toolCalls,
        tradeSetup: data.tradeSetup,
      });
      setMessages((prev) => [
        ...prev,
        {
          ...savedAssistant,
          sources: data.sources,
        },
      ]);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'AI agent failed to respond.');
    } finally {
      setSending(false);
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoomTitle.trim()) return;
    const created = await createChatSession(uid, newRoomTitle, newRoomType, newRoomPair);
    onSessionsChange([...sessions, created]);
    setActiveSessionId(created.id);
    setNewRoomTitle('');
    setShowNewRoom(false);
  };

  const handleRenameSubmit = async (id: string) => {
    if (!renameText.trim()) {
      setRenamingId(null);
      return;
    }
    await renameChatSession(id, renameText);
    onSessionsChange(
      sessions.map((s) => (s.id === id ? { ...s, title: renameText.trim() } : s)),
    );
    setRenamingId(null);
  };

  const handleDeleteRoom = async (id: string) => {
    if (sessions.length <= 1) return;
    await removeChatSession(id);
    const remaining = sessions.filter((s) => s.id !== id);
    onSessionsChange(remaining);
    if (activeSessionId === id && remaining[0]) {
      setActiveSessionId(remaining[0].id);
    }
  };

  const spec = PAIR_SPECS[pair];

  const quickPrompts: Record<ChatChannelType, string[]> = {
    'trade-buddy': [
      `When should I enter ${pair} right now? Give exact entry, SL, TP, and win probability.`,
      `Should I BUY, SELL, or WAIT on ${pair} (${timeframe})?`,
    ],
    'technical-analyst': [
      `Run multi-timeframe BOS, Order Block, and FVG breakdown on ${pair}.`,
    ],
    'pair-specific': [
      `Scan ${activeSession?.pair ?? pair} live spread, session liquidity, and best scalp setup.`,
    ],
    'strategy-lab': [
      `Compare all 5 institutional strategies on ${pair} and build the highest EV setup.`,
    ],
    'fundamental-news': [
      `Analyze active global Forex sessions, central bank bias, and macro volatility on ${pair}.`,
    ],
    'journal-coach': [
      `Review my closed trade journal stats and audit my risk discipline.`,
    ],
  };

  return (
    <div className="flex flex-col h-full bg-[#0b111d] border-l border-white/10">
      {/* Header & Channel Switcher */}
      <div className="p-3.5 border-b border-white/10 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Bot className="w-4 h-4 text-cyan-400" />
            <span>MCP AI Command Center</span>
          </div>
          <div className="flex items-center gap-2.5">
            {onOpenMcpHub && (
              <button
                type="button"
                onClick={onOpenMcpHub}
                className="text-[11px] text-slate-300 hover:text-cyan-300 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Server className="w-3 h-3" />
                <span>MCP Hub</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowNewRoom((v) => !v)}
              className="text-xs text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span>New Room</span>
            </button>
          </div>
        </div>

        {/* Create New Persistent Chat Room */}
        {showNewRoom && (
          <form onSubmit={handleCreateRoom} className="rounded-xl bg-slate-900 border border-white/10 p-2.5 space-y-2">
            <input
              type="text"
              value={newRoomTitle}
              onChange={(e) => setNewRoomTitle(e.target.value)}
              placeholder="Room name (e.g. London GBP/USD)"
              className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
            />
            <div className="grid grid-cols-2 gap-1.5">
              <select
                value={newRoomType}
                onChange={(e) => setNewRoomType(e.target.value as ChatChannelType)}
                className="rounded-lg bg-slate-950 border border-white/10 px-2 py-1 text-[11px] text-slate-200"
              >
                {CHANNEL_OPTIONS.map((c) => (
                  <option key={c.type} value={c.type}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select
                value={newRoomPair}
                onChange={(e) => setNewRoomPair(e.target.value as ForexPair)}
                className="rounded-lg bg-slate-950 border border-white/10 px-2 py-1 text-[11px] text-slate-200"
              >
                {FOREX_PAIRS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="w-full py-1.5 rounded-lg bg-cyan-500 text-slate-950 font-semibold text-xs hover:bg-cyan-400 cursor-pointer"
            >
              Create Chat Channel
            </button>
          </form>
        )}

        {/* Horizontal Persistent Rooms Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {sessions.map((sess) => {
            const isActive = sess.id === activeSession?.id;
            return (
              <div
                key={sess.id}
                className={`group flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] shrink-0 transition-colors ${
                  isActive
                    ? 'bg-cyan-500/15 border-cyan-400/50 text-cyan-200'
                    : 'bg-slate-900/70 border-white/10 text-slate-400 hover:text-slate-200'
                }`}
              >
                {renamingId === sess.id ? (
                  <input
                    autoFocus
                    value={renameText}
                    onChange={(e) => setRenameText(e.target.value)}
                    onBlur={() => void handleRenameSubmit(sess.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleRenameSubmit(sess.id);
                    }}
                    className="w-24 bg-transparent text-white outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveSessionId(sess.id)}
                    className="cursor-pointer whitespace-nowrap"
                  >
                    {sess.title}
                  </button>
                )}
                {isActive && renamingId !== sess.id && (
                  <>
                    <button
                      type="button"
                      title="Rename room"
                      onClick={() => {
                        setRenamingId(sess.id);
                        setRenameText(sess.title);
                      }}
                      className="text-slate-400 hover:text-white cursor-pointer ml-1"
                    >
                      <Edit3 className="w-3 h-3" />
                    </button>
                    {sessions.length > 1 && (
                      <button
                        type="button"
                        title="Delete room"
                        onClick={() => void handleDeleteRoom(sess.id)}
                        className="text-slate-400 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Live AI Trade Buddy Entry Timing Card (When in Trade Buddy Channel) */}
      {activeSession?.channelType === 'trade-buddy' && confluence && (
        <div className="mx-3.5 mt-3 rounded-xl bg-slate-900/80 border border-white/10 p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-300">
              Trade Readiness ({pair})
            </span>
            <span className="font-mono tabular-nums font-semibold text-white">
              {confluence.tradeReadinessScore}% ·{' '}
              <span
                className={
                  confluence.signal === 'BUY'
                    ? 'text-emerald-400'
                    : confluence.signal === 'SELL'
                      ? 'text-rose-400'
                      : 'text-amber-400'
                }
              >
                {confluence.signal}
              </span>
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all ${
                confluence.signal === 'BUY'
                  ? 'bg-emerald-500'
                  : confluence.signal === 'SELL'
                    ? 'bg-rose-500'
                    : 'bg-amber-500'
              }`}
              style={{ width: `${confluence.tradeReadinessScore}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-300">
            <span>Entry {confluence.suggestedEntry.toFixed(spec.decimals)}</span>
            <span className="text-rose-300">SL {confluence.suggestedSl.toFixed(spec.decimals)}</span>
            <span className="text-emerald-300">TP1 {confluence.suggestedTp1.toFixed(spec.decimals)}</span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-400 truncate">{confluence.smcLiquidity.structureLabel}</span>
            <button
              type="button"
              onClick={() =>
                onExecuteSetupRequest({
                  pair,
                  direction: confluence.signal === 'SELL' ? 'SELL' : 'BUY',
                  orderType: 'MARKET',
                  lotSize: 0.1,
                  entry: confluence.suggestedEntry,
                  sl: confluence.suggestedSl,
                  tp: confluence.suggestedTp2,
                  strategyTag: 'AI Trade Buddy Timing',
                  winProbability: confluence.confluenceScore,
                  expectedValue: 0,
                  riskRewardRatio: 2.0,
                  rationale: confluence.reasoning,
                })
              }
              className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <PlayCircle className="w-3 h-3" />
              <span>Execute Setup</span>
            </button>
          </div>
        </div>
      )}

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {loadingMessages ? (
          <div className="text-xs text-slate-500 py-8 text-center">Loading conversation...</div>
        ) : messages.length === 0 ? (
          <div className="space-y-3 py-4">
            <p className="text-xs text-slate-400 leading-relaxed">
              Ask {activeSession?.title} to analyze live market quotes, multi-indicator confluence, or run a strategy check via MCP tools.
            </p>
            <div className="space-y-1.5">
              {(quickPrompts[activeSession?.channelType ?? 'trade-buddy'] ?? []).map((qp) => (
                <button
                  key={qp}
                  type="button"
                  onClick={() => void sendMessage(qp)}
                  className="w-full text-left rounded-xl bg-slate-900/80 hover:bg-slate-900 border border-white/10 px-3 py-2 text-xs text-slate-300 hover:text-white transition-colors cursor-pointer"
                >
                  {qp}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`rounded-xl p-3 text-xs leading-relaxed ${
                msg.role === 'user'
                  ? 'bg-cyan-500/15 border border-cyan-500/30 text-slate-100 ml-6'
                  : 'bg-slate-900/90 border border-white/10 text-slate-200 mr-2'
              }`}
            >
              {msg.toolCalls && msg.toolCalls.length > 0 && (
                <div className="mb-2 space-y-1 pb-2 border-b border-white/10">
                  {msg.toolCalls.map((tc, i) => (
                    <div
                      key={`${tc.name}-${i}`}
                      className="flex items-center gap-1.5 text-[11px] font-mono text-cyan-300"
                    >
                      <Cpu className="w-3 h-3 shrink-0" />
                      <span className="font-semibold">{tc.name}</span>
                      <span className="text-slate-400 truncate">· {tc.summary}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="whitespace-pre-wrap">{msg.content}</div>

              {msg.tradeSetup && (
                <div className="mt-3 rounded-lg bg-slate-950/90 border border-emerald-500/30 p-2.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                    <span className="font-semibold text-white">
                      {msg.tradeSetup.direction} {msg.tradeSetup.pair}
                    </span>
                    <span className="text-emerald-400">Win {msg.tradeSetup.winProbability}%</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-300">
                    <span>Entry {msg.tradeSetup.entry}</span>
                    <span className="text-rose-300">SL {msg.tradeSetup.sl}</span>
                    <span className="text-emerald-300">TP {msg.tradeSetup.tp}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onExecuteSetupRequest(msg.tradeSetup!)}
                    className="w-full py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <PlayCircle className="w-3.5 h-3.5" />
                    <span>Execute Setup</span>
                  </button>
                </div>
              )}

              {msg.sources && msg.sources.length > 0 && (
                <div className="mt-2.5 pt-2 border-t border-white/10 space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Grounded Sources
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {msg.sources
                      .filter(
                        (s) => s.url.startsWith('https://') || s.url.startsWith('http://'),
                      )
                      .map((src) => (
                        <a
                          key={src.url}
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-950 border border-white/10 text-[10px] text-cyan-300 hover:border-cyan-400/50 truncate max-w-[200px]"
                        >
                          <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                          <span className="truncate">{src.title || src.url}</span>
                        </a>
                      ))}
                  </div>
                </div>
              )}
            </div>
          ))
        )}

        {sending && (
          <div className="rounded-xl bg-slate-900/70 border border-white/10 p-3 text-xs text-slate-400">
            Running MCP quantitative tools &amp; synthesizing response...
          </div>
        )}

        {errorBanner && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-2.5 text-xs text-rose-200">
            {errorBanner}
          </div>
        )}
      </div>

      {/* Chat Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage();
        }}
        className="p-3 border-t border-white/10 flex items-center gap-2"
      >
        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder={`Message ${activeSession?.title ?? 'AI Agent'}...`}
          className="flex-1 rounded-xl bg-slate-900 border border-white/10 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
        />
        <button
          type="submit"
          disabled={sending || !inputText.trim()}
          className="p-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 disabled:opacity-50 cursor-pointer shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}
