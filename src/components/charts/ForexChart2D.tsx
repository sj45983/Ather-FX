import React, { useMemo, useState } from 'react';
import { PAIR_SPECS, roundPrice } from '../../engine/quantEngine.ts';
import type {
  Candle,
  ConfluenceAnalysis,
  ForexPair,
  IndicatorId,
  OpenPosition,
  TradeDirection,
} from '../../types/forex.ts';

interface ForexChart2DProps {
  pair: ForexPair;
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

export function ForexChart2D({
  pair,
  candles,
  confluence,
  enabledIndicators,
  orderPreview,
  openPositions,
}: ForexChart2DProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const spec = PAIR_SPECS[pair];

  const visibleCandles = useMemo(() => candles.slice(-76), [candles]);
  const offset = Math.max(0, candles.length - visibleCandles.length);

  const showTrend = enabledIndicators.includes('adaptive_trend');
  const showSmc = enabledIndicators.includes('smc_order_blocks');
  const showMomentum = enabledIndicators.includes('momentum_divergence');
  const showVol = enabledIndicators.includes('volatility_heatmap');

  const chartMath = useMemo(() => {
    const width = 920;
    const height = showMomentum ? 420 : 360;
    const padLeft = 14;
    const padRight = 78;
    const padTop = 20;
    const mainHeight = showMomentum ? 280 : 316;
    const padBottom = 26;

    const prices: number[] = [];
    for (const c of visibleCandles) {
      prices.push(c.high, c.low);
    }
    if (orderPreview.entry > 0) prices.push(orderPreview.entry);
    if (orderPreview.sl > 0) prices.push(orderPreview.sl);
    if (orderPreview.tp > 0) prices.push(orderPreview.tp);

    if (showVol && confluence) {
      const bbU = confluence.volatilityHeatmap.bbUpper.slice(-visibleCandles.length);
      const bbL = confluence.volatilityHeatmap.bbLower.slice(-visibleCandles.length);
      for (const v of bbU) if (Number.isFinite(v)) prices.push(v);
      for (const v of bbL) if (Number.isFinite(v)) prices.push(v);
    }

    const rawMin = prices.length ? Math.min(...prices) : spec.initialPrice * 0.99;
    const rawMax = prices.length ? Math.max(...prices) : spec.initialPrice * 1.01;
    const span = Math.max(spec.pipSize * 8, rawMax - rawMin);
    const minPrice = rawMin - span * 0.1;
    const maxPrice = rawMax + span * 0.1;

    const plotW = width - padLeft - padRight;
    const stepX = plotW / Math.max(1, visibleCandles.length);
    const toX = (i: number) => padLeft + (i + 0.5) * stepX;
    const toY = (p: number) =>
      padTop + ((maxPrice - p) / Math.max(1e-9, maxPrice - minPrice)) * (mainHeight - padTop);

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      mainHeight,
      padBottom,
      minPrice,
      maxPrice,
      plotW,
      stepX,
      toX,
      toY,
    };
  }, [visibleCandles, orderPreview, showVol, showMomentum, confluence, spec]);

  const buildPolyline = (series: number[] | undefined) => {
    if (!series || series.length === 0) return '';
    const slice = series.slice(-visibleCandles.length);
    return slice
      .map((v, idx) => `${chartMath.toX(idx).toFixed(1)},${chartMath.toY(v).toFixed(1)}`)
      .join(' ');
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * chartMath.width;
    const idx = Math.floor((relX - chartMath.padLeft) / chartMath.stepX);
    if (idx >= 0 && idx < visibleCandles.length) {
      setHoverIdx(idx);
    } else {
      setHoverIdx(null);
    }
  };

  const hoveredCandle = hoverIdx !== null ? visibleCandles[hoverIdx] : visibleCandles[visibleCandles.length - 1];
  const pairPositions = openPositions.filter((p) => p.pair === pair && p.status !== 'CLOSED');

  const gridLevels = 5;
  const priceTicks = Array.from({ length: gridLevels + 1 }, (_, i) => {
    const ratio = i / gridLevels;
    const price = chartMath.maxPrice - ratio * (chartMath.maxPrice - chartMath.minPrice);
    return { price: roundPrice(price, pair), y: chartMath.toY(price) };
  });

  const lastCandle = visibleCandles[visibleCandles.length - 1];

  return (
    <div className="relative w-full h-full flex flex-col bg-[#090e18] select-none">
      {/* Compact OHLCV Readout Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 border-b border-white/10 text-xs font-mono tabular-nums">
        <div className="flex items-center gap-4 text-slate-300">
          <span className="font-semibold text-white">{pair}</span>
          {hoveredCandle && (
            <>
              <span>O {hoveredCandle.open.toFixed(spec.decimals)}</span>
              <span>H {hoveredCandle.high.toFixed(spec.decimals)}</span>
              <span>L {hoveredCandle.low.toFixed(spec.decimals)}</span>
              <span className={hoveredCandle.close >= hoveredCandle.open ? 'text-emerald-400' : 'text-rose-400'}>
                C {hoveredCandle.close.toFixed(spec.decimals)}
              </span>
              <span className="text-slate-400">Vol {hoveredCandle.volume}</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-3 text-[11px] text-slate-400">
          {showTrend && <span className="text-cyan-400">EMA 9/21/50 + HMA</span>}
          {showSmc && <span className="text-amber-400">SMC OB / FVG</span>}
          {showVol && <span className="text-indigo-400">BB / Keltner</span>}
          {showMomentum && <span className="text-emerald-400">RSI(14) + Div</span>}
        </div>
      </div>

      <div className="relative flex-1 min-h-0 p-2">
        <svg
          viewBox={`0 0 ${chartMath.width} ${chartMath.height}`}
          className="w-full h-full"
          preserveAspectRatio="none"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Grid Lines & Right Price Axis */}
          {priceTicks.map((tick, idx) => (
            <g key={idx}>
              <line
                x1={chartMath.padLeft}
                x2={chartMath.width - chartMath.padRight}
                y1={tick.y}
                y2={tick.y}
                stroke="rgba(148, 163, 184, 0.09)"
                strokeDasharray="3 3"
              />
              <text
                x={chartMath.width - chartMath.padRight + 6}
                y={tick.y + 4}
                fill="#94a3b8"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {tick.price.toFixed(spec.decimals)}
              </text>
            </g>
          ))}

          {/* SMC Order Blocks & FVG Zones */}
          {showSmc &&
            confluence?.smcLiquidity.zones.map((z) => {
              const relStart = Math.max(0, z.startIndex - offset);
              const x1 = chartMath.toX(relStart);
              const x2 = chartMath.width - chartMath.padRight;
              const yTop = Math.max(chartMath.padTop, Math.min(chartMath.mainHeight, chartMath.toY(z.priceTop)));
              const yBot = Math.max(chartMath.padTop, Math.min(chartMath.mainHeight, chartMath.toY(z.priceBottom)));
              const h = Math.max(3, Math.abs(yBot - yTop));
              const isBull = z.type === 'BULLISH_OB' || z.type === 'FVG_BULL';
              return (
                <g key={z.id}>
                  <rect
                    x={x1}
                    y={Math.min(yTop, yBot)}
                    width={Math.max(12, x2 - x1)}
                    height={h}
                    fill={isBull ? 'rgba(16, 185, 129, 0.13)' : 'rgba(244, 63, 94, 0.13)'}
                    stroke={isBull ? 'rgba(16, 185, 129, 0.4)' : 'rgba(244, 63, 94, 0.4)'}
                    strokeWidth="0.75"
                  />
                  <text
                    x={x1 + 4}
                    y={Math.min(yTop, yBot) + 10}
                    fill={isBull ? '#34d399' : '#fb7185'}
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {z.label}
                  </text>
                </g>
              );
            })}

          {/* Volatility Bands (Bollinger + Keltner) */}
          {showVol && confluence && (
            <>
              <polyline
                fill="none"
                stroke="rgba(129, 140, 248, 0.55)"
                strokeWidth="1.2"
                strokeDasharray="4 3"
                points={buildPolyline(confluence.volatilityHeatmap.bbUpper)}
              />
              <polyline
                fill="none"
                stroke="rgba(129, 140, 248, 0.55)"
                strokeWidth="1.2"
                strokeDasharray="4 3"
                points={buildPolyline(confluence.volatilityHeatmap.bbLower)}
              />
            </>
          )}

          {/* Adaptive Trend Ribbon (EMA 9 / 21 / 50 + HMA) */}
          {showTrend && confluence && (
            <>
              <polyline
                fill="none"
                stroke="#38bdf8"
                strokeWidth="1.4"
                points={buildPolyline(confluence.adaptiveTrend.ema9)}
              />
              <polyline
                fill="none"
                stroke="#f59e0b"
                strokeWidth="1.4"
                points={buildPolyline(confluence.adaptiveTrend.ema21)}
              />
              <polyline
                fill="none"
                stroke="#a78bfa"
                strokeWidth="1.3"
                opacity="0.85"
                points={buildPolyline(confluence.adaptiveTrend.ema50)}
              />
              <polyline
                fill="none"
                stroke="#10b981"
                strokeWidth="1.8"
                points={buildPolyline(confluence.adaptiveTrend.hma)}
              />
            </>
          )}

          {/* Candlesticks */}
          {visibleCandles.map((c, idx) => {
            const x = chartMath.toX(idx);
            const isBull = c.close >= c.open;
            const color = isBull ? '#10b981' : '#f43f5e';
            const yHigh = chartMath.toY(c.high);
            const yLow = chartMath.toY(c.low);
            const yOpen = chartMath.toY(c.open);
            const yClose = chartMath.toY(c.close);
            const bodyTop = Math.min(yOpen, yClose);
            const bodyH = Math.max(1.8, Math.abs(yClose - yOpen));
            const candleW = Math.max(2.5, chartMath.stepX * 0.62);

            return (
              <g key={c.time}>
                <line x1={x} x2={x} y1={yHigh} y2={yLow} stroke={color} strokeWidth="1.2" />
                <rect
                  x={x - candleW / 2}
                  y={bodyTop}
                  width={candleW}
                  height={bodyH}
                  fill={color}
                  rx="0.8"
                />
              </g>
            );
          })}

          {/* Divergence Tags */}
          {showMomentum &&
            confluence?.momentum.divergences.map((div, i) => {
              const relIdx = div.index - offset;
              if (relIdx < 0 || relIdx >= visibleCandles.length) return null;
              const x = chartMath.toX(relIdx);
              const y = chartMath.toY(div.price);
              const isBull = div.type === 'BULLISH_DIV';
              return (
                <g key={i}>
                  <circle cx={x} cy={y} r="3.5" fill={isBull ? '#10b981' : '#f43f5e'} />
                  <text
                    x={x}
                    y={isBull ? y + 14 : y - 8}
                    textAnchor="middle"
                    fill={isBull ? '#34d399' : '#fb7185'}
                    fontSize="9.5"
                    fontWeight="600"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {div.label}
                  </text>
                </g>
              );
            })}

          {/* Order Preview SL / Entry / TP Horizontal Laser Lines */}
          {orderPreview.entry > 0 && (
            <g>
              <line
                x1={chartMath.padLeft}
                x2={chartMath.width - chartMath.padRight}
                y1={chartMath.toY(orderPreview.entry)}
                y2={chartMath.toY(orderPreview.entry)}
                stroke="#06b6d4"
                strokeWidth="1.3"
                strokeDasharray="5 3"
              />
              <text
                x={chartMath.padLeft + 6}
                y={chartMath.toY(orderPreview.entry) - 4}
                fill="#22d3ee"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                ENTRY {orderPreview.entry.toFixed(spec.decimals)}
              </text>
            </g>
          )}
          {orderPreview.sl > 0 && (
            <g>
              <line
                x1={chartMath.padLeft}
                x2={chartMath.width - chartMath.padRight}
                y1={chartMath.toY(orderPreview.sl)}
                y2={chartMath.toY(orderPreview.sl)}
                stroke="#f43f5e"
                strokeWidth="1.2"
                strokeDasharray="4 4"
              />
              <text
                x={chartMath.padLeft + 6}
                y={chartMath.toY(orderPreview.sl) - 4}
                fill="#fb7185"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                SL {orderPreview.sl.toFixed(spec.decimals)}
              </text>
            </g>
          )}
          {orderPreview.tp > 0 && (
            <g>
              <line
                x1={chartMath.padLeft}
                x2={chartMath.width - chartMath.padRight}
                y1={chartMath.toY(orderPreview.tp)}
                y2={chartMath.toY(orderPreview.tp)}
                stroke="#10b981"
                strokeWidth="1.2"
                strokeDasharray="4 4"
              />
              <text
                x={chartMath.padLeft + 6}
                y={chartMath.toY(orderPreview.tp) - 4}
                fill="#34d399"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                TP {orderPreview.tp.toFixed(spec.decimals)}
              </text>
            </g>
          )}

          {/* Active Open Positions Lines */}
          {pairPositions.map((pos) => (
            <g key={pos.id}>
              <line
                x1={chartMath.padLeft}
                x2={chartMath.width - chartMath.padRight}
                y1={chartMath.toY(pos.entryPrice)}
                y2={chartMath.toY(pos.entryPrice)}
                stroke={pos.direction === 'BUY' ? '#34d399' : '#fb7185'}
                strokeWidth="1.5"
              />
              <rect
                x={chartMath.width - chartMath.padRight + 2}
                y={chartMath.toY(pos.entryPrice) - 8}
                width={72}
                height={16}
                rx="3"
                fill={pos.direction === 'BUY' ? '#059669' : '#e11d48'}
              />
              <text
                x={chartMath.width - chartMath.padRight + 6}
                y={chartMath.toY(pos.entryPrice) + 3}
                fill="#ffffff"
                fontSize="9.5"
                fontFamily="JetBrains Mono, monospace"
              >
                {pos.direction} {pos.lotSize}
              </text>
            </g>
          ))}

          {/* Current Spot Price Badge */}
          {lastCandle && (
            <g>
              <rect
                x={chartMath.width - chartMath.padRight + 2}
                y={chartMath.toY(lastCandle.close) - 9}
                width={72}
                height={18}
                rx="3"
                fill="#0284c7"
              />
              <text
                x={chartMath.width - chartMath.padRight + 6}
                y={chartMath.toY(lastCandle.close) + 3.5}
                fill="#ffffff"
                fontSize="10"
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
              >
                {lastCandle.close.toFixed(spec.decimals)}
              </text>
            </g>
          )}

          {/* Hover Crosshair */}
          {hoverIdx !== null && visibleCandles[hoverIdx] && (
            <g>
              <line
                x1={chartMath.toX(hoverIdx)}
                x2={chartMath.toX(hoverIdx)}
                y1={chartMath.padTop}
                y2={chartMath.mainHeight}
                stroke="rgba(148, 163, 184, 0.35)"
                strokeDasharray="2 2"
              />
              <line
                x1={chartMath.padLeft}
                x2={chartMath.width - chartMath.padRight}
                y1={chartMath.toY(visibleCandles[hoverIdx].close)}
                y2={chartMath.toY(visibleCandles[hoverIdx].close)}
                stroke="rgba(148, 163, 184, 0.35)"
                strokeDasharray="2 2"
              />
            </g>
          )}

          {/* Momentum RSI(14) Sub-Chart */}
          {showMomentum && confluence && (
            <g>
              <line
                x1={chartMath.padLeft}
                x2={chartMath.width - chartMath.padRight}
                y1={chartMath.mainHeight + 12}
                y2={chartMath.mainHeight + 12}
                stroke="rgba(255,255,255,0.08)"
              />
              <text
                x={chartMath.padLeft + 4}
                y={chartMath.mainHeight + 25}
                fill="#94a3b8"
                fontSize="9.5"
                fontFamily="JetBrains Mono, monospace"
              >
                RSI(14): {confluence.momentum.latestRsi} · Stoch %K: {confluence.momentum.stochK}
              </text>
              <polyline
                fill="none"
                stroke="#34d399"
                strokeWidth="1.4"
                points={confluence.momentum.rsi
                  .slice(-visibleCandles.length)
                  .map((val, idx) => {
                    const y = chartMath.mainHeight + 24 + ((100 - val) / 100) * 90;
                    return `${chartMath.toX(idx).toFixed(1)},${y.toFixed(1)}`;
                  })
                  .join(' ')}
              />
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}
