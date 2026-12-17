import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LogicalRange,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { Maximize2 } from 'lucide-react';
import { PAIR_SPECS, computeEMA, computeRSI, priceDeltaToPips } from '../../engine/quantEngine.ts';
import type {
  Candle,
  ConfluenceAnalysis,
  ForexPair,
  IndicatorId,
  OpenPosition,
  Timeframe,
  TradeDirection,
} from '../../types/forex.ts';

interface TradingViewChartProps {
  pair: ForexPair;
  timeframe: Timeframe;
  candles: Candle[];
  confluence: ConfluenceAnalysis | null;
  enabledIndicators: IndicatorId[];
  orderPreview: {
    direction: TradeDirection;
    entry: number;
    sl: number;
    tp: number;
  };
  openPositions: OpenPosition[];
}

const TV_SYMBOL_MAP: Record<ForexPair, string> = {
  'EUR/USD': 'FX:EURUSD',
  'GBP/USD': 'FX:GBPUSD',
  'USD/JPY': 'FX:USDJPY',
  'XAU/USD': 'OANDA:XAUUSD',
  'AUD/USD': 'FX:AUDUSD',
  'USD/CAD': 'FX:USDCAD',
};

const TV_INTERVAL_MAP: Record<Timeframe, string> = {
  M5: '5',
  M15: '15',
  H1: '60',
  H4: '240',
  D1: 'D',
};

const RSI_PERIODS = [7, 14, 21] as const;

export function TradingViewChart({
  pair,
  timeframe,
  candles,
  confluence,
  enabledIndicators,
  orderPreview,
  openPositions,
}: TradingViewChartProps) {
  const [feedSource, setFeedSource] = useState<'aether' | 'tv-widget'>('aether');
  const [showRsiPane, setShowRsiPane] = useState<boolean>(true);
  const [rsiPeriod, setRsiPeriod] = useState<7 | 14 | 21>(14);
  const [hoverCandle, setHoverCandle] = useState<Candle | null>(null);
  const [hoverRsi, setHoverRsi] = useState<{ rsi: number; signal: number } | null>(null);

  // Main chart refs
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ema9SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema21SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const hmaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbUpperSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbLowerSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);

  // Standalone RSI sub-chart refs
  const rsiContainerRef = useRef<HTMLDivElement | null>(null);
  const rsiChartRef = useRef<IChartApi | null>(null);
  const rsiSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const rsiSignalSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);

  // Sync & lookup refs
  const lastDatasetSigRef = useRef<string>('');
  const lastUpdatedTimeRef = useRef<number>(0);
  const candlesByTimeRef = useRef<Map<number, Candle>>(new Map());
  const rsiByTimeRef = useRef<Map<number, { rsi: number; signal: number }>>(new Map());
  const isSyncingRangeRef = useRef<boolean>(false);
  const isSyncingCrosshairRef = useRef<boolean>(false);

  const spec = PAIR_SPECS[pair];
  const showTrend = enabledIndicators.includes('adaptive_trend');
  const showSmc = enabledIndicators.includes('smc_order_blocks');
  const showMomentum = enabledIndicators.includes('momentum_divergence');
  const showVol = enabledIndicators.includes('volatility_heatmap');

  // Normalize candles strictly ascending & deduplicated by Unix timestamp for lightweight-charts
  const { safeCandles, origIndexByTime } = useMemo(() => {
    const byTime = new Map<number, { candle: Candle; origIdx: number }>();
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      if (!Number.isFinite(c.time)) continue;
      byTime.set(c.time, { candle: c, origIdx: i });
    }
    const sorted = Array.from(byTime.values()).sort((a, b) => a.candle.time - b.candle.time);
    const idxMap = new Map<number, number>();
    for (const entry of sorted) {
      idxMap.set(entry.candle.time, entry.origIdx);
    }
    return {
      safeCandles: sorted.map((e) => e.candle),
      origIndexByTime: idxMap,
    };
  }, [candles]);

  // Compute RSI + RSI EMA(9) signal series
  const rsiData = useMemo(() => {
    if (safeCandles.length === 0) return { rsi: [] as number[], signal: [] as number[] };
    const closes = safeCandles.map((c) => c.close);
    const rsi = computeRSI(closes, rsiPeriod);
    const signal = computeEMA(rsi, 9);
    return { rsi, signal };
  }, [safeCandles, rsiPeriod]);

  // Keep latest candle & RSI maps for synchronized crosshair legends
  useEffect(() => {
    const cMap = new Map<number, Candle>();
    const rMap = new Map<number, { rsi: number; signal: number }>();
    for (let i = 0; i < safeCandles.length; i++) {
      const c = safeCandles[i];
      cMap.set(c.time, c);
      rMap.set(c.time, {
        rsi: rsiData.rsi[i] ?? 50,
        signal: rsiData.signal[i] ?? 50,
      });
    }
    candlesByTimeRef.current = cMap;
    rsiByTimeRef.current = rMap;
  }, [safeCandles, rsiData]);

  // Initialize main TradingView Lightweight Charts instance
  useEffect(() => {
    if (feedSource !== 'aether' || !containerRef.current) return;

    const el = containerRef.current;
    const chart = createChart(el, {
      width: el.clientWidth || 720,
      height: el.clientHeight || 320,
      layout: {
        background: { type: ColorType.Solid, color: '#090e18' },
        textColor: '#94a3b8',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(148, 163, 184, 0.07)' },
        horzLines: { color: 'rgba(148, 163, 184, 0.07)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(56, 189, 248, 0.4)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#0f172a',
        },
        horzLine: {
          color: 'rgba(56, 189, 248, 0.4)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#0f172a',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(148, 163, 184, 0.16)',
        scaleMargins: { top: 0.08, bottom: 0.2 },
        minimumWidth: 74,
      },
      timeScale: {
        borderColor: 'rgba(148, 163, 184, 0.16)',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
      },
      handleScroll: true,
      handleScale: true,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#f43f5e',
      borderVisible: false,
      wickUpColor: '#34d399',
      wickDownColor: '#fb7185',
      priceFormat: {
        type: 'price',
        precision: spec.decimals,
        minMove: Math.max(1e-6, spec.pipSize / 10),
      },
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    const ema9Series = chart.addSeries(LineSeries, {
      color: '#38bdf8',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const ema21Series = chart.addSeries(LineSeries, {
      color: '#f59e0b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const ema50Series = chart.addSeries(LineSeries, {
      color: '#a78bfa',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const hmaSeries = chart.addSeries(LineSeries, {
      color: '#10b981',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const bbUpperSeries = chart.addSeries(LineSeries, {
      color: 'rgba(129, 140, 248, 0.55)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const bbLowerSeries = chart.addSeries(LineSeries, {
      color: 'rgba(129, 140, 248, 0.55)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const markersPlugin = createSeriesMarkers(candleSeries, []);

    chart.subscribeCrosshairMove((param) => {
      if (isSyncingCrosshairRef.current) return;
      if (!param.time || typeof param.time !== 'number') {
        setHoverCandle(null);
        setHoverRsi(null);
        if (rsiChartRef.current) {
          isSyncingCrosshairRef.current = true;
          rsiChartRef.current.clearCrosshairPosition();
          isSyncingCrosshairRef.current = false;
        }
        return;
      }
      const matched = candlesByTimeRef.current.get(param.time);
      const matchedRsi = rsiByTimeRef.current.get(param.time);
      setHoverCandle(matched ?? null);
      setHoverRsi(matchedRsi ?? null);

      if (rsiChartRef.current && rsiSeriesRef.current && matchedRsi) {
        isSyncingCrosshairRef.current = true;
        rsiChartRef.current.setCrosshairPosition(
          matchedRsi.rsi,
          param.time as UTCTimestamp,
          rsiSeriesRef.current,
        );
        isSyncingCrosshairRef.current = false;
      }
    });

    const handleMainRangeChange = (range: LogicalRange | null) => {
      if (!range || isSyncingRangeRef.current || !rsiChartRef.current) return;
      isSyncingRangeRef.current = true;
      rsiChartRef.current.timeScale().setVisibleLogicalRange(range);
      isSyncingRangeRef.current = false;
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleMainRangeChange);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    ema9SeriesRef.current = ema9Series;
    ema21SeriesRef.current = ema21Series;
    ema50SeriesRef.current = ema50Series;
    hmaSeriesRef.current = hmaSeries;
    bbUpperSeriesRef.current = bbUpperSeries;
    bbLowerSeriesRef.current = bbLowerSeries;
    markersPluginRef.current = markersPlugin;
    lastDatasetSigRef.current = '';
    lastUpdatedTimeRef.current = 0;

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !chartRef.current) return;
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        chartRef.current.applyOptions({ width, height });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleMainRangeChange);
      priceLinesRef.current = [];
      markersPluginRef.current = null;
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
    };
  }, [feedSource]);

  // Initialize standalone RSI sub-chart beneath main candlestick viewport
  useEffect(() => {
    if (feedSource !== 'aether' || !showRsiPane || !rsiContainerRef.current) return;

    const el = rsiContainerRef.current;
    const rsiChart = createChart(el, {
      width: el.clientWidth || 720,
      height: el.clientHeight || 115,
      layout: {
        background: { type: ColorType.Solid, color: '#070b14' },
        textColor: '#94a3b8',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: 'rgba(148, 163, 184, 0.06)' },
        horzLines: { color: 'rgba(148, 163, 184, 0.06)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(167, 139, 250, 0.4)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#0f172a',
        },
        horzLine: {
          color: 'rgba(167, 139, 250, 0.4)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#0f172a',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(148, 163, 184, 0.16)',
        scaleMargins: { top: 0.1, bottom: 0.1 },
        minimumWidth: 74,
      },
      timeScale: {
        borderColor: 'rgba(148, 163, 184, 0.16)',
        visible: false,
        rightOffset: 6,
      },
      handleScroll: true,
      handleScale: true,
    });

    const rsiSeries = rsiChart.addSeries(LineSeries, {
      color: '#a78bfa',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      priceFormat: { type: 'price', precision: 1, minMove: 0.1 },
      autoscaleInfoProvider: () => ({
        priceRange: { minValue: 10, maxValue: 90 },
      }),
    });

    // Overbought (70), Midline (50), Oversold (30) threshold bands
    rsiSeries.createPriceLine({
      price: 70,
      color: 'rgba(244, 63, 94, 0.65)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: 'OB 70',
    });
    rsiSeries.createPriceLine({
      price: 50,
      color: 'rgba(148, 163, 184, 0.35)',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      axisLabelVisible: false,
      title: '50',
    });
    rsiSeries.createPriceLine({
      price: 30,
      color: 'rgba(16, 185, 129, 0.65)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: 'OS 30',
    });

    const rsiSignalSeries = rsiChart.addSeries(LineSeries, {
      color: 'rgba(245, 158, 11, 0.75)',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    rsiChart.subscribeCrosshairMove((param) => {
      if (isSyncingCrosshairRef.current) return;
      if (!param.time || typeof param.time !== 'number') {
        setHoverRsi(null);
        setHoverCandle(null);
        if (chartRef.current) {
          isSyncingCrosshairRef.current = true;
          chartRef.current.clearCrosshairPosition();
          isSyncingCrosshairRef.current = false;
        }
        return;
      }
      const matchedRsi = rsiByTimeRef.current.get(param.time);
      const matchedCandle = candlesByTimeRef.current.get(param.time);
      setHoverRsi(matchedRsi ?? null);
      setHoverCandle(matchedCandle ?? null);

      if (chartRef.current && candleSeriesRef.current && matchedCandle) {
        isSyncingCrosshairRef.current = true;
        chartRef.current.setCrosshairPosition(
          matchedCandle.close,
          param.time as UTCTimestamp,
          candleSeriesRef.current,
        );
        isSyncingCrosshairRef.current = false;
      }
    });

    const handleRsiRangeChange = (range: LogicalRange | null) => {
      if (!range || isSyncingRangeRef.current || !chartRef.current) return;
      isSyncingRangeRef.current = true;
      chartRef.current.timeScale().setVisibleLogicalRange(range);
      isSyncingRangeRef.current = false;
    };
    rsiChart.timeScale().subscribeVisibleLogicalRangeChange(handleRsiRangeChange);

    rsiChartRef.current = rsiChart;
    rsiSeriesRef.current = rsiSeries;
    rsiSignalSeriesRef.current = rsiSignalSeries;

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !rsiChartRef.current) return;
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        rsiChartRef.current.applyOptions({ width, height });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      rsiChart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRsiRangeChange);
      rsiChart.remove();
      rsiChartRef.current = null;
      rsiSeriesRef.current = null;
      rsiSignalSeriesRef.current = null;
    };
  }, [feedSource, showRsiPane]);

  // Update precision when pair changes
  useEffect(() => {
    if (!candleSeriesRef.current) return;
    candleSeriesRef.current.applyOptions({
      priceFormat: {
        type: 'price',
        precision: spec.decimals,
        minMove: Math.max(1e-6, spec.pipSize / 10),
      },
    });
  }, [spec.decimals, spec.pipSize]);

  // Sync Candles, Volume, Indicators, and Standalone RSI Series
  useEffect(() => {
    if (feedSource !== 'aether' || !candleSeriesRef.current || !volumeSeriesRef.current) return;
    if (safeCandles.length === 0) return;

    const firstTime = safeCandles[0].time;
    const last = safeCandles[safeCandles.length - 1];
    const sig = `${pair}:${timeframe}:${firstTime}:${safeCandles.length}`;
    const isIncremental =
      lastDatasetSigRef.current === sig && last.time >= lastUpdatedTimeRef.current;

    if (!isIncremental) {
      candleSeriesRef.current.setData(
        safeCandles.map((c) => ({
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        })),
      );
      volumeSeriesRef.current.setData(
        safeCandles.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(244, 63, 94, 0.28)',
        })),
      );
      lastDatasetSigRef.current = sig;
      lastUpdatedTimeRef.current = last.time;
      chartRef.current?.timeScale().fitContent();
    } else {
      candleSeriesRef.current.update({
        time: last.time as UTCTimestamp,
        open: last.open,
        high: last.high,
        low: last.low,
        close: last.close,
      });
      volumeSeriesRef.current.update({
        time: last.time as UTCTimestamp,
        value: last.volume,
        color: last.close >= last.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(244, 63, 94, 0.28)',
      });
      lastUpdatedTimeRef.current = last.time;
    }

    // Indicator Line Series
    const toLineData = (vals: number[] | undefined, visible: boolean) => {
      if (!visible || !vals || vals.length === 0) return [];
      const out: Array<{ time: UTCTimestamp; value: number }> = [];
      for (const c of safeCandles) {
        const origIdx = origIndexByTime.get(c.time);
        if (origIdx === undefined || origIdx >= vals.length) continue;
        const val = vals[origIdx];
        if (Number.isFinite(val)) {
          out.push({ time: c.time as UTCTimestamp, value: val });
        }
      }
      return out;
    };

    ema9SeriesRef.current?.setData(toLineData(confluence?.adaptiveTrend.ema9, showTrend));
    ema21SeriesRef.current?.setData(toLineData(confluence?.adaptiveTrend.ema21, showTrend));
    ema50SeriesRef.current?.setData(toLineData(confluence?.adaptiveTrend.ema50, showTrend));
    hmaSeriesRef.current?.setData(toLineData(confluence?.adaptiveTrend.hma, showTrend));
    bbUpperSeriesRef.current?.setData(toLineData(confluence?.volatilityHeatmap.bbUpper, showVol));
    bbLowerSeriesRef.current?.setData(toLineData(confluence?.volatilityHeatmap.bbLower, showVol));

    // Standalone RSI & Signal Series
    if (showRsiPane && rsiSeriesRef.current && rsiSignalSeriesRef.current) {
      if (rsiData.rsi.length === safeCandles.length) {
        rsiSeriesRef.current.setData(
          safeCandles.map((c, idx) => ({
            time: c.time as UTCTimestamp,
            value: Number((rsiData.rsi[idx] ?? 50).toFixed(2)),
          })),
        );
        rsiSignalSeriesRef.current.setData(
          safeCandles.map((c, idx) => ({
            time: c.time as UTCTimestamp,
            value: Number((rsiData.signal[idx] ?? 50).toFixed(2)),
          })),
        );
        const mainRange = chartRef.current?.timeScale().getVisibleLogicalRange();
        if (mainRange && rsiChartRef.current) {
          isSyncingRangeRef.current = true;
          rsiChartRef.current.timeScale().setVisibleLogicalRange(mainRange);
          isSyncingRangeRef.current = false;
        }
      }
    }

    // RSI Divergence Markers on Candlesticks (must also be strictly ascending by time)
    if (markersPluginRef.current) {
      if (showMomentum && confluence?.momentum.divergences.length) {
        const markers: Array<SeriesMarker<Time> & { _t: number }> = [];
        for (const d of confluence.momentum.divergences) {
          const target = candles[d.index];
          if (!target || !Number.isFinite(target.time)) continue;
          const isBull = d.type === 'BULLISH_DIV';
          markers.push({
            _t: target.time,
            time: target.time as UTCTimestamp,
            position: isBull ? 'belowBar' : 'aboveBar',
            color: isBull ? '#10b981' : '#f43f5e',
            shape: isBull ? 'arrowUp' : 'arrowDown',
            text: d.label,
          });
        }
        markers.sort((a, b) => a._t - b._t);
        markersPluginRef.current.setMarkers(
          markers.map(({ _t: _unused, ...rest }) => rest),
        );
      } else {
        markersPluginRef.current.setMarkers([]);
      }
    }
  }, [
    feedSource,
    candles,
    safeCandles,
    origIndexByTime,
    pair,
    timeframe,
    confluence,
    showTrend,
    showVol,
    showMomentum,
    showRsiPane,
    rsiData,
  ]);

  // Draw Entry / SL / TP / SMC Zones / Open Position Price Lines
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (feedSource !== 'aether' || !series) return;

    for (const pl of priceLinesRef.current) {
      series.removePriceLine(pl);
    }
    priceLinesRef.current = [];

    const addLine = (
      price: number,
      color: string,
      title: string,
      lineStyle: LineStyle,
      lineWidth: 1 | 2 = 1,
    ) => {
      if (!Number.isFinite(price) || price <= 0) return;
      const line = series.createPriceLine({
        price,
        color,
        lineWidth,
        lineStyle,
        axisLabelVisible: true,
        title,
      });
      priceLinesRef.current.push(line);
    };

    if (orderPreview.entry > 0) {
      addLine(orderPreview.entry, '#06b6d4', 'ENTRY', LineStyle.Dashed, 1);
      if (orderPreview.sl > 0) {
        const slPips = Math.abs(priceDeltaToPips(orderPreview.entry - orderPreview.sl, pair));
        addLine(orderPreview.sl, '#f43f5e', `SL -${slPips}p`, LineStyle.Dotted, 1);
      }
      if (orderPreview.tp > 0) {
        const tpPips = Math.abs(priceDeltaToPips(orderPreview.tp - orderPreview.entry, pair));
        addLine(orderPreview.tp, '#10b981', `TP +${tpPips}p`, LineStyle.Dotted, 1);
      }
    }

    if (showSmc && confluence) {
      if (confluence.smcLiquidity.nearestDemand !== null) {
        addLine(
          confluence.smcLiquidity.nearestDemand,
          'rgba(16, 185, 129, 0.5)',
          'DEMAND',
          LineStyle.LargeDashed,
          1,
        );
      }
      if (confluence.smcLiquidity.nearestSupply !== null) {
        addLine(
          confluence.smcLiquidity.nearestSupply,
          'rgba(244, 63, 94, 0.5)',
          'SUPPLY',
          LineStyle.LargeDashed,
          1,
        );
      }
    }

    const pairPositions = openPositions.filter((p) => p.pair === pair && p.status !== 'CLOSED');
    for (const pos of pairPositions) {
      addLine(
        pos.entryPrice,
        pos.direction === 'BUY' ? '#34d399' : '#fb7185',
        `${pos.direction} ${pos.lotSize}`,
        LineStyle.Solid,
        2,
      );
    }
  }, [feedSource, orderPreview, pair, showSmc, confluence, openPositions]);

  const activeCandle = hoverCandle ?? safeCandles[safeCandles.length - 1];
  const latestRsiVal =
    hoverRsi?.rsi ?? rsiData.rsi[rsiData.rsi.length - 1] ?? confluence?.momentum.latestRsi ?? 50;
  const latestSignalVal = hoverRsi?.signal ?? rsiData.signal[rsiData.signal.length - 1] ?? 50;
  const rsiZoneLabel =
    latestRsiVal >= 70
      ? 'Overbought (>= 70)'
      : latestRsiVal <= 30
        ? 'Oversold (<= 30)'
        : 'Neutral (30–70)';
  const rsiZoneColor =
    latestRsiVal >= 70
      ? 'text-rose-400'
      : latestRsiVal <= 30
        ? 'text-emerald-400'
        : 'text-violet-300';

  const tvWidgetUrl = useMemo(() => {
    const sym = encodeURIComponent(TV_SYMBOL_MAP[pair]);
    const interval = encodeURIComponent(TV_INTERVAL_MAP[timeframe]);
    return `https://s.tradingview.com/widgetembed/?symbol=${sym}&interval=${interval}&theme=dark&style=1&timezone=Etc%2FUTC&withdateranges=1&hide_side_toolbar=0&allow_symbol_change=0&save_image=0`;
  }, [pair, timeframe]);

  return (
    <div className="relative w-full h-full flex flex-col bg-[#090e18] select-none">
      {/* TradingView OHLCV Crosshair Legend & Feed Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-white/10 text-xs font-mono tabular-nums">
        <div className="flex flex-wrap items-center gap-3 text-slate-300">
          <span className="font-semibold text-white">{pair}</span>
          {feedSource === 'aether' && activeCandle ? (
            <>
              <span>O {activeCandle.open.toFixed(spec.decimals)}</span>
              <span>H {activeCandle.high.toFixed(spec.decimals)}</span>
              <span>L {activeCandle.low.toFixed(spec.decimals)}</span>
              <span
                className={
                  activeCandle.close >= activeCandle.open ? 'text-emerald-400' : 'text-rose-400'
                }
              >
                C {activeCandle.close.toFixed(spec.decimals)}
              </span>
              <span className="text-slate-400 hidden sm:inline">Vol {activeCandle.volume}</span>
            </>
          ) : (
            <span className="font-sans text-slate-400">
              TradingView Global Market Stream ({TV_SYMBOL_MAP[pair]})
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 font-sans">
          {feedSource === 'aether' && (
            <>
              <div className="hidden md:flex items-center gap-2.5 text-[11px] text-slate-400 mr-1">
                {showTrend && <span className="text-cyan-400">EMA + HMA</span>}
                {showSmc && <span className="text-amber-400">SMC Zones</span>}
                {showVol && <span className="text-indigo-400">BB</span>}
              </div>
              <button
                type="button"
                onClick={() => setShowRsiPane((v) => !v)}
                className={`px-2 py-1 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                  showRsiPane
                    ? 'border-violet-400/50 bg-violet-500/15 text-violet-200'
                    : 'border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                RSI({rsiPeriod})
              </button>
              <button
                type="button"
                onClick={() => {
                  chartRef.current?.timeScale().fitContent();
                  const range = chartRef.current?.timeScale().getVisibleLogicalRange();
                  if (range && rsiChartRef.current) {
                    rsiChartRef.current.timeScale().setVisibleLogicalRange(range);
                  }
                }}
                title="Fit chart to viewport"
                className="px-2 py-1 rounded border border-white/10 text-[11px] text-slate-300 hover:text-white hover:bg-white/5 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Maximize2 className="w-3 h-3" />
                <span>Fit</span>
              </button>
            </>
          )}

          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-900 border border-white/10">
            <button
              type="button"
              onClick={() => setFeedSource('aether')}
              className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                feedSource === 'aether'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              TV Live + AI
            </button>
            <button
              type="button"
              onClick={() => setFeedSource('tv-widget')}
              className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                feedSource === 'tv-widget'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              TradingView Pro
            </button>
          </div>
        </div>
      </div>

      {/* Main Candlestick Viewport + Standalone RSI Sub-Chart */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        {feedSource === 'aether' ? (
          <>
            <div ref={containerRef} className="flex-1 min-h-0 w-full" />

            {showRsiPane && (
              <div className="h-[144px] shrink-0 flex flex-col border-t border-white/10 bg-[#070b14]">
                {/* RSI Sub-Chart Header */}
                <div className="flex items-center justify-between gap-3 px-4 py-1.5 border-b border-white/5 text-[11px] font-mono tabular-nums">
                  <div className="flex items-center gap-3">
                    <span className="font-sans font-medium text-slate-200">
                      Relative Strength Index ({rsiPeriod})
                    </span>
                    <span className={`font-semibold ${rsiZoneColor}`}>
                      {latestRsiVal.toFixed(1)}
                    </span>
                    <span className="text-amber-400/90">
                      Signal {latestSignalVal.toFixed(1)}
                    </span>
                    <span className="text-slate-600 hidden sm:inline">·</span>
                    <span className={`font-sans hidden sm:inline ${rsiZoneColor}`}>
                      {rsiZoneLabel}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 font-sans">
                    <span className="text-[10px] text-slate-400 hidden md:inline">
                      OB 70 · OS 30
                    </span>
                    <div className="flex items-center gap-0.5 p-0.5 rounded bg-slate-900 border border-white/10">
                      {RSI_PERIODS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setRsiPeriod(p)}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono cursor-pointer ${
                            rsiPeriod === p
                              ? 'bg-violet-500 text-white font-semibold'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Standalone RSI Canvas */}
                <div ref={rsiContainerRef} className="flex-1 min-h-0 w-full" />
              </div>
            )}
          </>
        ) : (
          <iframe
            key={tvWidgetUrl}
            src={tvWidgetUrl}
            title={`TradingView Real-Time Chart ${pair}`}
            className="w-full h-full border-0 bg-[#090e18]"
            allow="clipboard-write"
          />
        )}
      </div>
    </div>
  );
}
