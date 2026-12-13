export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 5 * 60,
  '15m': 15 * 60,
  '1h': 60 * 60,
  '4h': 4 * 60 * 60,
  '1d': 24 * 60 * 60,
};

export interface BingxConfig {
  directBaseUrl: string;
  proxyBaseUrl?: string;
  klinesLimit: number;
  requestTimeoutMs: number;
}

export const TIMEFRAMES: readonly Timeframe[] = [
  '1m',
  '5m',
  '15m',
  '1h',
  '4h',
  '1d',
];

export const BINGX_CONFIG: BingxConfig = {
  directBaseUrl: 'https://open-api.bingx.com',
  // Для локальной разработки в Chrome через Vite proxy можно задать '/bingx'
  proxyBaseUrl: '/bingx',
  klinesLimit: 500,
  requestTimeoutMs: 8000,
};

export const WATCHLIST_SYMBOLS: readonly string[] = ['BTC-USDT',];

/** Преобразует 'BTC-USDT' в чистое имя 'BTC' для отображения в UI */
export function toDisplaySymbol(apiSymbol: string): string {
  const normalized = apiSymbol.trim().toUpperCase();
  const dashIndex = normalized.indexOf('-');
  return dashIndex > 0 ? normalized.slice(0, dashIndex) : normalized;
}

export function normalizeWatchlistSymbol(symbol: string): string | null {
  const normalized = symbol.trim().toUpperCase().replaceAll('/', '-');
  const contractSymbol = normalized.includes('-') ? normalized : `${normalized}-USDT`;
  return /^[A-Z0-9]+-USDT$/.test(contractSymbol) ? contractSymbol : null;
}

export function normalizeTimeframe(timeframe: string): string {
  return timeframe.trim().toLowerCase();
}