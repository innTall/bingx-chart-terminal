import {
	getTrendColor,
	type DrawingObject,
} from '../../types/drawings';
import { TIMEFRAMES } from '../../config/watchlist';

const LS_PREFIX = 'rm_chart:drawings:v1:';
const MAX_OBJECTS_PER_SYMBOL = 20;
const MAX_TRENDS_PER_SYMBOL = 8;

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPriceTimePoint(
	value: unknown
): value is Record<string, unknown> & { time: number; price: number } {
	if (!isRecord(value)) return false;
	return (
		typeof value.time === 'number' &&
		Number.isFinite(value.time) &&
		value.time > 0 &&
		typeof value.price === 'number' &&
		Number.isFinite(value.price) &&
		value.price > 0
	);
}

function isValidDrawing(item: unknown): item is DrawingObject {
	if (!isRecord(item) || !isRecord(item.style)) return false;
	if (
		item.kind !== 'ray' &&
		item.kind !== 'rectangle' &&
		item.kind !== 'segment' &&
		item.kind !== 'trend' &&
		item.kind !== 'fibo' &&
		item.kind !== 'buy_sell'
	) {
		return false;
	}

	const style = item.style;
	const sourceTimeframe = item.sourceTimeframe;
	const validDirection =
		item.kind !== 'fibo' || item.direction === 'up' || item.direction === 'down';
	const validFiboAnchors =
		item.kind !== 'fibo' ||
		(item.end !== undefined &&
			typeof sourceTimeframe === 'string' &&
			TIMEFRAMES.includes(sourceTimeframe as (typeof TIMEFRAMES)[number]));
	const validBuySell =
		item.kind !== 'buy_sell' ||
		(item.side === 'buy' ||
			item.side === 'sell') &&
			typeof item.targetPrice === 'number' &&
			Number.isFinite(item.targetPrice) &&
			item.targetPrice > 0 &&
			typeof item.stopPrice === 'number' &&
			Number.isFinite(item.stopPrice) &&
			item.stopPrice > 0 &&
			isPriceTimePoint(item.start) &&
			(item.side === 'buy'
				? item.targetPrice > item.start.price && item.stopPrice < item.start.price
				: item.targetPrice < item.start.price && item.stopPrice > item.start.price) &&
			item.end !== undefined &&
			isPriceTimePoint(item.end) &&
			typeof sourceTimeframe === 'string' &&
			TIMEFRAMES.includes(sourceTimeframe as (typeof TIMEFRAMES)[number]);
	const trendDirection =
		item.kind === 'trend' &&
		(item.startAnchorKind === 'high' || item.startAnchorKind === 'low') &&
		isPriceTimePoint(item.start) &&
		isPriceTimePoint(item.end)
			? item.start.time === item.end.time
				? null
				: (item.startAnchorKind === 'high'
						? item.start.time < item.end.time
						: item.end.time < item.start.time)
					? 'TrendDOWN'
					: 'TrendUP'
			: null;
	const validTrend =
		item.kind !== 'trend' ||
		(item.startAnchorKind === 'high' || item.startAnchorKind === 'low') &&
			(item.trendDirection === 'TrendUP' || item.trendDirection === 'TrendDOWN') &&
			item.trendDirection === trendDirection &&
			item.end !== undefined &&
			typeof sourceTimeframe === 'string' &&
			TIMEFRAMES.includes(sourceTimeframe as (typeof TIMEFRAMES)[number]) &&
			item.style.color === getTrendColor(item.trendDirection);
	return (
		typeof item.id === 'string' &&
		item.id.length > 0 &&
		typeof item.symbol === 'string' &&
		item.symbol.length > 0 &&
		isPriceTimePoint(item.start) &&
		(item.end === undefined || isPriceTimePoint(item.end)) &&
		validDirection &&
		validFiboAnchors &&
		validBuySell &&
		validTrend &&
		(sourceTimeframe === undefined ||
			(typeof sourceTimeframe === 'string' &&
				TIMEFRAMES.includes(sourceTimeframe as (typeof TIMEFRAMES)[number]))) &&
		typeof style.color === 'string' &&
		style.color.length > 0 &&
		typeof style.lineWidth === 'number' &&
		Number.isFinite(style.lineWidth) &&
		style.lineWidth > 0 &&
		typeof style.label === 'string' &&
		(item.kind === 'trend' ? style.label === '' : style.label.trim().length > 0)
	);
}

function filterValidDrawings(items: unknown): DrawingObject[] {
	if (!Array.isArray(items)) return [];
	let trendCount = 0;
	return items.filter((item) => {
		if (!isValidDrawing(item)) return false;
		if (item.kind !== 'trend') return true;
		if (trendCount >= MAX_TRENDS_PER_SYMBOL) return false;
		trendCount += 1;
		return true;
	});
}

function getStorageKey(symbol: string): string {
	return `${LS_PREFIX}${symbol.trim().toUpperCase()}`;
}

export function loadDrawingsForSymbol(symbol: string): DrawingObject[] {
	try {
		const raw = window.localStorage.getItem(getStorageKey(symbol));
		if (!raw) return [];
		const parsed = JSON.parse(raw) as unknown;
		return filterValidDrawings(parsed).slice(0, MAX_OBJECTS_PER_SYMBOL);
	} catch {
		return [];
	}
}

export function saveDrawingsForSymbol(symbol: string, items: readonly DrawingObject[]): void {
	try {
		const bounded = filterValidDrawings(items).slice(0, MAX_OBJECTS_PER_SYMBOL);
		window.localStorage.setItem(getStorageKey(symbol), JSON.stringify(bounded));
	} catch {
		// Игнорируем возможные ошибки записи в localStorage (например, квота)
	}
}

export function clearDrawingsForSymbol(symbol: string): void {
	try {
		window.localStorage.removeItem(getStorageKey(symbol));
	} catch {
		// Keep the active chart responsive if localStorage is unavailable.
	}
}