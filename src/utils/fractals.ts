import type { Candle } from '../types/market';

export type FractalType = 'high' | 'low';

export interface Fractal {
	time: number;
	type: FractalType;
	price: number;
}

export function calculateFractals(candles: readonly Candle[]): Fractal[] {
	const fractals: Fractal[] = [];

	for (let i = 1; i < candles.length - 1; i += 1) {
		const previous = candles[i - 1];
		const current = candles[i];
		const next = candles[i + 1];
		if (!previous || !current || !next) continue;

		if (current.high > previous.high && current.high > next.high) {
			fractals.push({ time: current.time, type: 'high', price: current.high });
		}
		if (current.low < previous.low && current.low < next.low) {
			fractals.push({ time: current.time, type: 'low', price: current.low });
		}
	}

	return fractals;
}
