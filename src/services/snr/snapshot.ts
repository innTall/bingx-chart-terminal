import type {
	SnrSnapshot,
	SnrSnapshotCandle,
	SnrSnapshotOriginCandle,
	SnrSnapshotSelectedItem,
} from '../../types/snrSnapshot';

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
		(value.color === 'cyan' || value.color === 'pink')
	);
}

function isSelectedItem(value: unknown): value is SnrSnapshotSelectedItem {
	if (!isRecord(value) || !isRecord(value.snr_candles)) return false;
	const snrCandles = value.snr_candles;
	return (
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

export function parseSnrSnapshot(value: unknown): SnrSnapshot | null {
	if (!isRecord(value)) return null;
	if (
		typeof value.generated_at !== 'string' ||
		typeof value.symbol !== 'string' ||
		typeof value.timeframe !== 'string' ||
		typeof value.unclosed_candle_excluded !== 'boolean' ||
		!Array.isArray(value.selected)
	) {
		return null;
	}

	const selected: SnrSnapshotSelectedItem[] = [];
	for (const item of value.selected) {
		if (!isSelectedItem(item)) return null;
		selected.push(item);
	}

	return {
		generated_at: value.generated_at,
		symbol: value.symbol,
		timeframe: value.timeframe,
		unclosed_candle_excluded: value.unclosed_candle_excluded,
		selected,
	};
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
