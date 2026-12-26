import {
	normalizeBingxPerpetualSymbol,
	TIMEFRAME_SECONDS,
	type Timeframe,
} from '../config/watchlist';
import type {
	AutoRaidDirection,
	DrawingObject,
} from '../types/drawings';
import { calculateFractals, type Fractal } from '../utils/fractals';
import { fetchBingxKlines } from './bingx/klines';

export type AutoKeyLevelTimeframe = '1d' | '4h';
export type AutoMarkupStatus = 'idle' | 'running' | 'ready' | 'paused' | 'error';

export interface AutoTimeframeMetadata {
	lastClosedCandleTime: number | null;
	lastRaidDirection: AutoRaidDirection | null;
}

export interface AutoMarkupState {
	symbol: string;
	drawings: DrawingObject[];
	timeframes: Record<AutoKeyLevelTimeframe, AutoTimeframeMetadata>;
	computedAt: number | null;
	status: AutoMarkupStatus;
	requestId: number | null;
	enabled: boolean;
}

export interface AutoKeyLevelsResult {
	drawings: DrawingObject[];
	timeframes: AutoMarkupState['timeframes'];
	computedAt: number;
}

const STORAGE_PREFIX = 'bingx_auto_markup:';
const TIMEFRAMES: readonly AutoKeyLevelTimeframe[] = ['1d', '4h'];
const MAX_RAID_SEGMENTS_PER_TIMEFRAME = 100;

function emptyTimeframeMetadata(): AutoTimeframeMetadata {
	return { lastClosedCandleTime: null, lastRaidDirection: null };
}

export function createEmptyAutoMarkupState(symbol: string): AutoMarkupState {
	return {
		symbol,
		drawings: [],
		timeframes: {
			'1d': emptyTimeframeMetadata(),
			'4h': emptyTimeframeMetadata(),
		},
		computedAt: null,
		status: 'idle',
		requestId: null,
		enabled: false,
	};
}

function storageKey(symbol: string): string {
	const normalized = normalizeBingxPerpetualSymbol(symbol);
	if (!normalized) throw new Error(`Invalid BingX perpetual symbol "${symbol}".`);
	return `${STORAGE_PREFIX}${normalized}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isTimeframeMetadata(value: unknown): value is AutoTimeframeMetadata {
	return isRecord(value) &&
		(value.lastClosedCandleTime === null ||
			(typeof value.lastClosedCandleTime === 'number' &&
				Number.isFinite(value.lastClosedCandleTime))) &&
		(value.lastRaidDirection === null ||
			value.lastRaidDirection === 'high' ||
			value.lastRaidDirection === 'low');
}

function isAutoDrawing(value: unknown, symbol: string): value is DrawingObject {
	if (!isRecord(value) || value.source !== 'auto' || value.symbol !== symbol) return false;
	if (
		typeof value.id !== 'string' ||
		(value.kind !== 'ray' && value.kind !== 'segment') ||
		(value.sourceTimeframe !== '1d' && value.sourceTimeframe !== '4h') ||
		!isRecord(value.start) ||
		typeof value.start.time !== 'number' ||
		typeof value.start.price !== 'number' ||
		!Number.isFinite(value.start.time) ||
		!Number.isFinite(value.start.price) ||
		!isRecord(value.style) ||
		typeof value.style.color !== 'string' ||
		typeof value.style.label !== 'string' ||
		typeof value.style.lineWidth !== 'number' ||
		!Number.isFinite(value.style.lineWidth) ||
		!isRecord(value.autoMetadata)
	) {
		return false;
	}
	if (
		value.autoMetadata.levelType !== 'FH' &&
		value.autoMetadata.levelType !== 'FL' &&
		value.autoMetadata.levelType !== 'Raid'
	) {
		return false;
	}
	if (
		value.autoMetadata.direction !== undefined &&
		value.autoMetadata.direction !== 'high' &&
		value.autoMetadata.direction !== 'low'
	) {
		return false;
	}
	if (
		value.autoMetadata.reRaid !== undefined &&
		typeof value.autoMetadata.reRaid !== 'boolean'
	) {
		return false;
	}
	if (
		value.autoMetadata.fractalTime !== undefined &&
		(typeof value.autoMetadata.fractalTime !== 'number' ||
			!Number.isFinite(value.autoMetadata.fractalTime))
	) {
		return false;
	}
	if (value.kind === 'segment') {
		return isRecord(value.end) &&
			typeof value.end.time === 'number' &&
			typeof value.end.price === 'number' &&
			Number.isFinite(value.end.time) &&
			Number.isFinite(value.end.price) &&
			value.autoMetadata.levelType === 'Raid';
	}
	return value.autoMetadata.levelType === 'FH' || value.autoMetadata.levelType === 'FL';
}

function isAutoMarkupState(value: unknown, symbol: string): value is AutoMarkupState {
	if (!isRecord(value) || value.symbol !== symbol || !Array.isArray(value.drawings)) {
		return false;
	}
	const timeframes = value.timeframes;
	return isRecord(timeframes) &&
		isTimeframeMetadata(timeframes['1d']) &&
		isTimeframeMetadata(timeframes['4h']) &&
		(value.computedAt === null ||
			(typeof value.computedAt === 'number' && Number.isFinite(value.computedAt))) &&
		(value.status === 'idle' ||
			value.status === 'running' ||
			value.status === 'ready' ||
			value.status === 'paused' ||
			value.status === 'error') &&
		(value.requestId === null ||
			(typeof value.requestId === 'number' && Number.isSafeInteger(value.requestId))) &&
		typeof value.enabled === 'boolean' &&
		value.drawings.every((drawing) => isAutoDrawing(drawing, symbol));
}

export function loadAutoMarkupState(symbol: string): AutoMarkupState {
	const normalized = normalizeBingxPerpetualSymbol(symbol);
	if (!normalized) throw new Error(`Invalid BingX perpetual symbol "${symbol}".`);

	const raw = window.sessionStorage.getItem(storageKey(normalized));
	if (!raw) return createEmptyAutoMarkupState(normalized);
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw) as unknown;
	} catch {
		throw new Error(`Auto markup for ${normalized} contains invalid session data.`);
	}
	if (!isAutoMarkupState(parsed, normalized)) {
		throw new Error(`Auto markup for ${normalized} has an invalid stored shape.`);
	}
	return parsed;
}

export function saveAutoMarkupState(state: AutoMarkupState): void {
	const normalized = normalizeBingxPerpetualSymbol(state.symbol);
	if (!normalized) throw new Error(`Invalid BingX perpetual symbol "${state.symbol}".`);
	window.sessionStorage.setItem(
		storageKey(normalized),
		JSON.stringify({ ...state, symbol: normalized })
	);
}

export function removeAutoMarkupState(symbol: string): void {
	window.sessionStorage.removeItem(storageKey(symbol));
}

function makeLevelDrawing(
	symbol: string,
	timeframe: AutoKeyLevelTimeframe,
	fractal: Fractal
): DrawingObject {
	const isHigh = fractal.type === 'high';
	return {
		id: `auto_${timeframe}_${fractal.type}_${fractal.time}`,
		symbol,
		source: 'auto',
		autoMetadata: { levelType: isHigh ? 'FH' : 'FL' },
		kind: 'ray',
		sourceTimeframe: timeframe,
		start: { time: fractal.time as DrawingObject['start']['time'], price: fractal.price },
		style: {
			color: '#f8fafc',
			lineWidth: timeframe === '1d' ? 3 : 2,
			lineStyle: 'dotted',
			label: `${isHigh ? 'H' : 'L'} ${timeframe} A`,
		},
	};
}

function makeRaidDrawing(
	symbol: string,
	timeframe: AutoKeyLevelTimeframe,
	direction: AutoRaidDirection,
	candleTime: number,
	price: number,
	fractalTime: number,
	reRaid: boolean
): DrawingObject {
	const seconds = TIMEFRAME_SECONDS[timeframe];
	return {
		id: `auto_${timeframe}_raid_${direction}_${candleTime}`,
		symbol,
		source: 'auto',
		autoMetadata: { levelType: 'Raid', direction, fractalTime, reRaid },
		kind: 'segment',
		sourceTimeframe: timeframe,
		start: { time: candleTime as DrawingObject['start']['time'], price },
		end: {
			time: (candleTime + seconds) as DrawingObject['start']['time'],
			price,
		},
		style: {
			color: '#a16207',
			lineWidth: timeframe === '1d' ? 3 : 2,
			lineStyle: 'dotted',
			label: `Raid ${timeframe} A`,
		},
	};
}

function getClosedCandles(
	candles: Awaited<ReturnType<typeof fetchBingxKlines>>,
	timeframe: AutoKeyLevelTimeframe,
	nowSeconds: number
) {
	const duration = TIMEFRAME_SECONDS[timeframe];
	return candles.filter((candle) => Number(candle.time) + duration <= nowSeconds);
}

function fractalInsideCorridor(
	fractal: Fractal,
	timeframe: AutoKeyLevelTimeframe,
	corridor?: { low: number; high: number }
): boolean {
	if (timeframe !== '4h') return true;
	if (!corridor) return false;
	return fractal.price > corridor.low && fractal.price < corridor.high;
}

function pickLevel(
	fractals: readonly Fractal[],
	type: 'high' | 'low',
	timeframe: AutoKeyLevelTimeframe,
	currentPrice: number,
	corridor: { low: number; high: number } | undefined,
	beyondPrice?: number,
	raidedFractals: ReadonlySet<string> = new Set()
): Fractal | null {
	const eligible = fractals.filter((fractal) => {
		if (fractal.type !== type || !fractalInsideCorridor(fractal, timeframe, corridor)) {
			return false;
		}
		if (type === 'high' && fractal.price <= currentPrice) return false;
		if (type === 'low' && fractal.price >= currentPrice) return false;
		if (raidedFractals.has(`${fractal.type}_${fractal.time}`)) return false;
		if (beyondPrice !== undefined) {
			if (type === 'high' && fractal.price <= beyondPrice) return false;
			if (type === 'low' && fractal.price >= beyondPrice) return false;
		}
		return true;
	});
	if (beyondPrice !== undefined) {
		eligible.sort((a, b) =>
			type === 'high' ? a.price - b.price : b.price - a.price
		);
	} else {
		eligible.sort((a, b) => b.time - a.time);
	}
	return eligible[0] ?? null;
}

function calculateTimeframe(
	symbol: string,
	timeframe: AutoKeyLevelTimeframe,
	candles: Awaited<ReturnType<typeof fetchBingxKlines>>,
	previousDrawings: readonly DrawingObject[],
	previousMetadata: AutoTimeframeMetadata,
	currentPrice: number,
	corridor?: { low: number; high: number }
): { drawings: DrawingObject[]; metadata: AutoTimeframeMetadata } {
	const nowSeconds = Math.floor(Date.now() / 1000);
	const closedCandles = getClosedCandles(candles, timeframe, nowSeconds);
	const lastClosedCandleTime = closedCandles[closedCandles.length - 1]?.time ?? null;
	const fractals = calculateFractals(closedCandles);
	const currentRays = previousDrawings.filter(
		(drawing) =>
			drawing.sourceTimeframe === timeframe &&
			drawing.kind === 'ray' &&
			(drawing.autoMetadata?.levelType === 'FH' ||
				drawing.autoMetadata?.levelType === 'FL')
	);
	const breakouts: Array<{
		direction: AutoRaidDirection;
		time: number;
		price: number;
		fractalTime: number;
	}> = [];

	if (previousMetadata.lastClosedCandleTime !== null) {
		for (const ray of currentRays) {
			const levelType = ray.autoMetadata?.levelType;
			const direction: AutoRaidDirection | null =
				levelType === 'FH' ? 'high' : levelType === 'FL' ? 'low' : null;
			if (!direction) continue;
			const lastClosedCandleTime = previousMetadata.lastClosedCandleTime;
			const breakout = closedCandles.find(
				(candle) =>
					lastClosedCandleTime !== null &&
					candle.time > lastClosedCandleTime &&
					(direction === 'high'
						? candle.high > ray.start.price
						: candle.low < ray.start.price)
			);
			if (breakout) {
				breakouts.push({
					direction,
					time: breakout.time,
					price: ray.start.price,
					fractalTime: Number(ray.start.time),
				});
			}
		}
	}

	const hasOppositeBreakouts =
		new Set(breakouts.map((breakout) => breakout.direction)).size > 1;
	const nextLastRaidDirection = hasOppositeBreakouts
		? null
		: breakouts[0]
			? breakouts[0].direction
			: previousMetadata.lastRaidDirection;
	const raidDrawings = previousDrawings.filter(
		(drawing) =>
			drawing.sourceTimeframe === timeframe &&
			drawing.kind === 'segment' &&
			drawing.autoMetadata?.levelType === 'Raid'
	);
	const newRaids = breakouts.map((breakout) =>
		makeRaidDrawing(
			symbol,
			timeframe,
			breakout.direction,
			breakout.time,
			breakout.price,
			breakout.fractalTime,
			!hasOppositeBreakouts &&
				previousMetadata.lastRaidDirection === breakout.direction
		)
	);
	const raidedFractals = new Set<string>([
		...raidDrawings.flatMap((drawing) =>
			drawing.autoMetadata?.fractalTime === undefined ||
			drawing.autoMetadata.direction === undefined
				? []
				: [`${drawing.autoMetadata.direction}_${drawing.autoMetadata.fractalTime}`]
		),
		...breakouts.map((breakout) => `${breakout.direction}_${breakout.fractalTime}`),
	]);

	const highBreakout = breakouts.find((breakout) => breakout.direction === 'high');
	const lowBreakout = breakouts.find((breakout) => breakout.direction === 'low');
	const high = pickLevel(
		fractals,
		'high',
		timeframe,
		currentPrice,
		corridor,
		highBreakout?.price,
		raidedFractals
	);
	const low = pickLevel(
		fractals,
		'low',
		timeframe,
		currentPrice,
		corridor,
		lowBreakout?.price,
		raidedFractals
	);

	return {
		drawings: [
			...raidDrawings.slice(-MAX_RAID_SEGMENTS_PER_TIMEFRAME + newRaids.length),
			...newRaids,
			...(high ? [makeLevelDrawing(symbol, timeframe, high)] : []),
			...(low ? [makeLevelDrawing(symbol, timeframe, low)] : []),
		],
		metadata: { lastClosedCandleTime, lastRaidDirection: nextLastRaidDirection },
	};
}

export async function calculateAutoKeyLevels(
	state: AutoMarkupState,
	signal: AbortSignal
): Promise<AutoKeyLevelsResult> {
	const [dailyCandles, fourHourCandles] = await Promise.all(
		TIMEFRAMES.map((timeframe) =>
			fetchBingxKlines({
				symbol: state.symbol,
				interval: timeframe as Timeframe,
				limit: 500,
				signal,
			})
		)
	);
	if (signal.aborted) throw new DOMException('Auto calculation was cancelled.', 'AbortError');

	const currentPrice =
		fourHourCandles[fourHourCandles.length - 1]?.close ??
		dailyCandles[dailyCandles.length - 1]?.close;
	if (currentPrice === undefined) {
		throw new Error(`No market candles were returned for ${state.symbol}.`);
	}

	const daily = calculateTimeframe(
		state.symbol,
		'1d',
		dailyCandles,
		state.drawings,
		state.timeframes['1d'],
		currentPrice
	);
	const dailyHigh = daily.drawings.find(
		(drawing) => drawing.autoMetadata?.levelType === 'FH' && drawing.kind === 'ray'
	)?.start.price;
	const dailyLow = daily.drawings.find(
		(drawing) => drawing.autoMetadata?.levelType === 'FL' && drawing.kind === 'ray'
	)?.start.price;
	const corridor =
		dailyHigh !== undefined && dailyLow !== undefined && dailyLow < dailyHigh
			? { low: dailyLow, high: dailyHigh }
			: undefined;

	const fourHour = calculateTimeframe(
		state.symbol,
		'4h',
		fourHourCandles,
		state.drawings,
		state.timeframes['4h'],
		currentPrice,
		corridor
	);
	const dailyDrawings = daily.drawings;
	const fourHourDrawings = fourHour.drawings.filter(
		(drawing) =>
			drawing.kind !== 'ray' ||
			(drawing.autoMetadata?.levelType !== 'FH' &&
				drawing.autoMetadata?.levelType !== 'FL') ||
			(drawing.start.price !== dailyHigh && drawing.start.price !== dailyLow)
	);

	return {
		drawings: [...dailyDrawings, ...fourHourDrawings],
		timeframes: { '1d': daily.metadata, '4h': fourHour.metadata },
		computedAt: Date.now(),
	};
}
