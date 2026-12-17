import dns from 'dns/promises';
import http from 'http';
import net from 'net';
import path from 'path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import {
  FOREX_PAIRS,
  buildTradingViewScreenerRow,
  computeMultiIndicatorConfluence,
  computeTradingViewTechnicals,
  getForexSessions,
  predictTradeProfitAndProbability,
  roundPrice,
  scanFamousStrategies,
} from './src/engine/quantEngine.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { runMcpAiChat, runPersonalizedDecisionAnalyst } from './src/server/aiAgent.ts';
import {
  FASTFOREX_MCP_URL,
  callRemoteMcpJsonRpc,
  getFastForexApiKey,
  initializeRemoteMcpSession,
  isFastForexMcpConfigured,
} from './src/server/fastforexMcp.ts';
import { forexFeed } from './src/server/forexFeed.ts';
import { executeMcpTool, handleMcpHttpRequest } from './src/server/mcpServer.ts';
import { fetchTwelveDataTimeSeries, isTwelveDataConfigured } from './src/server/twelveData.ts';
import type {
  AiTraderPreferences,
  ChatChannelType,
  ForexPair,
  StrategyName,
  Timeframe,
  TradeDirection,
  TradeHistoryItem,
} from './src/types/forex.ts';

dotenv.config();

interface AuthRequest extends Request {
  uid?: string;
}

async function requireFirebaseAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing Bearer token' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.uid = decoded.uid;
    next();
  } catch (error) {
    console.error('Firebase token verification error:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session token' });
  }
}

function parsePair(raw: unknown): ForexPair {
  const str = String(raw ?? 'EUR/USD').toUpperCase();
  return FOREX_PAIRS.includes(str as ForexPair) ? (str as ForexPair) : 'EUR/USD';
}

function parseTimeframe(raw: unknown): Timeframe {
  const str = String(raw ?? 'M15').toUpperCase();
  if (str === 'M5' || str === 'M15' || str === 'H1' || str === 'H4' || str === 'D1') return str;
  return 'M15';
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isPrivateOrReservedIp(rawIp: string): boolean {
  const clean = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const ipVer = net.isIP(clean);
  if (ipVer === 4) {
    return isPrivateOrReservedIpv4(clean);
  }
  if (ipVer === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('::ffff:')) {
      const mapped = clean.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) return isPrivateOrReservedIpv4(mapped);
      return true;
    }
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // ULA
    if (/^fe[89ab]/.test(clean)) return true; // Link-local fe80::/10
    if (clean.startsWith('ff')) return true; // Multicast
    return false;
  }
  return true;
}

async function assertSafeExternalMcpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid MCP server URL format.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('External MCP servers must use HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials are not allowed inside MCP endpoint URLs.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Private or internal hostnames are not permitted.');
  }

  const literalVer = net.isIP(host.replace(/^\[|\]$/g, ''));
  if (literalVer !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private or loopback IP addresses are blocked.');
    }
    return parsed;
  }

  const resolved = await dns.lookup(host, { all: true, verbatim: true });
  if (!resolved.length) {
    throw new Error('Unable to resolve external MCP hostname.');
  }
  for (const record of resolved) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('External MCP hostname resolved to a private or reserved network.');
    }
  }
  return parsed;
}

const externalDiscoverSchema = z.object({
  url: z.string().min(8).max(512),
});

const externalCallSchema = z.object({
  url: z.string().min(8).max(512),
  toolName: z.string().min(1).max(128),
  arguments: z.record(z.string(), z.unknown()).optional(),
});

const decisionAnalystSchema = z.object({
  pair: z.string().min(3).max(12).optional(),
  timeframe: z.string().min(2).max(4).optional(),
  accountBalance: z.number().min(100).max(100_000_000).optional(),
  customFocus: z.string().max(400).optional(),
  preferences: z
    .object({
      tradingStyle: z.enum(['Scalper', 'Intraday', 'Swing', 'News Momentum']).default('Intraday'),
      riskAppetite: z.enum(['Conservative', 'Balanced', 'Aggressive']).default('Balanced'),
      preferredSession: z.enum(['All Sessions', 'London', 'New York', 'Tokyo']).default('All Sessions'),
      baseRiskPct: z.number().min(0.2).max(5).default(1.0),
      experienceLevel: z.enum(['Beginner', 'Pro']).default('Pro'),
    })
    .optional(),
  tradeHistory: z.array(z.unknown()).max(200).optional(),
});

function resolveExternalMcpHeaders(safeUrl: URL): Record<string, string> {
  if (safeUrl.hostname.toLowerCase() === 'mcp.fastforex.io') {
    const fastforexKey = getFastForexApiKey();
    if (!fastforexKey) {
      throw new Error(
        'FASTFOREX_API_KEY is not configured in server secrets. Add FASTFOREX_API_KEY in Settings -> Secrets to authenticate with https://mcp.fastforex.io/mcp.',
      );
    }
    return {
      'X-API-Key': fastforexKey,
      Authorization: `Bearer ${fastforexKey}`,
    };
  }
  return {};
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  forexFeed.start();

  // Health Check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      pairs: FOREX_PAIRS,
      sessions: getForexSessions(),
      fastforexMcpConfigured: isFastForexMcpConfigured(),
      twelveDataConfigured: isTwelveDataConfigured(),
    });
  });

  // Public Real-Time Market Snapshot & Candles
  app.get('/api/market/snapshot', (_req, res) => {
    res.json({
      snapshots: forexFeed.getAllSnapshots(),
      sessions: getForexSessions(),
    });
  });

  app.get('/api/market/analysis', async (req, res) => {
    const pair = parsePair(req.query.pair);
    const timeframe = parseTimeframe(req.query.timeframe);
    await forexFeed.ensureTimeSeriesCandles(pair, timeframe);
    const candles = forexFeed.getCandles(pair, timeframe);
    const confluence = computeMultiIndicatorConfluence(candles, pair, timeframe);
    const strategies = scanFamousStrategies(candles, pair, timeframe);
    res.json({
      pair,
      timeframe,
      candles,
      snapshot: forexFeed.getSnapshot(pair),
      sessions: getForexSessions(),
      confluence,
      strategies,
      tvSummary: computeTradingViewTechnicals(candles, pair, timeframe),
    });
  });

  const twelveDataQuerySchema = z.object({
    symbol: z.string().min(1).max(20).regex(/^[A-Za-z0-9/._-]+$/),
    interval: z.enum(['1min', '5min', '15min', '30min', '1h', '4h', '1day']).default('1min'),
    outputsize: z.coerce.number().int().min(10).max(200).default(60),
  });

  // Protected Twelve Data Proxy Endpoint (reads TWELVEDATA_API_KEY strictly from server secrets)
  app.get('/api/market/twelvedata/time-series', requireFirebaseAuth, async (req, res) => {
    const parsedQuery = twelveDataQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      res.status(400).json({ error: 'Invalid Twelve Data query parameters (symbol/interval/outputsize).' });
      return;
    }

    try {
      const data = await fetchTwelveDataTimeSeries({
        symbol: parsedQuery.data.symbol,
        interval: parsedQuery.data.interval,
        outputsize: parsedQuery.data.outputsize,
      });
      res.json(data);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Twelve Data lookup failed.';
      res.status(502).json({ error: msg });
    }
  });

  app.get('/api/market/screener', (req, res) => {
    const timeframe = parseTimeframe(req.query.timeframe);
    const snapshots = forexFeed.getAllSnapshots();
    const rows = FOREX_PAIRS.map((p) => {
      const snap = snapshots[p];
      const candles = forexFeed.getCandles(p, timeframe);
      return buildTradingViewScreenerRow({
        candles,
        pair: p,
        timeframe,
        bid: snap.bid,
        ask: snap.ask,
        changePct24h: snap.changePct24h,
        atr: snap.atr,
      });
    });
    res.json({ timeframe, rows });
  });

  app.post('/api/market/predict', (req, res) => {
    const pair = parsePair(req.body?.pair);
    const direction = (String(req.body?.direction ?? 'BUY').toUpperCase() === 'SELL'
      ? 'SELL'
      : 'BUY') as TradeDirection;
    const lotSize = Math.min(50, Math.max(0.01, Number(req.body?.lotSize ?? 0.1)));
    const snap = forexFeed.getSnapshot(pair);
    const entry = Number(req.body?.entry ?? (direction === 'BUY' ? snap.ask : snap.bid));
    const sl = Number(req.body?.sl ?? roundPrice(entry - snap.atr * 1.4, pair));
    const tp = Number(req.body?.tp ?? roundPrice(entry + snap.atr * 2.8, pair));
    const accountBalance = Math.max(100, Number(req.body?.accountBalance ?? 10000));
    const timeframe = parseTimeframe(req.body?.timeframe);
    const candles = forexFeed.getCandles(pair, timeframe);
    const confluence = computeMultiIndicatorConfluence(candles, pair, timeframe);

    const prediction = predictTradeProfitAndProbability({
      pair,
      direction,
      lotSize,
      entry,
      sl,
      tp,
      confluenceScore: confluence.confluenceScore,
      atr: snap.atr,
      accountBalance,
    });
    res.json({ prediction });
  });

  // Protected Order Validation Endpoint
  app.post('/api/orders/validate', requireFirebaseAuth, async (req: AuthRequest, res) => {
    const pair = parsePair(req.body?.pair);
    const direction = (String(req.body?.direction ?? 'BUY').toUpperCase() === 'SELL'
      ? 'SELL'
      : 'BUY') as TradeDirection;
    const lotSize = Math.min(50, Math.max(0.01, Number(req.body?.lotSize ?? 0.1)));
    const snap = forexFeed.getSnapshot(pair);
    const entry = roundPrice(Number(req.body?.entry ?? (direction === 'BUY' ? snap.ask : snap.bid)), pair);
    const sl = roundPrice(Number(req.body?.sl ?? entry), pair);
    const tp = roundPrice(Number(req.body?.tp ?? entry), pair);

    if (entry <= 0 || sl <= 0 || tp <= 0) {
      res.status(400).json({ error: 'Entry, Stop-Loss, and Take-Profit must be positive numbers.' });
      return;
    }

    const verified = await executeMcpTool('place_verified_order', {
      pair,
      direction,
      lot_size: lotSize,
      entry,
      sl,
      tp,
    }, {
      userId: req.uid,
      accountBalance: Number(req.body?.accountBalance ?? 10000),
    });

    res.json({
      verified: true,
      uid: req.uid,
      setup: verified.tradeSetup,
      prediction: verified.result.predictionSummary,
    });
  });

  // Protected Multi-Chat AI Command Center (Gemini + MCP Tools)
  app.post('/api/ai/chat', requireFirebaseAuth, async (req: AuthRequest, res) => {
    try {
      const channelType = String(req.body?.channelType ?? 'trade-buddy') as ChatChannelType;
      const pair = parsePair(req.body?.pair);
      const timeframe = parseTimeframe(req.body?.timeframe);
      const message = String(req.body?.message ?? '').trim();
      if (!message) {
        res.status(400).json({ error: 'Message cannot be empty.' });
        return;
      }

      const history = Array.isArray(req.body?.history) ? req.body.history : [];
      const accountBalance = Number(req.body?.accountBalance ?? 10000);
      const tradeHistory = (Array.isArray(req.body?.tradeHistory) ? req.body.tradeHistory : []) as TradeHistoryItem[];

      const result = await runMcpAiChat({
        userId: req.uid!,
        channelType,
        pair,
        timeframe,
        message,
        history,
        accountBalance,
        tradeHistory,
      });

      res.json(result);
    } catch (error) {
      console.error('AI Chat endpoint error:', error);
      const msg = error instanceof Error ? error.message : 'AI service error';
      res.status(502).json({ error: msg });
    }
  });

  // Protected Customized AI Decision Analyst, Dynamic Risk %, Indicators & Strategy Advisor
  app.post('/api/ai/decision-analyst', requireFirebaseAuth, async (req: AuthRequest, res) => {
    const parsedBody = decisionAnalystSchema.safeParse(req.body ?? {});
    if (!parsedBody.success) {
      res.status(400).json({ error: 'Invalid AI decision analyst request parameters.' });
      return;
    }

    try {
      const pair = parsePair(parsedBody.data.pair);
      const timeframe = parseTimeframe(parsedBody.data.timeframe);
      const accountBalance = Number(parsedBody.data.accountBalance ?? 10000);
      const preferences: AiTraderPreferences = parsedBody.data.preferences ?? {
        tradingStyle: 'Intraday',
        riskAppetite: 'Balanced',
        preferredSession: 'All Sessions',
        baseRiskPct: 1.0,
        experienceLevel: 'Pro',
      };
      const tradeHistory = (parsedBody.data.tradeHistory ?? []) as TradeHistoryItem[];

      const analysis = await runPersonalizedDecisionAnalyst({
        userId: req.uid!,
        pair,
        timeframe,
        accountBalance,
        preferences,
        tradeHistory,
        customFocus: parsedBody.data.customFocus?.trim() || undefined,
      });

      res.json(analysis);
    } catch (error) {
      console.error('AI Decision Analyst endpoint error:', error);
      const msg = error instanceof Error ? error.message : 'AI Decision Analyst service error';
      res.status(502).json({ error: msg });
    }
  });

  // Direct MCP Tool Invocation Helper for Quick Inspector
  app.post('/api/mcp/tool', requireFirebaseAuth, async (req: AuthRequest, res) => {
    const name = String(req.body?.name ?? '');
    const args = (req.body?.arguments ?? {}) as Record<string, unknown>;
    const output = await executeMcpTool(name, args, {
      userId: req.uid,
      accountBalance: Number(req.body?.accountBalance ?? 10000),
      tradeHistory: (Array.isArray(req.body?.tradeHistory) ? req.body.tradeHistory : []) as TradeHistoryItem[],
    });
    res.json(output);
  });

  // Standard @modelcontextprotocol/sdk HTTP Streamable Endpoint
  app.all('/api/mcp', async (req, res) => {
    await handleMcpHttpRequest(req, res);
  });

  // Protected FastForex Server Key Status (boolean only, never exposes secret)
  app.get('/api/mcp/fastforex/status', requireFirebaseAuth, (_req, res) => {
    res.json({
      url: FASTFOREX_MCP_URL,
      configured: isFastForexMcpConfigured(),
    });
  });

  // Protected External TradingView / FastForex / Custom HTTPS MCP Server Discovery & Invocation Proxy
  app.post('/api/mcp/external/discover', requireFirebaseAuth, async (req, res) => {
    const parsedBody = externalDiscoverSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: 'Invalid external MCP server request payload.' });
      return;
    }

    try {
      const safeUrl = await assertSafeExternalMcpUrl(parsedBody.data.url);
      const extraHeaders = resolveExternalMcpHeaders(safeUrl);

      let sessionId: string | undefined;
      let serverInfo: Record<string, unknown> | undefined;
      try {
        const init = await initializeRemoteMcpSession(safeUrl, extraHeaders);
        sessionId = init.sessionId;
        serverInfo = init.serverInfo;
      } catch {
        // Some stateless MCP servers allow tools/list directly without initialize
      }

      const listRes = await callRemoteMcpJsonRpc({
        url: safeUrl,
        method: 'tools/list',
        rpcParams: {},
        extraHeaders,
        sessionId,
      });

      const listResult = (listRes.payload.result ?? {}) as { tools?: unknown[] };
      const tools = Array.isArray(listResult.tools) ? listResult.tools : [];
      res.json({
        ok: true,
        serverInfo: serverInfo ?? { name: safeUrl.hostname },
        tools,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unable to connect to external MCP server.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/mcp/external/call', requireFirebaseAuth, async (req, res) => {
    const parsedBody = externalCallSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: 'Invalid external MCP tool call payload.' });
      return;
    }

    try {
      const safeUrl = await assertSafeExternalMcpUrl(parsedBody.data.url);
      const extraHeaders = resolveExternalMcpHeaders(safeUrl);

      let sessionId: string | undefined;
      try {
        const init = await initializeRemoteMcpSession(safeUrl, extraHeaders);
        sessionId = init.sessionId;
      } catch {
        // Fallback to sessionless JSON-RPC call
      }

      const callRes = await callRemoteMcpJsonRpc({
        url: safeUrl,
        method: 'tools/call',
        rpcParams: {
          name: parsedBody.data.toolName,
          arguments: parsedBody.data.arguments ?? {},
        },
        extraHeaders,
        sessionId,
      });

      res.json({
        ok: true,
        result: callRes.payload.result ?? callRes.payload,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'External MCP tool execution failed.';
      res.status(400).json({ error: msg });
    }
  });

  // Create HTTP server & attach WebSocket server on Port 3000
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/forex' });

  wss.on('connection', (ws) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'snapshot',
          snapshots: forexFeed.getAllSnapshots(),
          sessions: getForexSessions(),
        }),
      );
    }
  });

  forexFeed.subscribe((snapshots) => {
    if (wss.clients.size === 0) return;
    const payload = JSON.stringify({
      type: 'ticks',
      snapshots,
      sessions: getForexSessions(),
    });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  });

  // Vite Dev Middleware or Static Production Bundle
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT ?? 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`AetherFX server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start AetherFX server:', err);
  process.exit(1);
});

// Keep StrategyName import referenced for type parity
export type { StrategyName };
