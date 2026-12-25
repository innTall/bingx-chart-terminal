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

export function normalizeWatchlistSymbol(input: string): string {
  const compact = input.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!compact) return '';
  return compact.endsWith('USDT') ? compact : `${compact}-USDT`;
}

export function loadWatchlistSymbols(defaultSymbols: readonly string[]): string[] {
  try {
    const raw = window.localStorage.getItem(WATCHLIST_SYMBOLS_KEY);
    if (!raw) return [...defaultSymbols];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...defaultSymbols];

    const normalized = parsed
      .filter((value): value is string => typeof value === 'string')
      .map(normalizeWatchlistSymbol)
      .filter((symbol) => symbol.length > 0);
    return normalized.length > 0 ? [...new Set(normalized)] : [...defaultSymbols];
  } catch {
    return [...defaultSymbols];
  }
}

export function saveWatchlistSymbols(symbols: readonly string[]): void {
  try {
    window.localStorage.setItem(
      WATCHLIST_SYMBOLS_KEY,
      JSON.stringify([...new Set(symbols.map(normalizeWatchlistSymbol).filter(Boolean))])
    );
  } catch {
    // Ignore storage errors in quota-limited or private browsing contexts.
  }
}

export function loadWatchlistMarkers(): Record<string, WatchlistMarkerColor> {
  try {
    const raw = window.localStorage.getItem(MARKERS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};

    const result: Record<string, WatchlistMarkerColor> = {};
    for (const [symbol, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof symbol === 'string' && typeof val === 'string' && VALID_MARKERS.has(val)) {
        result[symbol.toUpperCase()] = val as WatchlistMarkerColor;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveWatchlistMarkers(markers: Record<string, WatchlistMarkerColor>): void {
  try {
    window.localStorage.setItem(MARKERS_KEY, JSON.stringify(markers));
  } catch {
    // Игнорируем ошибки хранилища
  }
}