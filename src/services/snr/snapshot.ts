// src/services/snr/snapshot.ts
import type {
	SnrSnapshot,
	SnrSnapshotCandle,
	SnrSnapshotEntry,
	SnrSnapshotOriginCandle,
	SnrSnapshotSelectedItem,
} from '../../types/snrSnapshot';
import { normalizeTimeframe, normalizeWatchlistSymbol } from '../../config/watchlist';

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNullableFiniteNumber(value: unknown): value is number | null {
	return value === null || (typeof value === 'number' && Number.isFinite(value));
}

function isSnapshotCandle(value: unknown): value is SnrSnapshotCandle {
	if (!isRecord(value)) return false;
	return (
		typeof value.index === 'number' &&
		Number.isInteger(value.index) &&
		(value.closed_index === null ||
			(typeof value.closed_index === 'number' &&
				Number.isInteger(value.closed_index) &&
				value.closed_index <= -1)) &&
		isNullableFiniteNumber(value.timestamp)
	);
}

function isOriginCandle(value: unknown): value is SnrSnapshotOriginCandle | null {
	if (value === null) return true;
	if (!isRecord(value) || !isSnapshotCandle(value)) return false;
	return (
		(value.role === 'fractal_pivot' || value.role === 'fvg_c2') &&
		(value.color === 'gray' || value.color === 'yellow')
	);
}

function isSelectedItem(value: unknown): value is SnrSnapshotSelectedItem {
	if (!isRecord(value) || !isRecord(value.snr_candles)) return false;
	const snrCandles = value.snr_candles;
	return (
		(value.source_kind === undefined ||
			value.source_kind === 'fractal' ||
			value.source_kind === 'fvg') &&
		(value.side === 'long' || value.side === 'short') &&
		typeof value.signal_type === 'string' &&
		(value.detail_type === null || typeof value.detail_type === 'string') &&
		isNullableFiniteNumber(value.candles_ago) &&
		isNullableFiniteNumber(value.entry) &&
		isNullableFiniteNumber(value.stop_loss) &&
		isNullableFiniteNumber(value.sl_percent) &&
		(snrCandles.color === 'blue' || snrCandles.color === 'red') &&
		isSnapshotCandle(snrCandles.kl_left) &&
		isSnapshotCandle(snrCandles.kl_right) &&
		isSnapshotCandle(snrCandles.formation) &&
		isOriginCandle(value.origin_candle)
	);
}

function parseSnapshotEntry(value: unknown): SnrSnapshotEntry | null {
	if (!isRecord(value)) return null;
	if (
		typeof value.symbol !== 'string' ||
		typeof value.timeframe !== 'string' ||
		typeof value.unclosed_candle_excluded !== 'boolean' ||
		!Array.isArray(value.selected)
	) {
		return null;
	}
	const symbol = normalizeWatchlistSymbol(value.symbol);
	const timeframe = normalizeTimeframe(value.timeframe);
	if (!symbol || !timeframe) return null;

	const selected: SnrSnapshotSelectedItem[] = [];
	for (const item of value.selected) {
		if (!isSelectedItem(item)) return null;
		selected.push(item);
	}

	return {
		symbol,
		timeframe,
		unclosed_candle_excluded: value.unclosed_candle_excluded,
		selected,
	};
}

export function parseSnrSnapshot(value: unknown): SnrSnapshot | null {
	if (!isRecord(value)) return null;
	if (
		typeof value.generated_at !== 'string' ||
		typeof value.unclosed_candle_excluded !== 'boolean' ||
		!isRecord(value.snapshots)
	) {
		return null;
	}

	const snapshots: Record<string, Record<string, SnrSnapshotEntry>> = {};
	for (const [rawSymbol, tfMap] of Object.entries(value.snapshots)) {
		if (!isRecord(tfMap)) return null;
		const symbol = normalizeWatchlistSymbol(rawSymbol);
		if (!symbol || Object.hasOwn(snapshots, symbol)) return null;
		const parsedTfMap: Record<string, SnrSnapshotEntry> = Object.create(null);
		for (const [tf, rawEntry] of Object.entries(tfMap)) {
			const entry = parseSnapshotEntry(rawEntry);
			const timeframe = normalizeTimeframe(tf);
			if (
				!entry ||
				entry.symbol !== symbol ||
				entry.timeframe !== timeframe ||
				Object.hasOwn(parsedTfMap, timeframe)
			) {
				return null;
			}
			parsedTfMap[timeframe] = entry;
		}
		snapshots[symbol] = parsedTfMap;
	}

	return {
		generated_at: value.generated_at,
		unclosed_candle_excluded: value.unclosed_candle_excluded,
		snapshots,
	};
}

export function selectSnrSnapshotEntry(
	snapshot: SnrSnapshot | null,
	symbol: string,
	timeframe: string,
): SnrSnapshotEntry | null {
	if (!snapshot) return null;
	const normSymbol = normalizeWatchlistSymbol(symbol);
	if (!normSymbol) return null;
	const byTf = snapshot.snapshots[normSymbol];
	if (!byTf) return null;
	return byTf[normalizeTimeframe(timeframe)] ?? null;
}

export async function fetchSnrSnapshot(): Promise<SnrSnapshot | null> {
	const response = await fetch('/api/snr-snapshot', { cache: 'no-store' });
	if (response.status === 404) return null;
	if (!response.ok) {
		throw new Error(`SNR snapshot read failed (${response.status})`);
	}

	const snapshot = parseSnrSnapshot((await response.json()) as unknown);
	if (!snapshot) throw new Error('Invalid snr_snapshot.json payload');
	return snapshot;
}