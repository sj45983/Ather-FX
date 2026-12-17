export type ForexPair =
  | 'EUR/USD'
  | 'GBP/USD'
  | 'USD/JPY'
  | 'XAU/USD'
  | 'AUD/USD'
  | 'USD/CAD';

export type Timeframe = 'M5' | 'M15' | 'H1' | 'H4' | 'D1';

export type TradeDirection = 'BUY' | 'SELL';
export type OrderType = 'MARKET' | 'LIMIT' | 'STOP';

export type IndicatorId =
  | 'adaptive_trend'
  | 'smc_order_blocks'
  | 'momentum_divergence'
  | 'volatility_heatmap';

export type StrategyName =
  | 'SMC / ICT Institutional'
  | 'London Breakout & Killzone'
  | 'Golden Cross & Fib 0.618'
  | 'RSI + Bollinger Mean Reversion'
  | 'XAU/USD News & Volatility';

export type ChatChannelType =
  | 'trade-buddy'
  | 'technical-analyst'
  | 'pair-specific'
  | 'strategy-lab'
  | 'fundamental-news'
  | 'journal-coach';

export interface PairSpec {
  pair: ForexPair;
  baseCurrency: string;
  quoteCurrency: string;
  decimals: number;
  pipSize: number;
  pipValuePerLot: number;
  contractSize: number;
  initialPrice: number;
  typicalSpreadPips: number;
  volatility: number;
}

export interface Candle {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OrderBookLevel {
  price: number;
  volume: number;
  side: 'BID' | 'ASK';
  intensity: number; // 0..1
}

export interface TickSnapshot {
  pair: ForexPair;
  bid: number;
  ask: number;
  mid: number;
  spreadPips: number;
  changePct24h: number;
  changePips24h: number;
  atr: number;
  high24h: number;
  low24h: number;
  timestamp: number;
  source: 'external' | 'stream';
  orderBook: OrderBookLevel[];
}

export interface ForexSessionStatus {
  name: 'Sydney' | 'Tokyo' | 'London' | 'New York';
  city: string;
  lat: number;
  lng: number;
  openUtcHour: number;
  closeUtcHour: number;
  isOpen: boolean;
  isKillzone: boolean;
  liquidityWeight: number; // 0..1
  color: string;
}

export interface OrderBlockZone {
  id: string;
  type: 'BULLISH_OB' | 'BEARISH_OB' | 'FVG_BULL' | 'FVG_BEAR' | 'BOS' | 'CHOCH';
  label: string;
  startIndex: number;
  endIndex: number;
  priceTop: number;
  priceBottom: number;
  strength: number; // 0..100
}

export interface DivergenceTag {
  index: number;
  price: number;
  type: 'BULLISH_DIV' | 'BEARISH_DIV';
  indicator: 'RSI' | 'MACD';
  label: string;
}

export interface ConfluenceAnalysis {
  pair: ForexPair;
  timeframe: Timeframe;
  currentPrice: number;
  atr: number;
  confluenceScore: number; // 0..100
  tradeReadinessScore: number; // 0..100
  signal: 'BUY' | 'SELL' | 'WAIT';
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  adaptiveTrend: {
    ema9: number[];
    ema21: number[];
    ema50: number[];
    ema200: number[];
    hma: number[];
    trendDirection: 'UP' | 'DOWN' | 'SIDEWAYS';
    score: number;
  };
  smcLiquidity: {
    zones: OrderBlockZone[];
    nearestDemand: number | null;
    nearestSupply: number | null;
    structureLabel: string;
    score: number;
  };
  momentum: {
    rsi: number[];
    latestRsi: number;
    macdHistogram: number[];
    stochK: number;
    divergences: DivergenceTag[];
    score: number;
  };
  volatilityHeatmap: {
    bbUpper: number[];
    bbLower: number[];
    keltnerUpper: number[];
    keltnerLower: number[];
    isSqueeze: boolean;
    activeSessionLabel: string;
    killzoneActive: boolean;
    volatilityPct: number;
    score: number;
  };
  suggestedEntry: number;
  suggestedSl: number;
  suggestedTp1: number;
  suggestedTp2: number;
  reasoning: string;
}

export interface StrategyScanResult {
  strategyName: StrategyName;
  pair: ForexPair;
  timeframe: Timeframe;
  status: 'ACTIVE SETUP' | 'FORMING' | 'WAIT';
  direction: 'BUY' | 'SELL' | 'NEUTRAL';
  matchScore: number; // 0..100
  historicalWinRate: number; // 0..100
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  takeProfit3: number;
  checklist: { label: string; met: boolean }[];
  summary: string;
}

export interface EquityPoint {
  trade: number;
  median: number;
  optimistic: number;
  conservative: number;
}

export interface ProfitPrediction {
  pair: ForexPair;
  direction: TradeDirection;
  lotSize: number;
  entry: number;
  sl: number;
  tp: number;
  winProbability: number; // 0..100
  riskRewardRatio: number;
  rrWarning: boolean;
  expectedValue: number;
  slLossDollars: number;
  slPips: number;
  tp1Price: number;
  tp1Dollars: number;
  tp1Pips: number;
  tp2Price: number;
  tp2Dollars: number;
  tp2Pips: number;
  tp3Price: number;
  tp3Dollars: number;
  tp3Pips: number;
  equityCurve20Trades: EquityPoint[];
}

export interface TradeSetup {
  pair: ForexPair;
  direction: TradeDirection;
  orderType: OrderType;
  lotSize: number;
  entry: number;
  sl: number;
  tp: number;
  strategyTag: string;
  winProbability: number;
  expectedValue: number;
  riskRewardRatio: number;
  rationale: string;
}

export interface UserProfile {
  uid: string;
  fullName: string;
  email: string;
  experienceLevel: 'Beginner' | 'Pro';
  accountMode: 'Demo Paper Account' | 'Live Broker API Connect';
  defaultRiskPct: number;
}

export interface TradingAccount {
  userId: string;
  accountMode: 'Demo Paper Account' | 'Live Broker API Connect';
  brokerName?: string;
  startingBalance: number;
  balance: number;
  leverage: number;
  activePositionsCount: number;
  closedTradesCount: number;
}

export interface OpenPosition {
  id: string;
  userId: string;
  accountId: string;
  pair: ForexPair;
  direction: TradeDirection;
  orderType: OrderType;
  lotSize: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  status: 'OPEN' | 'PENDING' | 'CLOSED';
  strategyTag?: string;
  winProbability?: number;
  createdAtMs: number;
}

export interface TradeHistoryItem {
  id: string;
  userId: string;
  pair: ForexPair;
  direction: TradeDirection;
  lotSize: number;
  entryPrice: number;
  exitPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  realizedPnl: number;
  pips: number;
  strategyTag?: string;
  closedAtMs: number;
}

export interface StrategyConfig {
  userId: string;
  activeStrategy: StrategyName;
  enabledIndicators: IndicatorId[];
  preferredPair: ForexPair;
  preferredTimeframe: Timeframe;
}

export interface AiChatSession {
  id: string;
  userId: string;
  title: string;
  channelType: ChatChannelType;
  pair: ForexPair;
  updatedAtMs: number;
}

export interface McpToolCallBadge {
  name: string;
  status: 'completed' | 'error';
  summary: string;
}

export interface WebCitationSource {
  url: string;
  title?: string;
}

export interface AiChatMessage {
  id: string;
  userId: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: McpToolCallBadge[];
  tradeSetup?: TradeSetup;
  sources?: WebCitationSource[];
  createdAtMs: number;
}

export type TradingViewSignal = 'BUY' | 'NEUTRAL' | 'SELL';

export type TradingViewRating =
  | 'Strong Buy'
  | 'Buy'
  | 'Neutral'
  | 'Sell'
  | 'Strong Sell';

export interface TradingViewIndicatorRow {
  name: string;
  value: number;
  signal: TradingViewSignal;
}

export interface PivotLevelSet {
  s3: number;
  s2: number;
  s1: number;
  p: number;
  r1: number;
  r2: number;
  r3: number;
}

export interface TradingViewPivotLevels {
  classic: PivotLevelSet;
  fibonacci: PivotLevelSet;
  fibRetracements: {
    r236: number;
    r382: number;
    r500: number;
    r618: number;
    r786: number;
  };
}

export interface TradingViewTechnicalSummary {
  pair: ForexPair;
  symbol: string;
  timeframe: Timeframe;
  price: number;
  overallRating: TradingViewRating;
  overallScore: number; // -1..+1
  oscillators: {
    rating: TradingViewRating;
    buyCount: number;
    neutralCount: number;
    sellCount: number;
    rows: TradingViewIndicatorRow[];
  };
  movingAverages: {
    rating: TradingViewRating;
    buyCount: number;
    neutralCount: number;
    sellCount: number;
    rows: TradingViewIndicatorRow[];
  };
  pivots: TradingViewPivotLevels;
}

export interface TradingViewScreenerRow {
  pair: ForexPair;
  symbol: string;
  bid: number;
  ask: number;
  changePct24h: number;
  atr: number;
  rsi14: number;
  adx14: number;
  oscillatorRating: TradingViewRating;
  maRating: TradingViewRating;
  overallRating: TradingViewRating;
  confluenceScore: number;
}

export interface ExternalMcpServerConfig {
  id: string;
  name: string;
  url: string;
}

export interface ExternalMcpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface PriceAlert {
  id: string;
  pair: ForexPair;
  condition: 'ABOVE' | 'BELOW';
  targetPrice: number;
  note?: string;
  active: boolean;
  triggeredAtMs?: number;
  createdAtMs: number;
}

export type TradingStyle = 'Scalper' | 'Intraday' | 'Swing' | 'News Momentum';
export type RiskAppetite = 'Conservative' | 'Balanced' | 'Aggressive';
export type PreferredSession = 'All Sessions' | 'London' | 'New York' | 'Tokyo';
export type AnalystVerdict = 'STRONG BUY' | 'BUY' | 'WAIT' | 'SELL' | 'STRONG SELL';

export interface AiTraderPreferences {
  tradingStyle: TradingStyle;
  riskAppetite: RiskAppetite;
  preferredSession: PreferredSession;
  baseRiskPct: number;
  experienceLevel: 'Beginner' | 'Pro';
}

export interface AiDynamicRiskResult {
  recommendedRiskPct: number;
  baseRiskPct: number;
  riskMultiplier: number;
  regimeLabel: string;
  riskDollars: number;
  recommendedLots: number;
  slPips: number;
  confluenceAdjustmentPct: number;
  volatilityAdjustmentPct: number;
  streakAdjustmentPct: number;
  kellyCapPct: number;
  rationale: string;
}

export interface AiSuggestedStrategyItem {
  strategyName: StrategyName;
  fitScore: number;
  reason: string;
  direction: 'BUY' | 'SELL' | 'NEUTRAL';
  entry: number;
  sl: number;
  tp: number;
}

export interface AiDecisionAnalystResponse {
  pair: ForexPair;
  timeframe: Timeframe;
  verdict: AnalystVerdict;
  confidenceScore: number;
  recommendedRiskPct: number;
  riskDollars: number;
  recommendedLots: number;
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  personalizedIndicators: IndicatorId[];
  indicatorRationale: string;
  suggestedStrategies: AiSuggestedStrategyItem[];
  decisionThesis: string;
  executionChecklist: string[];
  generatedAtMs: number;
}


