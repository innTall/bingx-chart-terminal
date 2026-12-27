import {
  normalizeBingxPerpetualSymbol,
  toDisplaySymbol,
  WATCHLIST_SYMBOLS,
} from '../../config/watchlist';
import { bingxGet } from './http';

export interface MarketSymbolItem {
  /** Контрактный символ для API BingX, например 'BTC-USDT' */
  symbol: string;
  /** Чистое имя для UI, например 'BTC' */
  label: string;
  /** Актуальная цена */
  price: number | null;
  /** Minimum valid price increment when provided by the exchange. */
  tickSize?: number | null;
}

function toOptionalPositiveNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function toContractTickSize(row: Record<string, unknown>): number | null {
  const explicitTick = toOptionalPositiveNumber(row.tickSize ?? row.priceTick);
  if (explicitTick !== null) return explicitTick;
  const rawPrecision = row.pricePrecision;
  const precision =
    typeof rawPrecision === 'number'
      ? rawPrecision
      : typeof rawPrecision === 'string' && rawPrecision.trim().length > 0
        ? Number(rawPrecision)
        : Number.NaN;
  return Number.isInteger(precision) && precision >= 0 && precision <= 12
    ? 10 ** -precision
    : null;
}

export async function fetchBingxContracts(
  symbols: readonly string[] = WATCHLIST_SYMBOLS,
  signal?: AbortSignal
): Promise<MarketSymbolItem[]> {
  const normalizedSymbols = [...new Set(
    symbols
      .map(normalizeBingxPerpetualSymbol)
      .filter((symbol): symbol is string => symbol !== null)
  )];
  if (normalizedSymbols.length === 0) return [];
  const filterSet = new Set(normalizedSymbols);

  const rawData = await bingxGet<unknown>(
    '/openApi/swap/v2/quote/contracts',
    normalizedSymbols.length === 1 ? { symbol: normalizedSymbols[0] } : undefined,
    signal
  );

  const list = Array.isArray(rawData)
    ? rawData
    : rawData &&
        typeof rawData === 'object' &&
        'contracts' in rawData &&
        Array.isArray((rawData as { contracts: unknown[] }).contracts)
      ? (rawData as { contracts: unknown[] }).contracts
      : [];

  const items: MarketSymbolItem[] = [];

  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const rawSymbol = normalizeBingxPerpetualSymbol(row.symbol);

    if (!rawSymbol) continue;
    if (filterSet.size > 0 && !filterSet.has(rawSymbol)) continue;

    const price = toOptionalPositiveNumber(
      row.lastPrice ?? row.price ?? row.markPrice ?? row.indexPrice
    );

    items.push({
      symbol: rawSymbol,
      label: toDisplaySymbol(rawSymbol),
      price,
      tickSize: toContractTickSize(row),
    });
  }

  if (items.length === 0) {
    return normalizedSymbols.map((normalized) => ({
      symbol: normalized,
      label: toDisplaySymbol(normalized),
      price: null,
      tickSize: null,
    }));
  }

  return items;
}

/** Загружает актуальные цены по списку символов */
export async function fetchBingxPrices(
  symbols: readonly string[] = WATCHLIST_SYMBOLS,
  signal?: AbortSignal
): Promise<Record<string, number>> {
  const targetSet = new Set(
    symbols
      .map(normalizeBingxPerpetualSymbol)
      .filter((symbol): symbol is string => symbol !== null)
  );
  const prices: Record<string, number> = {};

  if (targetSet.size === 0) return prices;

  const rawData = await bingxGet<unknown>(
    '/openApi/swap/v2/quote/ticker',
    targetSet.size === 1 ? { symbol: Array.from(targetSet)[0] } : undefined,
    signal
  );

  const list = Array.isArray(rawData)
    ? rawData
    : rawData && typeof rawData === 'object'
      ? [rawData]
      : [];

  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const rawSymbol = normalizeBingxPerpetualSymbol(row.symbol);

    if (!rawSymbol || !targetSet.has(rawSymbol)) continue;

    const price = toOptionalPositiveNumber(
      row.lastPrice ?? row.price ?? row.c ?? row.markPrice
    );

    if (price !== null) {
      prices[rawSymbol] = price;
    }
  }

  return prices;
}