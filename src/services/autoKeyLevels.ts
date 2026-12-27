import {
	normalizeBingxPerpetualSymbol,
	TIMEFRAME_SECONDS,
} from '../config/watchlist';
import type {
	AutoRaidDirection,
	AutoRaidKind,
	DrawingObject,
} from '../types/drawings';
import { calculateFractals, type Fractal } from '../utils/fractals';
import { fetchBingxKlines } from './bingx/klines';
import { fetchBingxContracts } from './bingx/tickers';

export type AutoKeyLevelTimeframe = '1d' | '4h';
export type AutoMarkupStatus = 'idle' | 'running' | 'ready' | 'paused' | 'error';

export interface AutoTimeframeMetadata {
	lastClosedCandleTime: number | null;
}

export interface AutoMarkupState {
	symbol: string;
	drawings: DrawingObject[];
	timeframes: Record<AutoKeyLevelTimeframe, AutoTimeframeMetadata>;
	computedAt: number | null;
	status: AutoMarkupStatus;
	requestId: number | null;
}

export interface AutoKeyLevelsResult {
	drawings: DrawingObject[];
	timeframes: AutoMarkupState['timeframes'];
	computedAt: number;
}

const STORAGE_PREFIX = 'bingx_auto_markup:';
const AUTO_ENABLED_KEY = 'bingx_auto_enabled';
const ACTIVE_RAID_WINDOW_CANDLES = 20;

type AutoRaidDrawing = DrawingObject & {
	autoMetadata: {
		levelType: 'Raid';
		direction: AutoRaidDirection;
		fractalTime: number;
		raidKind?: AutoRaidKind;
		reRaid?: boolean;
		tickSize?: number;
	};
	end: NonNullable<DrawingObject['end']>;
};

function emptyTimeframeMetadata(): AutoTimeframeMetadata {
	return { lastClosedCandleTime: null };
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
	};
}

export function loadAutoEnabled(): boolean {
	return window.sessionStorage.getItem(AUTO_ENABLED_KEY) === 'true';
}

export function saveAutoEnabled(enabled: boolean): void {
	window.sessionStorage.setItem(AUTO_ENABLED_KEY, String(enabled));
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
				Number.isFinite(value.lastClosedCandleTime)));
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
		value.autoMetadata.tickSize !== undefined &&
		(typeof value.autoMetadata.tickSize !== 'number' ||
			!Number.isFinite(value.autoMetadata.tickSize) ||
			value.autoMetadata.tickSize <= 0)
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
		value.autoMetadata.raidKind !== undefined &&
		value.autoMetadata.raidKind !== 'raid' &&
		value.autoMetadata.raidKind !== 're-raid'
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
	return {
		symbol: parsed.symbol,
		drawings: parsed.drawings,
		timeframes: parsed.timeframes,
		computedAt: parsed.computedAt,
		status: parsed.status,
		requestId: parsed.requestId,
	};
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
	fractal: Fractal,
	tickSize: number
): DrawingObject {
	const isHigh = fractal.type === 'high';
	return {
		id: `auto_${timeframe}_${fractal.type}_${fractal.time}`,
		symbol,
		source: 'auto',
		autoMetadata: { levelType: isHigh ? 'FH' : 'FL', tickSize },
		kind: 'ray',
		sourceTimeframe: timeframe,
		start: {
			time: fractal.time as DrawingObject['start']['time'],
			price: normalizePrice(fractal.price, tickSize),
		},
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
	tickSize: number,
	fractalTime: number,
	raidKind: AutoRaidKind
): DrawingObject {
	const seconds = TIMEFRAME_SECONDS[timeframe];
	return {
		id: `auto_${timeframe}_raid_${direction}_${candleTime}`,
		symbol,
		source: 'auto',
		autoMetadata: {
			levelType: 'Raid',
			direction,
			fractalTime,
			raidKind,
			reRaid: raidKind === 're-raid',
			tickSize,
		},
		kind: 'segment',
		sourceTimeframe: timeframe,
		start: { time: fractalTime as DrawingObject['start']['time'], price },
		end: {
			time: (candleTime + seconds) as DrawingObject['start']['time'],
			price,
		},
		style: {
			color: '#eab308',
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
	corridor: { low: number; high: number } | undefined,
	tickSize: number,
	forbiddenPrices: ReadonlySet<number>
): boolean {
	if (timeframe !== '4h') return true;
	if (!corridor) return false;
	const normalizedPrice = normalizePrice(fractal.price, tickSize);
	return (
		normalizedPrice > corridor.low &&
		normalizedPrice < corridor.high &&
		!forbiddenPrices.has(normalizedPrice)
	);
}

function normalizePrice(price: number, tickSize: number): number {
	const precision = Math.max(0, Math.min(12, decimalPlaces(tickSize)));
	return Number((Math.round(price / tickSize) * tickSize).toFixed(precision));
}

function decimalPlaces(value: number): number {
	const text = value.toString().toLowerCase();
	const [coefficient, exponentText] = text.split('e');
	const fractionDigits = coefficient?.split('.')[1]?.length ?? 0;
	const exponent = Number(exponentText ?? 0);
	return Math.max(0, fractionDigits - exponent);
}

function pickLevel(
	fractals: readonly Fractal[],
	type: 'high' | 'low',
	timeframe: AutoKeyLevelTimeframe,
	currentPrice: number,
	corridor: { low: number; high: number } | undefined,
	tickSize: number,
	forbiddenPrices: ReadonlySet<number>,
	raidedFractals: ReadonlySet<string>
): Fractal | null {
	const eligible = fractals.filter((fractal) => {
		if (
			fractal.type !== type ||
			!fractalInsideCorridor(
				fractal,
				timeframe,
				corridor,
				tickSize,
				forbiddenPrices
			)
		) {
			return false;
		}
		const normalizedPrice = normalizePrice(fractal.price, tickSize);
		if (type === 'high' && normalizedPrice <= currentPrice) return false;
		if (type === 'low' && normalizedPrice >= currentPrice) return false;
		if (raidedFractals.has(`${fractal.type}_${fractal.time}`)) return false;
		return true;
	});
	eligible.sort((a, b) =>
		type === 'high' ? a.price - b.price : b.price - a.price
	);
	return eligible[0] ?? null;
}

function calculateTimeframe(
	symbol: string,
	timeframe: AutoKeyLevelTimeframe,
	candles: Awaited<ReturnType<typeof fetchBingxKlines>>,
	previousDrawings: readonly DrawingObject[],
	currentPrice: number,
	tickSize: number,
	corridor?: { low: number; high: number },
	forbiddenPrices: ReadonlySet<number> = new Set()
): { drawings: DrawingObject[]; metadata: AutoTimeframeMetadata } {
	const nowSeconds = Math.floor(Date.now() / 1000);
	const closedCandles = getClosedCandles(candles, timeframe, nowSeconds);
	const lastClosedCandleTime = closedCandles[closedCandles.length - 1]?.time ?? null;
	const firstClosedCandleTime = closedCandles[0]?.time;
	const fractals = calculateFractals(closedCandles);
	const firstCandleTime =
		candles.length > 0 ? Number(candles[0].time) : undefined;
	const latestCandleTime =
		candles.length > 0 ? Number(candles[candles.length - 1].time) : undefined;
	const activeRaidWindowStart =
		latestCandleTime === undefined
			? Number.POSITIVE_INFINITY
			: latestCandleTime -
				(ACTIVE_RAID_WINDOW_CANDLES - 1) * TIMEFRAME_SECONDS[timeframe];
	const knownFractals = new Set(
		fractals.map((fractal) => `${fractal.type}_${fractal.time}`)
	);
	for (const previousRay of previousDrawings) {
		const type =
			previousRay.autoMetadata?.levelType === 'FH'
				? 'high'
				: previousRay.autoMetadata?.levelType === 'FL'
					? 'low'
					: null;
		const anchorTime = Number(previousRay.start.time);
		if (
			previousRay.sourceTimeframe !== timeframe ||
			previousRay.kind !== 'ray' ||
			type === null ||
			firstClosedCandleTime === undefined ||
			anchorTime >= firstClosedCandleTime
		) {
			continue;
		}
		const key = `${type}_${anchorTime}`;
		if (knownFractals.has(key)) continue;
		fractals.push({ time: anchorTime, type, price: previousRay.start.price });
		knownFractals.add(key);
	}
	fractals.sort((a, b) => a.time - b.time);

	const retainedRaids = previousDrawings
		.filter((drawing): drawing is AutoRaidDrawing => {
			if (
				drawing.sourceTimeframe !== timeframe ||
				drawing.kind !== 'segment' ||
				drawing.autoMetadata?.levelType !== 'Raid' ||
				(drawing.autoMetadata.direction !== 'high' &&
					drawing.autoMetadata.direction !== 'low') ||
				typeof drawing.autoMetadata.fractalTime !== 'number' ||
				drawing.end === undefined ||
				firstCandleTime === undefined
			) {
				return false;
			}
			const breakTime =
				Number(drawing.end.time) - TIMEFRAME_SECONDS[timeframe];
			return (
				breakTime < firstCandleTime &&
				breakTime >= activeRaidWindowStart
			);
		})
		.sort(
			(a, b) =>
				Number(a.end.time) - Number(b.end.time)
		)
		.map((drawing) => ({
			...drawing,
			start: {
				...drawing.start,
				time: drawing.autoMetadata.fractalTime as DrawingObject['start']['time'],
				price: normalizePrice(drawing.start.price, tickSize),
			},
			autoMetadata: {
				...drawing.autoMetadata,
				raidKind:
					drawing.autoMetadata.raidKind ??
					(drawing.autoMetadata.reRaid ? 're-raid' : 'raid'),
				tickSize,
			},
			style: {
				...drawing.style,
				color: '#eab308',
				lineWidth: timeframe === '1d' ? 3 : 2,
				lineStyle: 'dotted' as const,
				label: `Raid ${timeframe} A`,
			},
		}));
	const raids: DrawingObject[] = [...retainedRaids];
	const lastRaidByDirection = new Map<
		AutoRaidDirection,
		{ breakTime: number; raidKind: AutoRaidKind }
	>();
	for (const drawing of retainedRaids) {
		lastRaidByDirection.set(drawing.autoMetadata.direction, {
			breakTime: Number(drawing.end.time) - TIMEFRAME_SECONDS[timeframe],
			raidKind: drawing.autoMetadata.raidKind ?? 'raid',
		});
	}
	const levelBreaks = new Map<
		number,
		Array<{ direction: AutoRaidDirection; fractal: Fractal; price: number }>
	>();
	const raidedFractals = new Set<string>(
		retainedRaids.flatMap((drawing) => {
			const direction = drawing.autoMetadata?.direction;
			const fractalTime = drawing.autoMetadata?.fractalTime;
			return direction === undefined || fractalTime === undefined
				? []
				: [`${direction}_${fractalTime}`];
		})
	);
	for (const fractal of fractals) {
		const direction: AutoRaidDirection =
			fractal.type === 'high' ? 'high' : 'low';
		if (!fractalInsideCorridor(fractal, timeframe, corridor, tickSize, forbiddenPrices)) {
			continue;
		}
		const price = normalizePrice(fractal.price, tickSize);
		// Keep wick-based breakout detection separate for future close-based Raid/Sweep classification.
		const breakout = candles.find(
			(candle) =>
				candle.time > fractal.time &&
				(direction === 'high'
					? candle.high >= price + tickSize
					: candle.low <= price - tickSize)
		);
		if (!breakout) continue;
		raidedFractals.add(`${fractal.type}_${fractal.time}`);
		if (Number(breakout.time) < activeRaidWindowStart) continue;
		const entries = levelBreaks.get(Number(breakout.time)) ?? [];
		entries.push({ direction, fractal, price });
		levelBreaks.set(Number(breakout.time), entries);
	}

	for (const [breakTime, breaks] of [...levelBreaks].sort(([a], [b]) => a - b)) {
		const breaksByDirection = new Map<
			AutoRaidDirection,
			Array<{ direction: AutoRaidDirection; fractal: Fractal; price: number }>
		>();
		for (const entry of breaks) {
			const directionBreaks = breaksByDirection.get(entry.direction) ?? [];
			directionBreaks.push(entry);
			breaksByDirection.set(entry.direction, directionBreaks);
		}
		for (const [direction, directionBreaks] of breaksByDirection) {
			const leftmostBreak = directionBreaks.reduce((leftmost, candidate) =>
				candidate.fractal.time < leftmost.fractal.time ? candidate : leftmost
			);
			const previousRaid = lastRaidByDirection.get(direction);
			const raidKind: AutoRaidKind =
				previousRaid !== undefined &&
				leftmostBreak.fractal.time > previousRaid.breakTime
					? 're-raid'
					: 'raid';
			raids.push(
				makeRaidDrawing(
					symbol,
					timeframe,
					direction,
					breakTime,
					leftmostBreak.price,
					tickSize,
					leftmostBreak.fractal.time,
					raidKind
				)
			);
			lastRaidByDirection.set(direction, { breakTime, raidKind });
		}
	}

	const normalizedCurrentPrice = normalizePrice(currentPrice, tickSize);
	const high = pickLevel(
		fractals,
		'high',
		timeframe,
		normalizedCurrentPrice,
		corridor,
		tickSize,
		forbiddenPrices,
		raidedFractals
	);
	const low = pickLevel(
		fractals,
		'low',
		timeframe,
		normalizedCurrentPrice,
		corridor,
		tickSize,
		forbiddenPrices,
		raidedFractals
	);

	return {
		drawings: [
			...raids,
			...(high ? [makeLevelDrawing(symbol, timeframe, high, tickSize)] : []),
			...(low ? [makeLevelDrawing(symbol, timeframe, low, tickSize)] : []),
		],
		metadata: { lastClosedCandleTime },
	};
}

export async function calculateAutoKeyLevels(
	state: AutoMarkupState,
	signal: AbortSignal
): Promise<AutoKeyLevelsResult> {
	const [dailyCandles, fourHourCandles, contracts] = await Promise.all([
		fetchBingxKlines({
			symbol: state.symbol,
			interval: '1d',
			limit: 500,
			signal,
		}),
		fetchBingxKlines({
			symbol: state.symbol,
			interval: '4h',
			limit: 500,
			signal,
		}),
		fetchBingxContracts([state.symbol], signal),
	]);
	if (signal.aborted) throw new DOMException('Auto calculation was cancelled.', 'AbortError');

	const tickSize = contracts[0]?.tickSize;
	if (tickSize === null || tickSize === undefined || tickSize <= 0) {
		throw new Error(`BingX did not provide a valid price tick for ${state.symbol}.`);
	}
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
		currentPrice,
		tickSize
	);
	const dailyHigh = daily.drawings.find(
		(drawing) => drawing.autoMetadata?.levelType === 'FH' && drawing.kind === 'ray'
	)?.start.price;
	const dailyLow = daily.drawings.find(
		(drawing) => drawing.autoMetadata?.levelType === 'FL' && drawing.kind === 'ray'
	)?.start.price;
	const corridor =
		dailyHigh !== undefined && dailyLow !== undefined && dailyLow < dailyHigh
			? {
					low: normalizePrice(dailyLow, tickSize),
					high: normalizePrice(dailyHigh, tickSize),
				}
			: undefined;
	const forbiddenPrices = new Set(
			[dailyHigh, dailyLow]
				.filter((price): price is number => price !== undefined)
				.map((price) => normalizePrice(price, tickSize))
	);

	const fourHour = calculateTimeframe(
			state.symbol,
			'4h',
			fourHourCandles,
			state.drawings,
			currentPrice,
			tickSize,
			corridor,
			forbiddenPrices
	);

	return {
			drawings: [...daily.drawings, ...fourHour.drawings],
		timeframes: { '1d': daily.metadata, '4h': fourHour.metadata },
		computedAt: Date.now(),
	};
}
