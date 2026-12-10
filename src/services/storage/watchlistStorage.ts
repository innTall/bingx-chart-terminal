const BINGX_WATCHLIST_PRICES_KEY = 'rm_chart:watchlist_prices:v1:bingx';

export function loadWatchlistPrices(): Record<string, number> {
	try {
		const raw = window.localStorage.getItem(BINGX_WATCHLIST_PRICES_KEY);
		if (!raw) return {};

		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

		const prices: Record<string, number> = {};
		for (const [symbol, price] of Object.entries(parsed)) {
			if (Number.isFinite(price) && typeof price === 'number' && price > 0) {
				prices[symbol.trim().toUpperCase()] = price;
			}
		}
		return prices;
	} catch (error) {
		console.error('Failed to load cached watchlist prices', error);
		return {};
	}
}

export function saveWatchlistPrices(
	prices: Record<string, number>,
	symbols: readonly string[]
): void {
	const activeSymbols = new Set(symbols.map((symbol) => symbol.trim().toUpperCase()));
	const activePrices: Record<string, number> = {};
	for (const [symbol, price] of Object.entries(prices)) {
		const normalized = symbol.trim().toUpperCase();
		if (activeSymbols.has(normalized) && Number.isFinite(price) && price > 0) {
			activePrices[normalized] = price;
		}
	}

	try {
		window.localStorage.setItem(BINGX_WATCHLIST_PRICES_KEY, JSON.stringify(activePrices));
	} catch (error) {
		console.error('Failed to save cached watchlist prices', error);
	}
}
