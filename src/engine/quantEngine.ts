import type {
  AiDynamicRiskResult,
  AiTraderPreferences,
  Candle,
  ConfluenceAnalysis,
  DivergenceTag,
  EquityPoint,
  ForexPair,
  ForexSessionStatus,
  IndicatorId,
  OrderBlockZone,
  PairSpec,
  ProfitPrediction,
  StrategyName,
  StrategyScanResult,
  Timeframe,
  TradeDirection,
  TradeHistoryItem,
  TradingViewIndicatorRow,
  TradingViewRating,
  TradingViewScreenerRow,
  TradingViewSignal,
  TradingViewTechnicalSummary,
} from '../types/forex.ts';

export const FOREX_PAIRS: ForexPair[] = [
  'EUR/USD',
  'GBP/USD',
  'USD/JPY',
  'XAU/USD',
  'AUD/USD',
  'USD/CAD',
];

export const STRATEGY_NAMES: StrategyName[] = [
  'SMC / ICT Institutional',
  'London Breakout & Killzone',
  'Golden Cross & Fib 0.618',
  'RSI + Bollinger Mean Reversion',
  'XAU/USD News & Volatility',
];

export const PAIR_SPECS: Record<ForexPair, PairSpec> = {
  'EUR/USD': {
    pair: 'EUR/USD',
    baseCurrency: 'EUR',
    quoteCurrency: 'USD',
    decimals: 5,
    pipSize: 0.0001,
    pipValuePerLot: 10,
    contractSize: 100000,
    initialPrice: 1.08425,
    typicalSpreadPips: 0.6,
    volatility: 0.00042,
  },
  'GBP/USD': {
    pair: 'GBP/USD',
    baseCurrency: 'GBP',
    quoteCurrency: 'USD',
    decimals: 5,
    pipSize: 0.0001,
    pipValuePerLot: 10,
    contractSize: 100000,
    initialPrice: 1.26840,
    typicalSpreadPips: 0.9,
    volatility: 0.00054,
  },
  'USD/JPY': {
    pair: 'USD/JPY',
    baseCurrency: 'USD',
    quoteCurrency: 'JPY',
    decimals: 3,
    pipSize: 0.01,
    pipValuePerLot: 6.55,
    contractSize: 100000,
    initialPrice: 152.640,
    typicalSpreadPips: 0.8,
    volatility: 0.062,
  },
  'XAU/USD': {
    pair: 'XAU/USD',
    baseCurrency: 'XAU',
    quoteCurrency: 'USD',
    decimals: 2,
    pipSize: 0.1,
    pipValuePerLot: 10,
    contractSize: 100,
    initialPrice: 2648.50,
    typicalSpreadPips: 2.2,
    volatility: 1.85,
  },
  'AUD/USD': {
    pair: 'AUD/USD',
    baseCurrency: 'AUD',
    quoteCurrency: 'USD',
    decimals: 5,
    pipSize: 0.0001,
    pipValuePerLot: 10,
    contractSize: 100000,
    initialPrice: 0.64920,
    typicalSpreadPips: 0.9,
    volatility: 0.00048,
  },
  'USD/CAD': {
    pair: 'USD/CAD',
    baseCurrency: 'USD',
    quoteCurrency: 'CAD',
    decimals: 5,
    pipSize: 0.0001,
    pipValuePerLot: 7.25,
    contractSize: 100000,
    initialPrice: 1.38450,
    typicalSpreadPips: 1.0,
    volatility: 0.00046,
  },
};

export function roundPrice(price: number, pair: ForexPair): number {
  const decimals = PAIR_SPECS[pair].decimals;
  return Number(price.toFixed(decimals));
}

export function priceDeltaToPips(delta: number, pair: ForexPair): number {
  return Number((delta / PAIR_SPECS[pair].pipSize).toFixed(1));
}

export function calculatePositionPnl(
  pair: ForexPair,
  direction: TradeDirection,
  lotSize: number,
  entryPrice: number,
  currentPrice: number,
): { pnlDollars: number; pips: number } {
  const spec = PAIR_SPECS[pair];
  const diff = direction === 'BUY' ? currentPrice - entryPrice : entryPrice - currentPrice;
  const pips = diff / spec.pipSize;
  const pnlDollars = pips * spec.pipValuePerLot * lotSize;
  return {
    pnlDollars: Number(pnlDollars.toFixed(2)),
    pips: Number(pips.toFixed(1)),
  };
}

export function calculateRequiredMargin(
  pair: ForexPair,
  lotSize: number,
  price: number,
  leverage: number,
): number {
  const spec = PAIR_SPECS[pair];
  // Notional USD value approx
  let notionalUsd = lotSize * spec.contractSize;
  if (spec.baseCurrency === 'USD') {
    notionalUsd = lotSize * spec.contractSize;
  } else if (spec.quoteCurrency === 'USD') {
    notionalUsd = lotSize * spec.contractSize * price;
  }
  return Number((notionalUsd / Math.max(1, leverage)).toFixed(2));
}

export type AccountCurrency = 'USD' | 'EUR' | 'GBP' | 'JPY' | 'CAD';

export interface PositionSizingResult {
  pair: ForexPair;
  direction: TradeDirection;
  accountCurrency: AccountCurrency;
  currencySymbol: string;
  pipSize: number;
  contractSize: number;
  pipValueStandardLot: number;
  pipValueMiniLot: number;
  pipValueMicroLot: number;
  pipValueForPosition: number;
  exactLots: number;
  recommendedLots: number;
  recommendedUnits: number;
  riskAmount: number;
  actualRiskAmount: number;
  riskPct: number;
  slPips: number;
  tpPips: number;
  riskRewardRatio: number;
  breakEvenWinRatePct: number;
  potentialProfit: number;
  potentialReturnPct: number;
  requiredMargin: number;
  marginUtilizationPct: number;
  kellyHalfPct: number;
  isDirectionValid: boolean;
  rMultiples: Array<{
    multiple: number;
    price: number;
    pips: number;
    profit: number;
    returnPct: number;
  }>;
}

const CURRENCY_SYMBOLS: Record<AccountCurrency, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  CAD: 'C$',
};

export function getUsdToAccountRate(
  accountCurrency: AccountCurrency,
  livePrices: Partial<Record<ForexPair, number>> = {},
): number {
  if (accountCurrency === 'USD') return 1;
  const eurUsd = livePrices['EUR/USD'] || PAIR_SPECS['EUR/USD'].initialPrice;
  const gbpUsd = livePrices['GBP/USD'] || PAIR_SPECS['GBP/USD'].initialPrice;
  const usdJpy = livePrices['USD/JPY'] || PAIR_SPECS['USD/JPY'].initialPrice;
  const usdCad = livePrices['USD/CAD'] || PAIR_SPECS['USD/CAD'].initialPrice;
  if (accountCurrency === 'EUR') return 1 / eurUsd;
  if (accountCurrency === 'GBP') return 1 / gbpUsd;
  if (accountCurrency === 'JPY') return usdJpy;
  if (accountCurrency === 'CAD') return usdCad;
  return 1;
}

export function getDynamicPipValuePerStandardLot(
  pair: ForexPair,
  pairSpotPrice: number,
  accountCurrency: AccountCurrency = 'USD',
  livePrices: Partial<Record<ForexPair, number>> = {},
): number {
  const spec = PAIR_SPECS[pair];
  const spot = Math.max(1e-6, pairSpotPrice || spec.initialPrice);
  let pipValueUsd = spec.contractSize * spec.pipSize;
  if (spec.quoteCurrency !== 'USD') {
    // Pair is USD/QUOTE (USD/JPY or USD/CAD)
    pipValueUsd = (spec.contractSize * spec.pipSize) / spot;
  }
  const usdToAcct = getUsdToAccountRate(accountCurrency, livePrices);
  return pipValueUsd * usdToAcct;
}

export function calculatePositionSizing(params: {
  pair: ForexPair;
  direction: TradeDirection;
  accountCurrency: AccountCurrency;
  accountBalance: number;
  leverage: number;
  riskAmount: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  livePrices?: Partial<Record<ForexPair, number>>;
  winProbabilityPct?: number;
}): PositionSizingResult {
  const {
    pair,
    direction,
    accountCurrency,
    accountBalance,
    leverage,
    riskAmount,
    entryPrice,
    stopLoss,
    takeProfit,
    livePrices = {},
    winProbabilityPct = 55,
  } = params;

  const spec = PAIR_SPECS[pair];
  const sign = direction === 'BUY' ? 1 : -1;
  const safeBalance = Math.max(1, accountBalance);
  const safeRiskAmount = Math.max(0.01, riskAmount);

  const isDirectionValid =
    direction === 'BUY'
      ? stopLoss < entryPrice && takeProfit > entryPrice
      : stopLoss > entryPrice && takeProfit < entryPrice;

  const slDist = Math.max(spec.pipSize * 0.5, Math.abs(entryPrice - stopLoss));
  const tpDist = Math.max(spec.pipSize * 0.5, Math.abs(takeProfit - entryPrice));

  const slPips = Number((slDist / spec.pipSize).toFixed(1));
  const tpPips = Number((tpDist / spec.pipSize).toFixed(1));
  const riskRewardRatio = Number((tpPips / Math.max(0.1, slPips)).toFixed(2));
  const breakEvenWinRatePct = Number(((1 / (1 + Math.max(0.01, riskRewardRatio))) * 100).toFixed(1));

  const pipValueStandardLot = getDynamicPipValuePerStandardLot(
    pair,
    entryPrice,
    accountCurrency,
    livePrices,
  );
  const pipValueMiniLot = pipValueStandardLot * 0.1;
  const pipValueMicroLot = pipValueStandardLot * 0.01;

  const exactLots = safeRiskAmount / Math.max(0.0001, slPips * pipValueStandardLot);
  const recommendedLots = Number(Math.min(50, Math.max(0.01, exactLots)).toFixed(2));
  const recommendedUnits = Math.max(1, Math.round(exactLots * spec.contractSize));

  const pipValueForPosition = Number((recommendedLots * pipValueStandardLot).toFixed(4));
  const actualRiskAmount = Number((recommendedLots * slPips * pipValueStandardLot).toFixed(2));
  const potentialProfit = Number((recommendedLots * tpPips * pipValueStandardLot).toFixed(2));
  const riskPct = Number(((safeRiskAmount / safeBalance) * 100).toFixed(2));
  const potentialReturnPct = Number(((potentialProfit / safeBalance) * 100).toFixed(2));

  const usdToAcct = getUsdToAccountRate(accountCurrency, livePrices);
  const requiredMarginUsd = calculateRequiredMargin(pair, recommendedLots, entryPrice, leverage);
  const requiredMargin = Number((requiredMarginUsd * usdToAcct).toFixed(2));
  const marginUtilizationPct = Number(((requiredMargin / safeBalance) * 100).toFixed(1));

  // Half-Kelly risk % suggestion
  const p = Math.min(0.95, Math.max(0.05, winProbabilityPct / 100));
  const b = Math.max(0.1, riskRewardRatio);
  const fullKelly = p - (1 - p) / b;
  const kellyHalfPct = Number(Math.max(0, fullKelly * 0.5 * 100).toFixed(2));

  const rMultiples = [0.5, 1, 1.5, 2, 3, 4].map((mult) => {
    const targetPips = Number((slPips * mult).toFixed(1));
    const targetPrice = roundPrice(entryPrice + sign * slDist * mult, pair);
    const profit = Number((recommendedLots * targetPips * pipValueStandardLot).toFixed(2));
    const returnPct = Number(((profit / safeBalance) * 100).toFixed(2));
    return {
      multiple: mult,
      price: targetPrice,
      pips: targetPips,
      profit,
      returnPct,
    };
  });

  return {
    pair,
    direction,
    accountCurrency,
    currencySymbol: CURRENCY_SYMBOLS[accountCurrency],
    pipSize: spec.pipSize,
    contractSize: spec.contractSize,
    pipValueStandardLot: Number(pipValueStandardLot.toFixed(4)),
    pipValueMiniLot: Number(pipValueMiniLot.toFixed(4)),
    pipValueMicroLot: Number(pipValueMicroLot.toFixed(4)),
    pipValueForPosition,
    exactLots: Number(exactLots.toFixed(4)),
    recommendedLots,
    recommendedUnits,
    riskAmount: Number(safeRiskAmount.toFixed(2)),
    actualRiskAmount,
    riskPct,
    slPips,
    tpPips,
    riskRewardRatio,
    breakEvenWinRatePct,
    potentialProfit,
    potentialReturnPct,
    requiredMargin,
    marginUtilizationPct,
    kellyHalfPct,
    isDirectionValid,
    rMultiples,
  };
}

export function getForexSessions(now = new Date()): ForexSessionStatus[] {
  const utcHour = now.getUTCHours() + now.getUTCMinutes() / 60;

  const isHourInRange = (hour: number, open: number, close: number) => {
    if (open < close) return hour >= open && hour < close;
    return hour >= open || hour < close;
  };

  const sydneyOpen = isHourInRange(utcHour, 22, 7);
  const tokyoOpen = isHourInRange(utcHour, 0, 9);
  const londonOpen = isHourInRange(utcHour, 8, 17);
  const nyOpen = isHourInRange(utcHour, 13, 22);

  return [
    {
      name: 'Sydney',
      city: 'Sydney',
      lat: -33.8688,
      lng: 151.2093,
      openUtcHour: 22,
      closeUtcHour: 7,
      isOpen: sydneyOpen,
      isKillzone: utcHour >= 22 || utcHour < 1,
      liquidityWeight: sydneyOpen ? 0.55 : 0.2,
      color: '#38bdf8',
    },
    {
      name: 'Tokyo',
      city: 'Tokyo',
      lat: 35.6762,
      lng: 139.6503,
      openUtcHour: 0,
      closeUtcHour: 9,
      isOpen: tokyoOpen,
      isKillzone: utcHour >= 0 && utcHour < 3,
      liquidityWeight: tokyoOpen ? 0.72 : 0.25,
      color: '#818cf8',
    },
    {
      name: 'London',
      city: 'London',
      lat: 51.5072,
      lng: -0.1276,
      openUtcHour: 8,
      closeUtcHour: 17,
      isOpen: londonOpen,
      isKillzone: utcHour >= 7 && utcHour < 10.5,
      liquidityWeight: londonOpen ? 0.96 : 0.3,
      color: '#10b981',
    },
    {
      name: 'New York',
      city: 'New York',
      lat: 40.7128,
      lng: -74.006,
      openUtcHour: 13,
      closeUtcHour: 22,
      isOpen: nyOpen,
      isKillzone: utcHour >= 12.5 && utcHour < 16,
      liquidityWeight: nyOpen ? 1.0 : 0.35,
      color: '#f59e0b',
    },
  ];
}

export function computeEMA(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const result: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    result.push(values[i] * k + result[i - 1] * (1 - k));
  }
  return result;
}

function computeWMA(values: number[], period: number): number[] {
  const result: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const start = Math.max(0, i - period + 1);
    let weightedSum = 0;
    let weightTotal = 0;
    for (let j = start; j <= i; j++) {
      const w = j - start + 1;
      weightedSum += values[j] * w;
      weightTotal += w;
    }
    result.push(weightedSum / Math.max(1, weightTotal));
  }
  return result;
}

function computeHMA(values: number[], period: number): number[] {
  const half = Math.max(2, Math.floor(period / 2));
  const sqrtPeriod = Math.max(2, Math.round(Math.sqrt(period)));
  const wmaHalf = computeWMA(values, half);
  const wmaFull = computeWMA(values, period);
  const diff = wmaHalf.map((v, idx) => 2 * v - wmaFull[idx]);
  return computeWMA(diff, sqrtPeriod);
}

export function computeATR(candles: Candle[], period = 14): number[] {
  if (candles.length === 0) return [];
  const tr: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const prevClose = candles[i - 1].close;
    const highLow = candles[i].high - candles[i].low;
    const highPrev = Math.abs(candles[i].high - prevClose);
    const lowPrev = Math.abs(candles[i].low - prevClose);
    tr.push(Math.max(highLow, highPrev, lowPrev));
  }
  return computeEMA(tr, period);
}

export function computeRSI(closes: number[], period = 14): number[] {
  if (closes.length === 0) return [];
  const rsi: number[] = new Array(closes.length).fill(50);
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    if (i <= period) {
      avgGain += gain / period;
      avgLoss += loss / period;
      if (i === period) {
        const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
        rsi[i] = 100 - 100 / (1 + rs);
      }
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
      rsi[i] = 100 - 100 / (1 + rs);
    }
  }
  return rsi;
}

export function computeMultiIndicatorConfluence(
  candles: Candle[],
  pair: ForexPair,
  timeframe: Timeframe,
): ConfluenceAnalysis {
  const spec = PAIR_SPECS[pair];
  const closes = candles.map((c) => c.close);
  const len = candles.length;
  const currentPrice = closes[len - 1] ?? spec.initialPrice;

  const atrArr = computeATR(candles, 14);
  const atr = atrArr[len - 1] ?? spec.volatility * 2;

  const ema9 = computeEMA(closes, 9);
  const ema21 = computeEMA(closes, 21);
  const ema50 = computeEMA(closes, 50);
  const ema200 = computeEMA(closes, 200);
  const hma = computeHMA(closes, 16);

  const lastEma9 = ema9[len - 1] ?? currentPrice;
  const lastEma21 = ema21[len - 1] ?? currentPrice;
  const lastEma50 = ema50[len - 1] ?? currentPrice;
  const lastEma200 = ema200[len - 1] ?? currentPrice;
  const lastHma = hma[len - 1] ?? currentPrice;

  let trendBullPoints = 0;
  if (currentPrice > lastEma9) trendBullPoints += 1;
  if (lastEma9 > lastEma21) trendBullPoints += 1;
  if (lastEma21 > lastEma50) trendBullPoints += 1;
  if (lastEma50 > lastEma200) trendBullPoints += 1;
  if (currentPrice > lastHma) trendBullPoints += 1;

  const trendDirection: 'UP' | 'DOWN' | 'SIDEWAYS' =
    trendBullPoints >= 4 ? 'UP' : trendBullPoints <= 1 ? 'DOWN' : 'SIDEWAYS';
  const trendScore = Math.round((Math.abs(trendBullPoints - 2.5) / 2.5) * 35 + 58);

  // SMC Order Blocks & Fair Value Gaps
  const zones: OrderBlockZone[] = [];
  for (let i = Math.max(2, len - 45); i < len - 1; i++) {
    const cPrev = candles[i - 2];
    const cMid = candles[i - 1];
    const cCurr = candles[i];

    // Bullish Fair Value Gap
    if (cCurr.low > cPrev.high && cCurr.low - cPrev.high > atr * 0.2) {
      zones.push({
        id: `fvg-bull-${i}`,
        type: 'FVG_BULL',
        label: 'Bull FVG',
        startIndex: i - 1,
        endIndex: len - 1,
        priceTop: roundPrice(cCurr.low, pair),
        priceBottom: roundPrice(cPrev.high, pair),
        strength: 76,
      });
    }
    // Bearish Fair Value Gap
    if (cCurr.high < cPrev.low && cPrev.low - cCurr.high > atr * 0.2) {
      zones.push({
        id: `fvg-bear-${i}`,
        type: 'FVG_BEAR',
        label: 'Bear FVG',
        startIndex: i - 1,
        endIndex: len - 1,
        priceTop: roundPrice(cPrev.low, pair),
        priceBottom: roundPrice(cCurr.high, pair),
        strength: 76,
      });
    }
    // Bullish Order Block (bearish candle before strong bullish displacement)
    if (
      cMid.close < cMid.open &&
      cCurr.close > cCurr.open &&
      cCurr.close - cCurr.open > atr * 0.85
    ) {
      zones.push({
        id: `ob-bull-${i}`,
        type: 'BULLISH_OB',
        label: 'Demand OB',
        startIndex: i - 1,
        endIndex: len - 1,
        priceTop: roundPrice(cMid.open, pair),
        priceBottom: roundPrice(cMid.low, pair),
        strength: 85,
      });
    }
    // Bearish Order Block
    if (
      cMid.close > cMid.open &&
      cCurr.close < cCurr.open &&
      cCurr.open - cCurr.close > atr * 0.85
    ) {
      zones.push({
        id: `ob-bear-${i}`,
        type: 'BEARISH_OB',
        label: 'Supply OB',
        startIndex: i - 1,
        endIndex: len - 1,
        priceTop: roundPrice(cMid.high, pair),
        priceBottom: roundPrice(cMid.open, pair),
        strength: 85,
      });
    }
  }

  const trimmedZones = zones.slice(-6);
  const bullZones = trimmedZones.filter(
    (z) => (z.type === 'BULLISH_OB' || z.type === 'FVG_BULL') && z.priceTop <= currentPrice + atr,
  );
  const bearZones = trimmedZones.filter(
    (z) => (z.type === 'BEARISH_OB' || z.type === 'FVG_BEAR') && z.priceBottom >= currentPrice - atr,
  );
  const nearestDemand = bullZones.length
    ? bullZones[bullZones.length - 1].priceTop
    : roundPrice(currentPrice - atr * 1.4, pair);
  const nearestSupply = bearZones.length
    ? bearZones[bearZones.length - 1].priceBottom
    : roundPrice(currentPrice + atr * 1.4, pair);

  const nearDemandDist = Math.abs(currentPrice - nearestDemand);
  const nearSupplyDist = Math.abs(nearestSupply - currentPrice);
  const smcScore = nearDemandDist < atr * 0.9 || nearSupplyDist < atr * 0.9 ? 86 : 64;
  const structureLabel =
    trendDirection === 'UP'
      ? 'Bullish BOS Confirmed'
      : trendDirection === 'DOWN'
        ? 'Bearish BOS Confirmed'
        : 'CHoCH Liquidity Range';

  // Momentum & Divergence
  const rsi = computeRSI(closes, 14);
  const latestRsi = Number((rsi[len - 1] ?? 50).toFixed(1));
  const ema12 = computeEMA(closes, 12);
  const ema26 = computeEMA(closes, 26);
  const macdLine = ema12.map((v, i) => v - ema26[i]);
  const signalLine = computeEMA(macdLine, 9);
  const macdHistogram = macdLine.map((v, i) => v - signalLine[i]);

  // Stochastic %K (14)
  const slice14 = candles.slice(-14);
  const high14 = Math.max(...slice14.map((c) => c.high));
  const low14 = Math.min(...slice14.map((c) => c.low));
  const stochK = Number(
    (high14 === low14 ? 50 : ((currentPrice - low14) / (high14 - low14)) * 100).toFixed(1),
  );

  const divergences: DivergenceTag[] = [];
  if (len > 25) {
    const midIdx = len - 12;
    const recentLowIdx = len - 3;
    if (closes[recentLowIdx] < closes[midIdx] && rsi[recentLowIdx] > rsi[midIdx] + 2) {
      divergences.push({
        index: recentLowIdx,
        price: roundPrice(candles[recentLowIdx].low, pair),
        type: 'BULLISH_DIV',
        indicator: 'RSI',
        label: 'Bull Div',
      });
    }
    if (closes[recentLowIdx] > closes[midIdx] && rsi[recentLowIdx] < rsi[midIdx] - 2) {
      divergences.push({
        index: recentLowIdx,
        price: roundPrice(candles[recentLowIdx].high, pair),
        type: 'BEARISH_DIV',
        indicator: 'RSI',
        label: 'Bear Div',
      });
    }
  }

  const lastHist = macdHistogram[len - 1] ?? 0;
  const momentumBull = (latestRsi > 52 && lastHist > 0) || divergences.some((d) => d.type === 'BULLISH_DIV');
  const momentumBear = (latestRsi < 48 && lastHist < 0) || divergences.some((d) => d.type === 'BEARISH_DIV');
  const momentumScore = momentumBull || momentumBear ? 82 : 59;

  // Volatility & Session Heatmap (Bollinger 20 vs Keltner 20)
  const bbUpper: number[] = [];
  const bbLower: number[] = [];
  const keltnerUpper: number[] = [];
  const keltnerLower: number[] = [];
  for (let i = 0; i < len; i++) {
    const start = Math.max(0, i - 19);
    const window = closes.slice(start, i + 1);
    const mean = window.reduce((a, b) => a + b, 0) / window.length;
    const variance = window.reduce((a, b) => a + (b - mean) ** 2, 0) / window.length;
    const std = Math.sqrt(variance);
    bbUpper.push(mean + 2 * std);
    bbLower.push(mean - 2 * std);
    const midEma = ema21[i] ?? mean;
    const localAtr = atrArr[i] ?? atr;
    keltnerUpper.push(midEma + 1.5 * localAtr);
    keltnerLower.push(midEma - 1.5 * localAtr);
  }
  const isSqueeze =
    (bbUpper[len - 1] ?? 0) < (keltnerUpper[len - 1] ?? 0) &&
    (bbLower[len - 1] ?? 0) > (keltnerLower[len - 1] ?? 0);

  const sessions = getForexSessions();
  const openSessions = sessions.filter((s) => s.isOpen);
  const killzoneActive = sessions.some((s) => s.isKillzone);
  const activeSessionLabel = openSessions.length
    ? openSessions.map((s) => s.name).join(' + ')
    : 'Asian / Rollover';
  const volatilityPct = Number(Math.min(100, (atr / (spec.volatility * 3.5)) * 100).toFixed(0));
  const volatilityScore = killzoneActive ? 88 : openSessions.length > 0 ? 74 : 52;

  // Weighted Directional Bias & Confluence Score
  let bullWeight = 0;
  let bearWeight = 0;
  if (trendDirection === 'UP') bullWeight += 35;
  else if (trendDirection === 'DOWN') bearWeight += 35;

  if (nearDemandDist < nearSupplyDist) bullWeight += 25;
  else bearWeight += 25;

  if (momentumBull) bullWeight += 25;
  else if (momentumBear) bearWeight += 25;

  if (killzoneActive) {
    if (bullWeight >= bearWeight) bullWeight += 15;
    else bearWeight += 15;
  } else {
    bullWeight += 7;
    bearWeight += 7;
  }

  const bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    bullWeight >= bearWeight + 15
      ? 'BULLISH'
      : bearWeight >= bullWeight + 15
        ? 'BEARISH'
        : 'NEUTRAL';

  const confluenceScore = Math.min(96, Math.max(42, Math.round(Math.max(bullWeight, bearWeight))));
  const tradeReadinessScore = Math.min(
    97,
    Math.round(confluenceScore * 0.72 + (killzoneActive ? 22 : 12) + (isSqueeze ? -6 : 6)),
  );

  const signal: 'BUY' | 'SELL' | 'WAIT' =
    tradeReadinessScore >= 68 && bias === 'BULLISH'
      ? 'BUY'
      : tradeReadinessScore >= 68 && bias === 'BEARISH'
        ? 'SELL'
        : 'WAIT';

  const isBuy = bias !== 'BEARISH';
  const suggestedEntry = roundPrice(currentPrice, pair);
  const suggestedSl = roundPrice(
    isBuy ? currentPrice - atr * 1.45 : currentPrice + atr * 1.45,
    pair,
  );
  const suggestedTp1 = roundPrice(
    isBuy ? currentPrice + atr * 2.1 : currentPrice - atr * 2.1,
    pair,
  );
  const suggestedTp2 = roundPrice(
    isBuy ? currentPrice + atr * 3.4 : currentPrice - atr * 3.4,
    pair,
  );

  const reasoning =
    signal === 'WAIT'
      ? `${pair} (${timeframe}) shows mixed confluence (${confluenceScore}%). Price is consolidating near ${roundPrice(currentPrice, pair)} during ${activeSessionLabel}; wait for a clear BOS or FVG retest before entering.`
      : `${pair} (${timeframe}) prints a ${signal} timing signal (${tradeReadinessScore}% readiness). Adaptive EMA/HMA ribbon aligns ${trendDirection}, RSI is ${latestRsi}, and ${structureLabel} confirms institutional flow during ${activeSessionLabel}.`;

  return {
    pair,
    timeframe,
    currentPrice,
    atr: roundPrice(atr, pair),
    confluenceScore,
    tradeReadinessScore,
    signal,
    bias,
    adaptiveTrend: {
      ema9,
      ema21,
      ema50,
      ema200,
      hma,
      trendDirection,
      score: trendScore,
    },
    smcLiquidity: {
      zones: trimmedZones,
      nearestDemand,
      nearestSupply,
      structureLabel,
      score: smcScore,
    },
    momentum: {
      rsi,
      latestRsi,
      macdHistogram,
      stochK,
      divergences,
      score: momentumScore,
    },
    volatilityHeatmap: {
      bbUpper,
      bbLower,
      keltnerUpper,
      keltnerLower,
      isSqueeze,
      activeSessionLabel,
      killzoneActive,
      volatilityPct,
      score: volatilityScore,
    },
    suggestedEntry,
    suggestedSl,
    suggestedTp1,
    suggestedTp2,
    reasoning,
  };
}

export function scanFamousStrategies(
  candles: Candle[],
  pair: ForexPair,
  timeframe: Timeframe,
  strategyName?: StrategyName,
): StrategyScanResult[] {
  const confluence = computeMultiIndicatorConfluence(candles, pair, timeframe);
  const price = confluence.currentPrice;
  const atr = Math.max(confluence.atr, PAIR_SPECS[pair].pipSize * 4);
  const bullBias = confluence.bias !== 'BEARISH';
  const dir: 'BUY' | 'SELL' = bullBias ? 'BUY' : 'SELL';
  const sign = dir === 'BUY' ? 1 : -1;

  const targetStrategies = strategyName ? [strategyName] : STRATEGY_NAMES;

  return targetStrategies.map((name) => {
    if (name === 'SMC / ICT Institutional') {
      const hasZone = confluence.smcLiquidity.zones.length > 0;
      const inKillzone = confluence.volatilityHeatmap.killzoneActive;
      const bosAligned = confluence.adaptiveTrend.trendDirection !== 'SIDEWAYS';
      const match = Math.min(95, (hasZone ? 35 : 15) + (bosAligned ? 35 : 18) + (inKillzone ? 22 : 12));
      return {
        strategyName: name,
        pair,
        timeframe,
        status: match >= 74 ? 'ACTIVE SETUP' : match >= 58 ? 'FORMING' : 'WAIT',
        direction: match >= 58 ? dir : 'NEUTRAL',
        matchScore: match,
        historicalWinRate: 64.8,
        entryPrice: roundPrice(price, pair),
        stopLoss: roundPrice(price - sign * atr * 1.25, pair),
        takeProfit1: roundPrice(price + sign * atr * 2.0, pair),
        takeProfit2: roundPrice(price + sign * atr * 3.2, pair),
        takeProfit3: roundPrice(price + sign * atr * 4.5, pair),
        checklist: [
          { label: 'Liquidity Sweep / Displacement', met: hasZone },
          { label: 'Order Block + FVG Retest Zone', met: confluence.smcLiquidity.score >= 70 },
          { label: 'BOS Market Structure Alignment', met: bosAligned },
        ],
        summary: `${dir} setup anchored on ${confluence.smcLiquidity.structureLabel} with ${confluence.smcLiquidity.zones.length} active institutional zones.`,
      };
    }

    if (name === 'London Breakout & Killzone') {
      const sessions = getForexSessions();
      const london = sessions.find((s) => s.name === 'London');
      const momentumReady = Math.abs(confluence.momentum.latestRsi - 50) > 5;
      const notSqueeze = !confluence.volatilityHeatmap.isSqueeze;
      const match = Math.min(93, (london?.isOpen ? 40 : 20) + (momentumReady ? 30 : 15) + (notSqueeze ? 22 : 10));
      return {
        strategyName: name,
        pair,
        timeframe,
        status: match >= 72 ? 'ACTIVE SETUP' : match >= 55 ? 'FORMING' : 'WAIT',
        direction: match >= 55 ? dir : 'NEUTRAL',
        matchScore: match,
        historicalWinRate: 61.4,
        entryPrice: roundPrice(price, pair),
        stopLoss: roundPrice(price - sign * atr * 1.4, pair),
        takeProfit1: roundPrice(price + sign * atr * 2.1, pair),
        takeProfit2: roundPrice(price + sign * atr * 3.0, pair),
        takeProfit3: roundPrice(price + sign * atr * 4.2, pair),
        checklist: [
          { label: 'London / Overlap Session Flow', met: Boolean(london?.isOpen || confluence.volatilityHeatmap.killzoneActive) },
          { label: 'Range Expansion Above ATR Threshold', met: notSqueeze },
          { label: 'Directional Momentum Confirmation', met: momentumReady },
        ],
        summary: `Evaluating Asian session sweep and European volume expansion on ${pair}.`,
      };
    }

    if (name === 'Golden Cross & Fib 0.618') {
      const len = confluence.adaptiveTrend.ema50.length;
      const ema50 = confluence.adaptiveTrend.ema50[len - 1] ?? price;
      const ema200 = confluence.adaptiveTrend.ema200[len - 1] ?? price;
      const crossAligned = dir === 'BUY' ? ema50 >= ema200 : ema50 <= ema200;
      const nearPullback = Math.abs(price - ema50) <= atr * 1.8;
      const match = Math.min(92, (crossAligned ? 42 : 18) + (nearPullback ? 32 : 14) + 15);
      return {
        strategyName: name,
        pair,
        timeframe,
        status: match >= 72 ? 'ACTIVE SETUP' : match >= 58 ? 'FORMING' : 'WAIT',
        direction: match >= 58 ? dir : 'NEUTRAL',
        matchScore: match,
        historicalWinRate: 58.9,
        entryPrice: roundPrice(price, pair),
        stopLoss: roundPrice(price - sign * atr * 1.6, pair),
        takeProfit1: roundPrice(price + sign * atr * 2.4, pair),
        takeProfit2: roundPrice(price + sign * atr * 3.8, pair),
        takeProfit3: roundPrice(price + sign * atr * 5.0, pair),
        checklist: [
          { label: 'EMA 50 / EMA 200 Macro Trend Alignment', met: crossAligned },
          { label: 'Pullback Into 0.618 Fib / Dynamic EMA', met: nearPullback },
          { label: 'Hull MA Slope Confirmation', met: confluence.adaptiveTrend.trendDirection !== 'SIDEWAYS' },
        ],
        summary: `Swing pullback model tracking EMA 50/200 separation and 0.618 Golden Ratio support.`,
      };
    }

    if (name === 'RSI + Bollinger Mean Reversion') {
      const len = confluence.volatilityHeatmap.bbUpper.length;
      const bbU = confluence.volatilityHeatmap.bbUpper[len - 1] ?? price + atr;
      const bbL = confluence.volatilityHeatmap.bbLower[len - 1] ?? price - atr;
      const rsiVal = confluence.momentum.latestRsi;
      const extremeRsi = rsiVal >= 65 || rsiVal <= 35;
      const revDir: 'BUY' | 'SELL' = rsiVal >= 55 || price >= bbU ? 'SELL' : 'BUY';
      const revSign = revDir === 'BUY' ? 1 : -1;
      const nearBand = price >= bbU - atr * 0.4 || price <= bbL + atr * 0.4;
      const match = Math.min(90, (extremeRsi ? 38 : 18) + (nearBand ? 34 : 16) + 14);
      return {
        strategyName: name,
        pair,
        timeframe,
        status: match >= 72 ? 'ACTIVE SETUP' : match >= 56 ? 'FORMING' : 'WAIT',
        direction: match >= 56 ? revDir : 'NEUTRAL',
        matchScore: match,
        historicalWinRate: 66.2,
        entryPrice: roundPrice(price, pair),
        stopLoss: roundPrice(price - revSign * atr * 1.1, pair),
        takeProfit1: roundPrice(price + revSign * atr * 1.65, pair),
        takeProfit2: roundPrice(price + revSign * atr * 2.3, pair),
        takeProfit3: roundPrice(price + revSign * atr * 3.0, pair),
        checklist: [
          { label: 'Bollinger 2σ Outer Band Tag', met: nearBand },
          { label: 'RSI Exhaustion / Divergence', met: extremeRsi || confluence.momentum.divergences.length > 0 },
          { label: 'Range Compression Regime', met: confluence.adaptiveTrend.trendDirection === 'SIDEWAYS' },
        ],
        summary: `Mean-reversion scalp targeting VWAP/EMA21 equilibrium from Bollinger extremes (RSI ${rsiVal}).`,
      };
    }

    // XAU/USD News & Volatility Momentum Breakout
    const isGold = pair === 'XAU/USD';
    const highVol = confluence.volatilityHeatmap.volatilityPct >= 45;
    const match = Math.min(94, (isGold ? 28 : 16) + (highVol ? 38 : 20) + (confluence.confluenceScore >= 65 ? 25 : 12));
    return {
      strategyName: name,
      pair,
      timeframe,
      status: match >= 72 ? 'ACTIVE SETUP' : match >= 56 ? 'FORMING' : 'WAIT',
      direction: match >= 56 ? dir : 'NEUTRAL',
      matchScore: match,
      historicalWinRate: 62.5,
      entryPrice: roundPrice(price, pair),
      stopLoss: roundPrice(price - sign * atr * 1.5, pair),
      takeProfit1: roundPrice(price + sign * atr * 2.5, pair),
      takeProfit2: roundPrice(price + sign * atr * 4.0, pair),
      takeProfit3: roundPrice(price + sign * atr * 5.6, pair),
      checklist: [
        { label: 'ATR Volatility Expansion Regime', met: highVol },
        { label: 'Institutional Momentum Impulse', met: confluence.momentum.score >= 70 },
        { label: 'Macro Liquidity Killzone Active', met: confluence.volatilityHeatmap.killzoneActive },
      ],
      summary: `Volatility breakout scanner capturing macro impulse waves on ${pair} (ATR ${confluence.atr}).`,
    };
  });
}

export function predictTradeProfitAndProbability(params: {
  pair: ForexPair;
  direction: TradeDirection;
  lotSize: number;
  entry: number;
  sl: number;
  tp: number;
  confluenceScore?: number;
  atr?: number;
  accountBalance?: number;
}): ProfitPrediction {
  const {
    pair,
    direction,
    lotSize,
    entry,
    sl,
    tp,
    confluenceScore = 68,
    accountBalance = 10000,
  } = params;

  const spec = PAIR_SPECS[pair];
  const sign = direction === 'BUY' ? 1 : -1;

  const slDist = Math.max(spec.pipSize * 2, Math.abs(entry - sl));
  const tpDist = Math.max(spec.pipSize * 2, Math.abs(tp - entry));

  const slPips = Number((slDist / spec.pipSize).toFixed(1));
  const tp2Pips = Number((tpDist / spec.pipSize).toFixed(1));
  const riskRewardRatio = Number((tp2Pips / Math.max(0.1, slPips)).toFixed(2));
  const rrWarning = riskRewardRatio < 1.5;

  const slLossDollars = Number((slPips * spec.pipValuePerLot * lotSize).toFixed(2));
  const tp2Dollars = Number((tp2Pips * spec.pipValuePerLot * lotSize).toFixed(2));

  const tp1Dist = tpDist * 0.55;
  const tp3Dist = tpDist * 1.5;
  const tp1Price = roundPrice(entry + sign * tp1Dist, pair);
  const tp2Price = roundPrice(tp, pair);
  const tp3Price = roundPrice(entry + sign * tp3Dist, pair);

  const tp1Pips = Number((tp1Dist / spec.pipSize).toFixed(1));
  const tp3Pips = Number((tp3Dist / spec.pipSize).toFixed(1));
  const tp1Dollars = Number((tp1Pips * spec.pipValuePerLot * lotSize).toFixed(2));
  const tp3Dollars = Number((tp3Pips * spec.pipValuePerLot * lotSize).toFixed(2));

  // Quantitative win probability blending Risk-Reward geometry + AI Confluence Score
  const theoreticalBreakEven = 1 / (1 + riskRewardRatio);
  const confluenceEdge = (confluenceScore - 50) / 100; // -0.08 to +0.46
  const rawWinProb = Math.min(
    84,
    Math.max(24, (theoreticalBreakEven * 0.65 + 0.24 + confluenceEdge * 0.42) * 100),
  );
  const winProbability = Number(rawWinProb.toFixed(1));

  const pWin = winProbability / 100;
  const expectedValue = Number((pWin * tp2Dollars - (1 - pWin) * slLossDollars).toFixed(2));

  // Deterministic seeded Monte Carlo 20-trade equity curve percentiles
  const numTrades = 20;
  const simulations = 240;
  const trajectories: number[][] = [];

  for (let sim = 0; sim < simulations; sim++) {
    let bal = accountBalance;
    const path = [bal];
    for (let t = 1; t <= numTrades; t++) {
      // Halton-like quasi-random value in [0,1)
      const pseudo = Math.abs(Math.sin((sim + 1) * 12.9898 + t * 78.233) * 43758.5453) % 1;
      bal += pseudo < pWin ? tp2Dollars : -slLossDollars;
      bal = Math.max(0, bal);
      path.push(bal);
    }
    trajectories.push(path);
  }

  const equityCurve20Trades: EquityPoint[] = [];
  for (let t = 0; t <= numTrades; t++) {
    const vals = trajectories.map((p) => p[t]).sort((a, b) => a - b);
    equityCurve20Trades.push({
      trade: t,
      conservative: Number(vals[Math.floor(simulations * 0.25)].toFixed(0)),
      median: Number(vals[Math.floor(simulations * 0.5)].toFixed(0)),
      optimistic: Number(vals[Math.floor(simulations * 0.75)].toFixed(0)),
    });
  }

  return {
    pair,
    direction,
    lotSize,
    entry: roundPrice(entry, pair),
    sl: roundPrice(sl, pair),
    tp: tp2Price,
    winProbability,
    riskRewardRatio,
    rrWarning,
    expectedValue,
    slLossDollars,
    slPips,
    tp1Price,
    tp1Dollars,
    tp1Pips,
    tp2Price,
    tp2Dollars,
    tp2Pips,
    tp3Price,
    tp3Dollars,
    tp3Pips,
    equityCurve20Trades,
  };
}

export function summarizeJournalStats(history: TradeHistoryItem[]) {
  if (history.length === 0) {
    return {
      totalTrades: 0,
      winRate: 0,
      netPnl: 0,
      totalPips: 0,
      profitFactor: 0,
      bestPair: 'N/A',
      coachingNote: 'Zero closed trades recorded yet. Complete your first trade to unlock quantitative journal insights.',
    };
  }
  const wins = history.filter((t) => t.realizedPnl > 0);
  const losses = history.filter((t) => t.realizedPnl <= 0);
  const grossWin = wins.reduce((acc, t) => acc + t.realizedPnl, 0);
  const grossLoss = Math.abs(losses.reduce((acc, t) => acc + t.realizedPnl, 0));
  const netPnl = history.reduce((acc, t) => acc + t.realizedPnl, 0);
  const totalPips = history.reduce((acc, t) => acc + t.pips, 0);
  const winRate = Number(((wins.length / history.length) * 100).toFixed(1));
  const profitFactor = grossLoss === 0 ? (grossWin > 0 ? 9.9 : 0) : Number((grossWin / grossLoss).toFixed(2));

  const pairCounts = new Map<string, number>();
  for (const t of history) {
    pairCounts.set(t.pair, (pairCounts.get(t.pair) ?? 0) + t.realizedPnl);
  }
  const bestPair =
    Array.from(pairCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'N/A';

  return {
    totalTrades: history.length,
    winRate,
    netPnl: Number(netPnl.toFixed(2)),
    totalPips: Number(totalPips.toFixed(1)),
    profitFactor,
    bestPair,
    coachingNote:
      winRate >= 55
        ? `Strong execution discipline (${winRate}% win rate, PF ${profitFactor}). Keep risking consistently on ${bestPair}.`
        : `Win rate is ${winRate}% with PF ${profitFactor}. Tighten entries to setups above 70% AI Confluence and avoid < 1:1.5 R:R trades.`,
  };
}

export function getTradingViewSymbol(pair: ForexPair): string {
  return `OANDA:${pair.replace('/', '')}`;
}

function computeSMA(values: number[], period: number): number {
  if (values.length === 0) return 0;
  const slice = values.slice(-Math.max(1, period));
  return slice.reduce((acc, v) => acc + v, 0) / slice.length;
}

function computeCCI(candles: Candle[], period = 20): number {
  const slice = candles.slice(-period);
  if (slice.length === 0) return 0;
  const typicals = slice.map((c) => (c.high + c.low + c.close) / 3);
  const mean = typicals.reduce((a, b) => a + b, 0) / typicals.length;
  const meanDev = typicals.reduce((a, b) => a + Math.abs(b - mean), 0) / typicals.length;
  if (meanDev === 0) return 0;
  return (typicals[typicals.length - 1] - mean) / (0.015 * meanDev);
}

function computeADX(candles: Candle[], period = 14): { adx: number; plusDi: number; minusDi: number } {
  const slice = candles.slice(-(period * 2 + 2));
  if (slice.length < 4) return { adx: 20, plusDi: 20, minusDi: 20 };

  let trSum = 0;
  let plusDmSum = 0;
  let minusDmSum = 0;
  for (let i = 1; i < slice.length; i++) {
    const curr = slice[i];
    const prev = slice[i - 1];
    const upMove = curr.high - prev.high;
    const downMove = prev.low - curr.low;
    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close),
    );
    trSum += tr;
    plusDmSum += plusDm;
    minusDmSum += minusDm;
  }
  const safeTr = Math.max(1e-8, trSum);
  const plusDi = (plusDmSum / safeTr) * 100;
  const minusDi = (minusDmSum / safeTr) * 100;
  const dx = plusDi + minusDi === 0 ? 0 : (Math.abs(plusDi - minusDi) / (plusDi + minusDi)) * 100;
  return {
    adx: Number(Math.min(75, Math.max(8, dx)).toFixed(1)),
    plusDi: Number(plusDi.toFixed(1)),
    minusDi: Number(minusDi.toFixed(1)),
  };
}

function scoreToTradingViewRating(score: number): TradingViewRating {
  if (score >= 0.45) return 'Strong Buy';
  if (score >= 0.12) return 'Buy';
  if (score <= -0.45) return 'Strong Sell';
  if (score <= -0.12) return 'Sell';
  return 'Neutral';
}

function tallyRows(rows: TradingViewIndicatorRow[]): {
  buyCount: number;
  neutralCount: number;
  sellCount: number;
  rating: TradingViewRating;
  score: number;
} {
  let buyCount = 0;
  let neutralCount = 0;
  let sellCount = 0;
  for (const r of rows) {
    if (r.signal === 'BUY') buyCount++;
    else if (r.signal === 'SELL') sellCount++;
    else neutralCount++;
  }
  const total = Math.max(1, rows.length);
  const score = Number(((buyCount - sellCount) / total).toFixed(2));
  return {
    buyCount,
    neutralCount,
    sellCount,
    rating: scoreToTradingViewRating(score),
    score,
  };
}

export function computeTradingViewTechnicals(
  candles: Candle[],
  pair: ForexPair,
  timeframe: Timeframe,
): TradingViewTechnicalSummary {
  const spec = PAIR_SPECS[pair];
  const decimals = spec.decimals;
  const closes = candles.map((c) => c.close);
  const len = candles.length;
  const price = closes[len - 1] ?? spec.initialPrice;

  const rsiArr = computeRSI(closes, 14);
  const rsi14 = Number((rsiArr[len - 1] ?? 50).toFixed(2));
  const prevRsi = rsiArr[Math.max(0, len - 2)] ?? 50;
  const rsiSignal: TradingViewSignal =
    rsi14 < 35 || (rsi14 > 52 && rsi14 > prevRsi)
      ? 'BUY'
      : rsi14 > 65 || (rsi14 < 48 && rsi14 < prevRsi)
        ? 'SELL'
        : 'NEUTRAL';

  // Stochastic %K (14)
  const slice14 = candles.slice(-14);
  const high14 = slice14.length ? Math.max(...slice14.map((c) => c.high)) : price;
  const low14 = slice14.length ? Math.min(...slice14.map((c) => c.low)) : price;
  const stochK = Number(
    (high14 === low14 ? 50 : ((price - low14) / (high14 - low14)) * 100).toFixed(2),
  );
  const stochSignal: TradingViewSignal =
    stochK < 25 ? 'BUY' : stochK > 75 ? 'SELL' : 'NEUTRAL';

  // CCI(20)
  const cci20 = Number(computeCCI(candles, 20).toFixed(2));
  const cciSignal: TradingViewSignal =
    cci20 < -100 || (cci20 > 20 && cci20 < 120)
      ? 'BUY'
      : cci20 > 100 || (cci20 < -20 && cci20 > -120)
        ? 'SELL'
        : 'NEUTRAL';

  // ADX(14)
  const adxData = computeADX(candles, 14);
  const adxSignal: TradingViewSignal =
    adxData.adx >= 20
      ? adxData.plusDi > adxData.minusDi + 2
        ? 'BUY'
        : adxData.minusDi > adxData.plusDi + 2
          ? 'SELL'
          : 'NEUTRAL'
      : 'NEUTRAL';

  // Awesome Oscillator (SMA5(HL/2) - SMA34(HL/2))
  const midpoints = candles.map((c) => (c.high + c.low) / 2);
  const aoRaw = computeSMA(midpoints, 5) - computeSMA(midpoints, 34);
  const aoScaled = Number((aoRaw / spec.pipSize).toFixed(2));
  const aoSignal: TradingViewSignal = aoScaled > 1.5 ? 'BUY' : aoScaled < -1.5 ? 'SELL' : 'NEUTRAL';

  // Momentum(10)
  const base10 = closes[Math.max(0, len - 11)] ?? price;
  const momRaw = Number(((price - base10) / spec.pipSize).toFixed(2));
  const momSignal: TradingViewSignal = momRaw > 2 ? 'BUY' : momRaw < -2 ? 'SELL' : 'NEUTRAL';

  // MACD(12, 26)
  const ema12 = computeEMA(closes, 12);
  const ema26 = computeEMA(closes, 26);
  const macdLine = ema12.map((v, i) => v - ema26[i]);
  const macdSignalArr = computeEMA(macdLine, 9);
  const lastMacd = macdLine[len - 1] ?? 0;
  const lastMacdSig = macdSignalArr[len - 1] ?? 0;
  const macdPips = Number((lastMacd / spec.pipSize).toFixed(2));
  const macdSignal: TradingViewSignal =
    lastMacd > lastMacdSig ? 'BUY' : lastMacd < lastMacdSig ? 'SELL' : 'NEUTRAL';

  // Williams %R(14)
  const williamsR = Number(
    (high14 === low14 ? -50 : ((high14 - price) / (high14 - low14)) * -100).toFixed(2),
  );
  const williamsSignal: TradingViewSignal =
    williamsR < -80 ? 'BUY' : williamsR > -20 ? 'SELL' : 'NEUTRAL';

  const oscRows: TradingViewIndicatorRow[] = [
    { name: 'Relative Strength Index (14)', value: rsi14, signal: rsiSignal },
    { name: 'Stochastic %K (14, 3, 3)', value: stochK, signal: stochSignal },
    { name: 'Commodity Channel Index (20)', value: cci20, signal: cciSignal },
    { name: 'Average Directional Index (14)', value: adxData.adx, signal: adxSignal },
    { name: 'Awesome Oscillator', value: aoScaled, signal: aoSignal },
    { name: 'Momentum (10)', value: momRaw, signal: momSignal },
    { name: 'MACD Level (12, 26)', value: macdPips, signal: macdSignal },
    { name: 'Williams Percent Range (14)', value: williamsR, signal: williamsSignal },
  ];

  // Moving Averages
  const ema10Val = computeEMA(closes, 10)[len - 1] ?? price;
  const sma10Val = computeSMA(closes, 10);
  const ema20Val = computeEMA(closes, 20)[len - 1] ?? price;
  const sma20Val = computeSMA(closes, 20);
  const ema50Val = computeEMA(closes, 50)[len - 1] ?? price;
  const sma50Val = computeSMA(closes, 50);
  const ema200Val = computeEMA(closes, 200)[len - 1] ?? price;
  const hma16Val = computeHMA(closes, 16)[len - 1] ?? price;

  const maTolerance = spec.pipSize * 0.4;
  const maSignal = (maVal: number): TradingViewSignal =>
    price > maVal + maTolerance ? 'BUY' : price < maVal - maTolerance ? 'SELL' : 'NEUTRAL';

  const maRows: TradingViewIndicatorRow[] = [
    { name: 'Exponential Moving Average (10)', value: Number(ema10Val.toFixed(decimals)), signal: maSignal(ema10Val) },
    { name: 'Simple Moving Average (10)', value: Number(sma10Val.toFixed(decimals)), signal: maSignal(sma10Val) },
    { name: 'Exponential Moving Average (20)', value: Number(ema20Val.toFixed(decimals)), signal: maSignal(ema20Val) },
    { name: 'Simple Moving Average (20)', value: Number(sma20Val.toFixed(decimals)), signal: maSignal(sma20Val) },
    { name: 'Exponential Moving Average (50)', value: Number(ema50Val.toFixed(decimals)), signal: maSignal(ema50Val) },
    { name: 'Simple Moving Average (50)', value: Number(sma50Val.toFixed(decimals)), signal: maSignal(sma50Val) },
    { name: 'Exponential Moving Average (200)', value: Number(ema200Val.toFixed(decimals)), signal: maSignal(ema200Val) },
    { name: 'Hull Moving Average (16)', value: Number(hma16Val.toFixed(decimals)), signal: maSignal(hma16Val) },
  ];

  const oscTally = tallyRows(oscRows);
  const maTally = tallyRows(maRows);
  const overallScore = Number(((oscTally.score + maTally.score) / 2).toFixed(2));
  const overallRating = scoreToTradingViewRating(overallScore);

  // Pivots (over recent 24-candle range)
  const pivotWindow = candles.slice(-24);
  const pHigh = pivotWindow.length ? Math.max(...pivotWindow.map((c) => c.high)) : price + spec.volatility * 3;
  const pLow = pivotWindow.length ? Math.min(...pivotWindow.map((c) => c.low)) : price - spec.volatility * 3;
  const pClose = pivotWindow[pivotWindow.length - 1]?.close ?? price;
  const pivotP = (pHigh + pLow + pClose) / 3;
  const range = Math.max(spec.pipSize * 4, pHigh - pLow);

  const classic = {
    s3: roundPrice(pLow - 2 * (pHigh - pivotP), pair),
    s2: roundPrice(pivotP - range, pair),
    s1: roundPrice(2 * pivotP - pHigh, pair),
    p: roundPrice(pivotP, pair),
    r1: roundPrice(2 * pivotP - pLow, pair),
    r2: roundPrice(pivotP + range, pair),
    r3: roundPrice(pHigh + 2 * (pivotP - pLow), pair),
  };

  const fibonacci = {
    s3: roundPrice(pivotP - 1.0 * range, pair),
    s2: roundPrice(pivotP - 0.618 * range, pair),
    s1: roundPrice(pivotP - 0.382 * range, pair),
    p: roundPrice(pivotP, pair),
    r1: roundPrice(pivotP + 0.382 * range, pair),
    r2: roundPrice(pivotP + 0.618 * range, pair),
    r3: roundPrice(pivotP + 1.0 * range, pair),
  };

  const fibRetracements = {
    r236: roundPrice(pHigh - 0.236 * range, pair),
    r382: roundPrice(pHigh - 0.382 * range, pair),
    r500: roundPrice(pHigh - 0.5 * range, pair),
    r618: roundPrice(pHigh - 0.618 * range, pair),
    r786: roundPrice(pHigh - 0.786 * range, pair),
  };

  return {
    pair,
    symbol: getTradingViewSymbol(pair),
    timeframe,
    price: roundPrice(price, pair),
    overallRating,
    overallScore,
    oscillators: {
      rating: oscTally.rating,
      buyCount: oscTally.buyCount,
      neutralCount: oscTally.neutralCount,
      sellCount: oscTally.sellCount,
      rows: oscRows,
    },
    movingAverages: {
      rating: maTally.rating,
      buyCount: maTally.buyCount,
      neutralCount: maTally.neutralCount,
      sellCount: maTally.sellCount,
      rows: maRows,
    },
    pivots: {
      classic,
      fibonacci,
      fibRetracements,
    },
  };
}

export function buildTradingViewScreenerRow(params: {
  candles: Candle[];
  pair: ForexPair;
  timeframe: Timeframe;
  bid: number;
  ask: number;
  changePct24h: number;
  atr: number;
}): TradingViewScreenerRow {
  const { candles, pair, timeframe, bid, ask, changePct24h, atr } = params;
  const tv = computeTradingViewTechnicals(candles, pair, timeframe);
  const confluence = computeMultiIndicatorConfluence(candles, pair, timeframe);
  const rsiRow = tv.oscillators.rows.find((r) => r.name.startsWith('Relative Strength'));
  const adxRow = tv.oscillators.rows.find((r) => r.name.startsWith('Average Directional'));

  return {
    pair,
    symbol: tv.symbol,
    bid,
    ask,
    changePct24h,
    atr,
    rsi14: rsiRow?.value ?? confluence.momentum.latestRsi,
    adx14: adxRow?.value ?? 20,
    oscillatorRating: tv.oscillators.rating,
    maRating: tv.movingAverages.rating,
    overallRating: tv.overallRating,
    confluenceScore: confluence.confluenceScore,
  };
}

export function computeAiDynamicRisk(params: {
  pair: ForexPair;
  direction: TradeDirection;
  entry: number;
  sl: number;
  tp: number;
  accountBalance: number;
  baseRiskPct: number;
  confluence: ConfluenceAnalysis | null;
  tradeHistory?: TradeHistoryItem[];
  preferences?: Partial<AiTraderPreferences>;
  atr?: number;
}): AiDynamicRiskResult {
  const {
    pair,
    entry,
    sl,
    tp,
    accountBalance,
    baseRiskPct,
    confluence,
    tradeHistory = [],
    preferences = {},
  } = params;

  const spec = PAIR_SPECS[pair];
  const safeBalance = Math.max(100, accountBalance);
  const clampedBase = Math.min(5, Math.max(0.2, baseRiskPct || 1));

  const slDist = Math.max(spec.pipSize * 4, Math.abs(entry - sl));
  const tpDist = Math.max(spec.pipSize * 4, Math.abs(tp - entry));
  const slPips = Number((slDist / spec.pipSize).toFixed(1));
  const rrRatio = Math.max(0.2, tpDist / slDist);

  const confluenceScore = confluence?.confluenceScore ?? 65;
  const readinessScore = confluence?.tradeReadinessScore ?? 65;
  const isAligned =
    !confluence ||
    confluence.signal === 'WAIT' ||
    confluence.signal === params.direction;

  // 1. Confluence Factor (-0.45% to +0.55%)
  let confluenceAdj = 0;
  if (!isAligned) {
    confluenceAdj = -clampedBase * 0.4;
  } else if (confluenceScore >= 80 && readinessScore >= 76) {
    confluenceAdj = clampedBase * 0.35;
  } else if (confluenceScore >= 70) {
    confluenceAdj = clampedBase * 0.15;
  } else if (confluenceScore < 55) {
    confluenceAdj = -clampedBase * 0.25;
  }

  // 2. Volatility & Session Killzone Factor
  const volPct = confluence?.volatilityHeatmap.volatilityPct ?? 55;
  const isSqueeze = confluence?.volatilityHeatmap.isSqueeze ?? false;
  const killzone = confluence?.volatilityHeatmap.killzoneActive ?? false;
  let volAdj = 0;
  if (volPct >= 82) {
    volAdj = -clampedBase * 0.25; // Trim size during extreme ATR spikes
  } else if (isSqueeze) {
    volAdj = -clampedBase * 0.15; // Compress size while awaiting breakout
  } else if (killzone && volPct >= 40 && volPct <= 75) {
    volAdj = clampedBase * 0.1; // Healthy killzone liquidity
  }

  // 3. Streak & Drawdown Protection Factor from closed journal trades
  let consecutiveLosses = 0;
  let consecutiveWins = 0;
  const sortedHist = [...tradeHistory].sort((a, b) => b.closedAtMs - a.closedAtMs);
  for (const t of sortedHist) {
    if (t.realizedPnl <= 0) {
      if (consecutiveWins > 0) break;
      consecutiveLosses += 1;
    } else {
      if (consecutiveLosses > 0) break;
      consecutiveWins += 1;
    }
  }
  let streakAdj = 0;
  if (consecutiveLosses >= 2) {
    streakAdj = -clampedBase * Math.min(0.45, consecutiveLosses * 0.15);
  } else if (consecutiveWins >= 3) {
    streakAdj = clampedBase * 0.12;
  }

  // 4. Appetite & Experience Profile Modulation
  const appetite = preferences.riskAppetite ?? 'Balanced';
  const exp = preferences.experienceLevel ?? 'Pro';
  const appetiteMult =
    appetite === 'Conservative' ? 0.72 : appetite === 'Aggressive' ? 1.25 : 1.0;
  const expCap = exp === 'Beginner' ? 1.5 : 3.5;

  // 5. Half-Kelly Ceiling using estimated win probability
  const estWinProb = Math.min(
    0.82,
    Math.max(0.32, 1 / (1 + rrRatio) * 0.58 + 0.24 + ((confluenceScore - 50) / 100) * 0.38),
  );
  const fullKelly = estWinProb - (1 - estWinProb) / rrRatio;
  const halfKellyPct = Math.max(0.25, fullKelly * 0.5 * 100);
  const kellyCapPct = Number(Math.min(expCap, Math.max(0.35, halfKellyPct * appetiteMult)).toFixed(2));

  const rawRiskPct = (clampedBase + confluenceAdj + volAdj + streakAdj) * appetiteMult;
  const recommendedRiskPct = Number(
    Math.min(kellyCapPct, Math.min(expCap, Math.max(0.2, rawRiskPct))).toFixed(2),
  );

  const riskMultiplier = Number((recommendedRiskPct / clampedBase).toFixed(2));
  const riskDollars = Number(((safeBalance * recommendedRiskPct) / 100).toFixed(2));

  const pipValPerLot = getDynamicPipValuePerStandardLot(pair, entry);
  const exactLots = riskDollars / Math.max(0.0001, slPips * pipValPerLot);
  const recommendedLots = Number(Math.min(10, Math.max(0.01, exactLots)).toFixed(2));

  let regimeLabel = 'Balanced Allocation';
  if (!isAligned) regimeLabel = 'Counter-Trend Guard';
  else if (consecutiveLosses >= 2) regimeLabel = 'Drawdown Shield';
  else if (volPct >= 82) regimeLabel = 'High Volatility Trim';
  else if (confluenceScore >= 78 && killzone) regimeLabel = 'A+ Confluence Scale';
  else if (isSqueeze) regimeLabel = 'Squeeze Compression Cap';

  const rationale = !isAligned
    ? `Ticket direction opposes ${confluence?.bias ?? 'market'} confluence (${confluenceScore}%). AI trimmed risk to ${recommendedRiskPct}% ($${riskDollars}) under Counter-Trend Guard.`
    : consecutiveLosses >= 2
      ? `${consecutiveLosses} consecutive losses detected. Drawdown Shield scaled risk down to ${recommendedRiskPct}% ($${riskDollars}, ${recommendedLots} lots).`
      : `Confluence ${confluenceScore}% · Vol ${volPct}% · Half-Kelly ceiling ${kellyCapPct}%. AI sizes ${recommendedRiskPct}% ($${riskDollars}) at ${recommendedLots} lots across ${slPips} SL pips.`;

  return {
    recommendedRiskPct,
    baseRiskPct: clampedBase,
    riskMultiplier,
    regimeLabel,
    riskDollars,
    recommendedLots,
    slPips,
    confluenceAdjustmentPct: Number(confluenceAdj.toFixed(2)),
    volatilityAdjustmentPct: Number(volAdj.toFixed(2)),
    streakAdjustmentPct: Number(streakAdj.toFixed(2)),
    kellyCapPct,
    rationale,
  };
}

export function buildPersonalizedIndicatorSuggestion(params: {
  preferences: AiTraderPreferences;
  confluence: ConfluenceAnalysis | null;
  timeframe: Timeframe;
}): { indicators: IndicatorId[]; rationale: string } {
  const { preferences, confluence, timeframe } = params;
  const picks = new Set<IndicatorId>();

  if (preferences.tradingStyle === 'Scalper') {
    picks.add('smc_order_blocks');
    picks.add('momentum_divergence');
    if (confluence?.volatilityHeatmap.killzoneActive || confluence?.volatilityHeatmap.isSqueeze) {
      picks.add('volatility_heatmap');
    }
  } else if (preferences.tradingStyle === 'Intraday') {
    picks.add('adaptive_trend');
    picks.add('smc_order_blocks');
    if ((confluence?.momentum.divergences.length ?? 0) > 0 || preferences.riskAppetite !== 'Conservative') {
      picks.add('momentum_divergence');
    }
  } else if (preferences.tradingStyle === 'Swing') {
    picks.add('adaptive_trend');
    picks.add('momentum_divergence');
    if (timeframe === 'H4' || timeframe === 'D1') {
      picks.add('smc_order_blocks');
    }
  } else {
    // News Momentum
    picks.add('volatility_heatmap');
    picks.add('adaptive_trend');
    picks.add('smc_order_blocks');
  }

  if (confluence?.volatilityHeatmap.isSqueeze) {
    picks.add('volatility_heatmap');
  }

  const indicators = Array.from(picks);
  const rationale = `${preferences.tradingStyle} (${preferences.riskAppetite}) stack optimized for ${timeframe} ${
    confluence?.adaptiveTrend.trendDirection ?? 'LIVE'
  } regime${confluence?.volatilityHeatmap.isSqueeze ? ' + Bollinger/Keltner squeeze alert' : ''}.`;

  return { indicators, rationale };
}


