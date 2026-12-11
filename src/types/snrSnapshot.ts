export type SnrColor = 'blue' | 'red';
export type SnrOriginColor = 'gray' | 'yellow';

export interface SnrSnapshotCandle {
	index: number;
	closed_index: number | null;
	timestamp: number | null;
}

export interface SnrSnapshotOriginCandle extends SnrSnapshotCandle {
	role: 'fractal_pivot' | 'fvg_c2';
	color: SnrOriginColor;
}

export interface SnrSnapshotSelectedItem {
	side: 'long' | 'short';
	signal_type: string;
	detail_type: string | null;
	candles_ago: number | null;
	entry: number | null;
	stop_loss: number | null;
	sl_percent: number | null;
	snr_candles: {
		color: SnrColor;
		kl_left: SnrSnapshotCandle;
		kl_right: SnrSnapshotCandle;
		formation: SnrSnapshotCandle;
	};
	origin_candle: SnrSnapshotOriginCandle | null;
}

export interface SnrSnapshot {
	generated_at: string;
	symbol: string;
	timeframe: string;
	unclosed_candle_excluded: boolean;
	selected: SnrSnapshotSelectedItem[];
}
