import { normalizeBingxPerpetualSymbol } from '../../config/watchlist';

export type WatchlistMarkerColor = 'none' | 'green' | 'yellow' | 'red' | 'white';

const WATCHLIST_SYMBOLS_KEY = 'rm_chart:watchlist_symbols:v1';
const BAR_SPACING_KEY = 'rm_chart:bar_spacing:v1';
const MARKERS_KEY = 'rm_chart:watchlist_markers:v1';
const FRACTALS_VISIBLE_KEY = 'rm_chart:fractals_visible:v1';

const VALID_MARKERS: ReadonlySet<string> = new Set([
  'none',
  'green',
  'yellow',
  'red',
  'white',
]);

export function loadSavedBarSpacing(): number | null {
  try {
    const raw = window.localStorage.getItem(BAR_SPACING_KEY);
    if (!raw) return null;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
  } catch {
    return null;
  }
}

export function saveBarSpacing(spacing: number): void {
  if (!Number.isFinite(spacing) || spacing <= 0) return;
  try {
    window.localStorage.setItem(BAR_SPACING_KEY, String(spacing));
  } catch {
    // Игнорируем ошибки квоты/приватного режима
  }
}

export function loadFractalsVisible(): boolean {
	try {
		return window.localStorage.getItem(FRACTALS_VISIBLE_KEY) !== 'false';
	} catch {
		return true;
	}
}

export function saveFractalsVisible(visible: boolean): void {
	try {
		window.localStorage.setItem(FRACTALS_VISIBLE_KEY, String(visible));
	} catch {
		// Ignore storage errors in quota-limited or private browsing contexts.
	}
}

function normalizeSymbolList(values: readonly unknown[]): string[] {
  return [...new Set(values
    .map(normalizeBingxPerpetualSymbol)
    .filter((symbol): symbol is string => symbol !== null))];
}

export function loadWatchlistSymbols(defaultSymbols: readonly string[]): string[] {
  try {
    const raw = window.localStorage.getItem(WATCHLIST_SYMBOLS_KEY);
    const fallback = normalizeSymbolList(defaultSymbols);
    if (!raw) {
      window.localStorage.setItem(WATCHLIST_SYMBOLS_KEY, JSON.stringify(fallback));
      return fallback;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      window.localStorage.setItem(WATCHLIST_SYMBOLS_KEY, JSON.stringify(fallback));
      return fallback;
    }
    const normalized = normalizeSymbolList(Array.isArray(parsed) ? parsed : []);
    const result = normalized.length > 0 ? normalized : fallback;
    window.localStorage.setItem(WATCHLIST_SYMBOLS_KEY, JSON.stringify(result));
    return result;
  } catch {
    return normalizeSymbolList(defaultSymbols);
  }
}

export function saveWatchlistSymbols(symbols: readonly string[]): void {
  try {
    window.localStorage.setItem(
      WATCHLIST_SYMBOLS_KEY,
      JSON.stringify(normalizeSymbolList(symbols))
    );
  } catch {
    // Ignore storage errors in quota-limited or private browsing contexts.
  }
}

export function loadWatchlistMarkers(): Record<string, WatchlistMarkerColor> {
  try {
    const raw = window.localStorage.getItem(MARKERS_KEY);
    if (!raw) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      window.localStorage.setItem(MARKERS_KEY, '{}');
      return {};
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      window.localStorage.setItem(MARKERS_KEY, '{}');
      return {};
    }

    const result: Record<string, WatchlistMarkerColor> = {};
    for (const [symbol, val] of Object.entries(parsed as Record<string, unknown>)) {
      const normalized = normalizeBingxPerpetualSymbol(symbol);
      if (normalized && typeof val === 'string' && VALID_MARKERS.has(val)) {
        result[normalized] = val as WatchlistMarkerColor;
      }
    }
    window.localStorage.setItem(MARKERS_KEY, JSON.stringify(result));
    return result;
  } catch {
    return {};
  }
}

export function saveWatchlistMarkers(markers: Record<string, WatchlistMarkerColor>): void {
  try {
    const normalized: Record<string, WatchlistMarkerColor> = {};
    for (const [symbol, marker] of Object.entries(markers)) {
      const normalizedSymbol = normalizeBingxPerpetualSymbol(symbol);
      if (normalizedSymbol && VALID_MARKERS.has(marker)) {
        normalized[normalizedSymbol] = marker;
      }
    }
    window.localStorage.setItem(MARKERS_KEY, JSON.stringify(normalized));
  } catch {
    // Игнорируем ошибки хранилища
  }
}