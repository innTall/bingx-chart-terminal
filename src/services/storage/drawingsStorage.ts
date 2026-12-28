import type { DrawingObject } from '../../types/drawings';
import {
	normalizeBingxPerpetualSymbol,
	TIMEFRAMES,
} from '../../config/watchlist';

const LS_PREFIX = 'rm_chart:drawings:v1:';
const SESSION_TREND_PREFIX = 'rm_chart:trend:v1:';
const MAX_OBJECTS_PER_SYMBOL = 20;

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

function hasLabel(item: unknown): item is DrawingObject {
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
		(item.kind !== 'fibo' && item.kind !== 'trend') ||
		item.direction === 'up' || item.direction === 'down';
	const validFiboAnchors =
		item.kind !== 'fibo' ||
		(item.end !== undefined &&
			typeof sourceTimeframe === 'string' &&
			TIMEFRAMES.includes(sourceTimeframe as (typeof TIMEFRAMES)[number]));
	const validTrendAnchors =
		item.kind !== 'trend' ||
		(item.end !== undefined &&
			isPriceTimePoint(item.end) &&
			typeof sourceTimeframe === 'string' &&
			TIMEFRAMES.includes(sourceTimeframe as (typeof TIMEFRAMES)[number]) &&
			(item.direction === 'up' || item.direction === 'down'));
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
			(item.tp1Price === undefined ||
				(typeof item.tp1Price === 'number' &&
					Number.isFinite(item.tp1Price) &&
					item.tp1Price > 0 &&
					item.tp1Price > Math.min(item.start.price, item.targetPrice) &&
					item.tp1Price < Math.max(item.start.price, item.targetPrice))) &&
			(item.side === 'buy'
				? item.targetPrice > item.start.price && item.stopPrice < item.start.price
				: item.targetPrice < item.start.price && item.stopPrice > item.start.price) &&
			item.end !== undefined &&
			isPriceTimePoint(item.end) &&
			typeof sourceTimeframe === 'string' &&
			TIMEFRAMES.includes(sourceTimeframe as (typeof TIMEFRAMES)[number]);
	return (
		typeof item.id === 'string' &&
		item.id.length > 0 &&
		normalizeBingxPerpetualSymbol(item.symbol) !== null &&
		isPriceTimePoint(item.start) &&
		(item.end === undefined || isPriceTimePoint(item.end)) &&
		validDirection &&
		validFiboAnchors &&
		validTrendAnchors &&
		validBuySell &&
		(sourceTimeframe === undefined ||
			(typeof sourceTimeframe === 'string' &&
				TIMEFRAMES.includes(sourceTimeframe as (typeof TIMEFRAMES)[number]))) &&
		typeof style.color === 'string' &&
		style.color.length > 0 &&
		typeof style.lineWidth === 'number' &&
		Number.isFinite(style.lineWidth) &&
		style.lineWidth > 0 &&
		typeof style.label === 'string' &&
		style.label.trim().length > 0
	);
}

function filterLabeledDrawings(items: unknown): DrawingObject[] {
	if (!Array.isArray(items)) return [];
	return items.filter(hasLabel);
}

function normalizeDrawings(items: unknown): DrawingObject[] {
	const normalized: DrawingObject[] = [];
	for (const item of filterLabeledDrawings(items)) {
		if (item.source === 'auto') continue;
		const symbol = normalizeBingxPerpetualSymbol(item.symbol);
		if (!symbol) continue;
		const normalizedItem: DrawingObject =
			item.kind === 'buy_sell'
				? {
						...item,
						symbol,
						tp1Price:
							item.tp1Price ?? (item.start.price + (item.targetPrice ?? item.start.price)) / 2,
					}
				: { ...item, symbol };
		if (normalizedItem.kind === 'buy_sell') {
			for (let index = normalized.length - 1; index >= 0; index -= 1) {
				if (
					normalized[index]?.kind === 'buy_sell' &&
					normalized[index]?.symbol === symbol
				) {
					normalized.splice(index, 1);
				}
			}
		}
		normalized.push(normalizedItem);
	}
	return normalized;
}

function getStorageKey(symbol: string): string | null {
	const normalized = normalizeBingxPerpetualSymbol(symbol);
	return normalized ? `${LS_PREFIX}${normalized}` : null;
}

export function migrateDrawingStorageSymbols(): void {
	try {
		const drawingKeys: string[] = [];
		const drawingsBySymbol = new Map<string, DrawingObject[]>();
		for (let index = 0; index < window.localStorage.length; index += 1) {
			const key = window.localStorage.key(index);
			if (!key?.startsWith(LS_PREFIX)) continue;
			drawingKeys.push(key);

			let drawings: DrawingObject[] = [];
			try {
				const raw = window.localStorage.getItem(key);
				drawings = raw ? normalizeDrawings(JSON.parse(raw) as unknown) : [];
			} catch {
				continue;
			}

			for (const drawing of drawings) {
				const grouped = drawingsBySymbol.get(drawing.symbol) ?? [];
				if (!grouped.some((existing) => existing.id === drawing.id)) {
					grouped.push(drawing);
					drawingsBySymbol.set(drawing.symbol, grouped);
				}
			}
		}

		const targetKeys = new Set<string>();
		for (const [symbol, drawings] of drawingsBySymbol) {
			const key = `${LS_PREFIX}${symbol}`;
			window.localStorage.setItem(
				key,
				JSON.stringify(normalizeDrawings(drawings).slice(0, MAX_OBJECTS_PER_SYMBOL))
			);
			targetKeys.add(key);
		}
		for (const key of drawingKeys) {
			if (!targetKeys.has(key)) window.localStorage.removeItem(key);
		}
	} catch {
		// Keep the terminal usable when localStorage is unavailable.
	}
}

export function loadDrawingsForSymbol(symbol: string): DrawingObject[] {
	try {
		const key = getStorageKey(symbol);
		if (!key) return [];
		const raw = window.localStorage.getItem(key);
		if (!raw) return [];
		const parsed = JSON.parse(raw) as unknown;
		return normalizeDrawings(parsed).slice(0, MAX_OBJECTS_PER_SYMBOL);
	} catch {
		return [];
	}
}

export function loadAllBuySellDrawings(): DrawingObject[] {
	try {
		const setups: DrawingObject[] = [];
		for (let index = 0; index < window.localStorage.length; index += 1) {
			const key = window.localStorage.key(index);
			if (!key?.startsWith(LS_PREFIX)) continue;
			const symbol = key.slice(LS_PREFIX.length);
			setups.push(
				...loadDrawingsForSymbol(symbol).filter(
					(drawing) => drawing.kind === 'buy_sell'
				)
			);
		}
		return setups;
	} catch {
		return [];
	}
}

export function loadTrendDrawingsForSymbol(symbol: string): DrawingObject[] {
	try {
		const normalized = normalizeBingxPerpetualSymbol(symbol);
		if (!normalized) return [];
		const raw = window.sessionStorage.getItem(`${SESSION_TREND_PREFIX}${normalized}`);
		if (!raw) return [];
		return normalizeDrawings(JSON.parse(raw) as unknown)
			.filter((item) => item.kind === 'trend')
			.slice(0, MAX_OBJECTS_PER_SYMBOL);
	} catch {
		return [];
	}
}

export function saveTrendDrawingsForSymbol(symbol: string, items: readonly DrawingObject[]): void {
	try {
		const normalized = normalizeBingxPerpetualSymbol(symbol);
		if (!normalized) return;
		const bounded = normalizeDrawings(items)
			.filter((item) => item.kind === 'trend')
			.slice(0, MAX_OBJECTS_PER_SYMBOL);
		window.sessionStorage.setItem(`${SESSION_TREND_PREFIX}${normalized}`, JSON.stringify(bounded));
	} catch {
		// Keep the terminal usable when sessionStorage is unavailable.
	}
}

export function clearTrendDrawingsForSymbol(symbol: string): void {
	try {
		const normalized = normalizeBingxPerpetualSymbol(symbol);
		if (normalized) window.sessionStorage.removeItem(`${SESSION_TREND_PREFIX}${normalized}`);
	} catch {
		// Keep the terminal usable when sessionStorage is unavailable.
	}
}

export function saveDrawingsForSymbol(symbol: string, items: readonly DrawingObject[]): void {
	try {
		const key = getStorageKey(symbol);
		if (!key) return;
		// В постоянную память символа пишем только элементы с текстовой меткой
		const bounded = normalizeDrawings(items)
			.filter((item) => item.source !== 'auto')
			.slice(0, MAX_OBJECTS_PER_SYMBOL);
		window.localStorage.setItem(key, JSON.stringify(bounded));
	} catch {
		// Игнорируем возможные ошибки записи в localStorage (например, квота)
	}
}

export function clearDrawingsForSymbol(symbol: string): void {
	try {
		const key = getStorageKey(symbol);
		if (key) window.localStorage.removeItem(key);
		const normalized = normalizeBingxPerpetualSymbol(symbol);
		if (normalized) window.sessionStorage.removeItem(`${SESSION_TREND_PREFIX}${normalized}`);
	} catch {
		// Keep the active chart responsive if localStorage is unavailable.
	}
}