import type { UTCTimestamp } from 'lightweight-charts';
import type { Timeframe } from '../config/watchlist';

export type DrawingKind = 'ray' | 'rectangle' | 'segment' | 'trend' | 'fibo' | 'buy_sell';
export type FiboDirection = 'up' | 'down';
export type BuySellSide = 'buy' | 'sell';
export type TrendAnchorKind = 'high' | 'low';
export type TrendDirection = 'TrendUP' | 'TrendDOWN';

export interface PriceTimePoint {
  time: UTCTimestamp;
  price: number;
}

export interface DrawingStyle {
  color: string;
  lineWidth: number;
  label: string;
}

export interface DrawingObject {
  id: string;
  symbol: string;
  kind: DrawingKind;
  direction?: FiboDirection;
  startAnchorKind?: TrendAnchorKind;
  trendDirection?: TrendDirection;
  side?: BuySellSide;
  targetPrice?: number;
  stopPrice?: number;
  /** Timeframe the drawing was created on; omitted only for legacy saved drawings. */
  sourceTimeframe?: Timeframe;
  /** Для луча и отрезка — опорная точка; для Trend — первый High/Low endpoint. */
  start: PriceTimePoint;
  /** Для Trend — endpoint противоположного High/Low типа. */
  end?: PriceTimePoint;
  style: DrawingStyle;
}

export interface DrawingPreset {
  id: string;
  name: string;
  kind: Exclude<DrawingKind, 'buy_sell' | 'trend'>;
  direction?: FiboDirection;
  color: string;
  lineWidth: number;
  label: string;
}

export const DEFAULT_DRAWING_STYLE: DrawingStyle = {
  color: '#f59e0b',
  lineWidth: 1.5,
  label: '',
};

export function getTrendDirection(
  start: PriceTimePoint,
  end: PriceTimePoint,
  startAnchorKind: TrendAnchorKind
): TrendDirection | null {
  if (Number(start.time) === Number(end.time)) return null;
  const highTime = startAnchorKind === 'high' ? start.time : end.time;
  const lowTime = startAnchorKind === 'low' ? start.time : end.time;
  return Number(highTime) < Number(lowTime) ? 'TrendDOWN' : 'TrendUP';
}

export function getTrendColor(direction: TrendDirection): string {
  return direction === 'TrendDOWN' ? '#fda4af' : '#86efac';
}

export const DRAWING_COLOR_PRESETS: readonly string[] = [
  '#f59e0b',
  '#38bdf8',
  '#22c55e',
  '#f43f5e',
  '#a855f7',
  '#e2e8f0',
];

export const DRAWING_WIDTH_PRESETS: readonly number[] = [1, 1.5, 2, 3];

export const INITIAL_DRAWING_PRESETS: readonly DrawingPreset[] = [
  {
    id: 'preset-ray-ff-1h',
    name: 'FF 1h',
    kind: 'ray',
    color: '#38bdf8',
    lineWidth: 1,
    label: 'FF 1h',
  },
  {
    id: 'preset-ray-high-1d',
    name: 'High 1D',
    kind: 'ray',
    color: '#f43f5e',
    lineWidth: 2,
    label: 'High 1D',
  },
  {
    id: 'preset-rect-snr-4h',
    name: 'SNR 4h',
    kind: 'rectangle',
    color: '#22c55e',
    lineWidth: 1.5,
    label: 'SNR 4h',
  },
  {
    id: 'preset-rect-fvg-1h',
    name: 'FVG 1h',
    kind: 'rectangle',
    color: '#f59e0b',
    lineWidth: 1.5,
    label: 'FVG 1h',
  },
  {
    id: 'preset-seg-hlc',
    name: 'HLC level',
    kind: 'segment',
    color: '#a855f7',
    lineWidth: 1.5,
    label: 'HLC',
  },
];