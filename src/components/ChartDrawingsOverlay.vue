<!-- src/components/ChartDrawingsOverlay.vue -->
<script setup lang="ts">
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { DrawingToolType } from './TopHeader.vue';
import { TIMEFRAME_SECONDS, type Timeframe } from '../config/watchlist';
import SegmentDrawing from './drawings/SegmentDrawing.vue';
import RayDrawing from './drawings/RayDrawing.vue';
import RectangleDrawing from './drawings/RectangleDrawing.vue';
import FiboDrawing from './drawings/FiboDrawing.vue';
import BuySellDrawing from './drawings/BuySellDrawing.vue';
import TrendDrawing from './drawings/TrendDrawing.vue';
import DrawingStyleToolbar from './drawings/DrawingStyleToolbar.vue';
import {
	DEFAULT_DRAWING_STYLE,
	getTrendColor,
	getTrendDirection,
	type DrawingKind,
	type DrawingObject,
	type DrawingPreset,
	type FiboDirection,
	type PriceTimePoint,
	type TrendAnchorKind,
} from '../types/drawings';
import type { Candle } from '../types/market';
import type {
	SnrSnapshot,
	SnrSnapshotCandle,
	SnrSnapshotEntry,
} from '../types/snrSnapshot';
import { selectSnrSnapshotEntry } from '../services/snr/snapshot';
import {
	MAGNET_CONFIG,
	resolveMagnetState,
	type MagnetSnapTarget,
} from '../utils/magnet';
import {
	coordinateToTime,
	coordinateToPrice,
	priceToCoordinate,
	toChartTimestamp,
	timeToCoordinate,
} from '../utils/chartCoordinates';
import {
	findFocusedDrawingId,
	projectDrawings,
	type ProjectedDrawing,
} from '../utils/drawingGeometry';
import { updateDrawingForDrag, type DragMode } from '../utils/drawingDrag';
import { formatCompactPrice } from '../utils/priceFormatting';
import { toUnixSeconds } from '../utils/unixTime';

const props = defineProps<{
	chart: IChartApi | null;
	series: ISeriesApi<'Candlestick'> | null;
	candles: readonly Candle[];
	latestCandle: Candle | null;
	snrSnapshot: SnrSnapshot | null;
	symbol: string;
	timeframe: Timeframe;
	activeTool: DrawingToolType;
	magnetEnabled: boolean;
	drawings: readonly DrawingObject[];
	activePreset?: DrawingPreset | null;
}>();

const emit = defineEmits<{
	(e: 'update:drawings', items: DrawingObject[]): void;
	(e: 'clear-tool'): void;
	(e: 'save-preset', drawing: DrawingObject): void;
}>();

const overlayRef = ref<SVGSVGElement | null>(null);
const selectedId = ref<string | null>(null);
const renderTick = ref<number>(0);
const magnetTarget = ref<MagnetSnapTarget | null>(null);
const focusedId = ref<string | null>(null);
const buySellResizeGuideY = ref<number | null>(null);
const pendingFiboStart = ref<{
	point: PriceTimePoint;
	direction: FiboDirection;
	style: DrawingObject['style'];
} | null>(null);
const MAX_TRENDS_PER_SYMBOL = 8;

let dragState: DragMode = { type: 'none' };
let dragDidMove = false;
let rafId: number | null = null;
let pollSyncId: number | null = null;
let capturedPointer: { target: Element; pointerId: number } | null = null;

const onRangeOrSize = () => bumpRender();

interface SnapshotCandleHighlight {
	id: string;
	kind: 'snr' | 'origin';
	x: number;
	top: number;
	height: number;
	width: number;
	color: string;
}

interface SnrPriceGuide {
	id: 'entry' | 'stop-loss';
	x1: number;
	x2: number;
	y: number;
	color: string;
	label: string;
}

const recentCandles = computed(() =>
	props.candles.length > MAGNET_CONFIG.recentCandleLimit
		? props.candles.slice(-MAGNET_CONFIG.recentCandleLimit)
		: props.candles
);

const plotWidth = computed(() => {
	void renderTick.value;
	return props.chart?.timeScale().width() ?? overlayRef.value?.clientWidth ?? 0;
});

const activeSnapshotEntry = computed<SnrSnapshotEntry | null>(() =>
	selectSnrSnapshotEntry(props.snrSnapshot, props.symbol, props.timeframe)
);

const activeSnrSelection = computed(() => {
	const entry = activeSnapshotEntry.value;
	if (!entry || entry.selected.length === 0) {
		return null;
	}

	let selected = entry.selected[entry.selected.length - 1]!;
	let smallestCandlesAgo = Number.POSITIVE_INFINITY;
	let hasNumericCandlesAgo = false;
	for (const item of entry.selected) {
		if (typeof item.candles_ago !== 'number' || !Number.isFinite(item.candles_ago)) {
			continue;
		}
		if (!hasNumericCandlesAgo || item.candles_ago <= smallestCandlesAgo) {
			selected = item;
			smallestCandlesAgo = item.candles_ago;
			hasNumericCandlesAgo = true;
		}
	}
	return selected;
});

const snapshotHighlights = computed<SnapshotCandleHighlight[]>(() => {
	void renderTick.value;
	const entry = activeSnapshotEntry.value;
	const selected = activeSnrSelection.value;
	if (!entry || !selected) {
		return [];
	}

	const barSpacing = props.chart?.timeScale().options().barSpacing;
	const highlightWidth =
		typeof barSpacing === 'number' && Number.isFinite(barSpacing)
			? Math.min(barSpacing, 20, Math.max(1, barSpacing * 0.8))
			: 8;
	const highlights: SnapshotCandleHighlight[] = [];

	function addHighlight(
		id: string,
		kind: SnapshotCandleHighlight['kind'],
		reference: SnrSnapshotCandle,
		color: string,
	) {
		const candle = resolveSnrCandle(reference, entry!);
		if (!candle) return;
		const x = timeToX(candle.time as UTCTimestamp);
		const openY = priceToY(candle.open);
		const closeY = priceToY(candle.close);
		if (
			x === null ||
			openY === null ||
			closeY === null ||
			!Number.isFinite(openY) ||
			!Number.isFinite(closeY)
		) {
			return;
		}

		const top = Math.min(openY, closeY);
		highlights.push({
			id,
			kind,
			x,
			top,
			height: Math.max(Math.abs(closeY - openY), 1),
			width: highlightWidth,
			color,
		});
	}

	const snrColor = selected.snr_candles.color === 'blue' ? '#2563eb' : '#dc2626';
	addHighlight('kl-left', 'snr', selected.snr_candles.kl_left, snrColor);
	addHighlight('kl-right', 'snr', selected.snr_candles.kl_right, snrColor);
	addHighlight('formation', 'snr', selected.snr_candles.formation, snrColor);
	if (selected.origin_candle) {
		addHighlight(
			'origin',
			'origin',
			selected.origin_candle,
			selected.origin_candle.color === 'gray' ? '#9ca3af' : '#eab308',
		);
	}

	return highlights;
});

const snrPriceGuides = computed<SnrPriceGuide[]>(() => {
	void renderTick.value;
	const entry = activeSnapshotEntry.value;
	const selected = activeSnrSelection.value;
	if (!entry || !selected) return [];

	const anchor =
		resolveSnrCandle(selected.snr_candles.formation, entry) ??
		resolveSnrCandle(selected.snr_candles.kl_right, entry) ??
		resolveSnrCandle(selected.snr_candles.kl_left, entry);
	if (!anchor) return [];
	const anchorX = timeToX(anchor.time as UTCTimestamp);
	if (anchorX === null || !Number.isFinite(anchorX)) return [];

	const guides: SnrPriceGuide[] = [];
	const addGuide = (
		id: SnrPriceGuide['id'],
		price: number | null,
		color: string,
		label: string,
	) => {
		if (price === null || !Number.isFinite(price)) return;
		const y = priceToY(price);
		if (y === null || !Number.isFinite(y)) return;

		const paneWidth = plotWidth.value;
		const labelWidth = label.length * 7 + 10;
		const x2 = Math.max(0, paneWidth - labelWidth);
		const x1 = Math.max(0, Math.min(anchorX, x2 - 24));
		guides.push({ id, x1, x2, y, color, label });
	};

	addGuide('entry', selected.entry, '#2563eb', formatCompactPrice(selected.entry ?? NaN));
	const stopLabel = [
		formatCompactPrice(selected.stop_loss ?? NaN),
		selected.sl_percent === null ? '' : `(${selected.sl_percent.toFixed(2)}%)`,
	]
		.filter(Boolean)
		.join(' ');
	addGuide('stop-loss', selected.stop_loss, '#dc2626', stopLabel);

	return guides;
});

const selectedDrawing = computed(
	() =>
		props.drawings.find(
			(drawing) =>
				drawing.id === selectedId.value &&
				(canEditDrawing(drawing) || drawing.kind === 'trend')
		) ??
		null
);

function canEditDrawing(drawing: DrawingObject): boolean {
	if (drawing.kind === 'trend') {
		return drawing.sourceTimeframe === props.timeframe;
	}
	if (drawing.kind === 'buy_sell') {
		return drawing.sourceTimeframe === props.timeframe;
	}
	if (!drawing.sourceTimeframe) return true;
	return TIMEFRAME_SECONDS[props.timeframe] >= TIMEFRAME_SECONDS[drawing.sourceTimeframe];
}

function resolveSnrCandle(
	reference: SnrSnapshotCandle,
	entry: SnrSnapshotEntry,
): Candle | null {
	if (reference.timestamp !== null) {
		const targetTime = toUnixSeconds(reference.timestamp);
		if (targetTime !== null) {
			const match = props.candles.find(
				(candle) => toUnixSeconds(candle.time) === targetTime,
			);
			if (match) return match;
		}
	}

	if (reference.closed_index === null) return null;
	const lastCandle = props.candles[props.candles.length - 1];
	const latestIsChartTail =
		!!props.latestCandle &&
		!!lastCandle &&
		props.latestCandle.time === lastCandle.time;
	const closedCandles =
		entry.unclosed_candle_excluded && latestIsChartTail
			? props.candles.slice(0, -1)
			: props.candles;
	const index = closedCandles.length + reference.closed_index;
	return index >= 0 ? closedCandles[index] ?? null : null;
}

function findMatchingLtfAnchorTime(drawing: DrawingObject): UTCTimestamp | null {
	const sourceTimeframe = drawing.sourceTimeframe;
	if (
		!sourceTimeframe ||
		TIMEFRAME_SECONDS[props.timeframe] >= TIMEFRAME_SECONDS[sourceTimeframe] ||
		(drawing.kind !== 'segment' && drawing.kind !== 'ray')
	) {
		return null;
	}

	const startTime = Number(drawing.start.time);
	const firstLoadedTime = props.candles[0]?.time;
	const startPrecedesLoadedCandles =
		firstLoadedTime !== undefined && startTime < firstLoadedTime;
	const windowEnd = startPrecedesLoadedCandles
		? Number.POSITIVE_INFINITY
		: startTime + TIMEFRAME_SECONDS[sourceTimeframe];
	const priceTolerance = Math.max(
		Number.EPSILON * Math.max(1, Math.abs(drawing.start.price)) * 16,
		Math.abs(drawing.start.price) * 1e-10,
		1e-12
	);
	let matchingTime: number | null = null;
	const searchStartTime =
		startPrecedesLoadedCandles && firstLoadedTime !== undefined
			? firstLoadedTime
			: startTime;

	for (const candle of props.candles) {
		if (candle.time < searchStartTime || candle.time >= windowEnd) continue;
		if (
			Math.abs(candle.high - drawing.start.price) <= priceTolerance ||
			Math.abs(candle.low - drawing.start.price) <= priceTolerance ||
			Math.abs(candle.close - drawing.start.price) <= priceTolerance
		) {
			if (matchingTime === null || candle.time < matchingTime) {
				matchingTime = candle.time;
			}
		}
	}

	return matchingTime === null ? null : (matchingTime as UTCTimestamp);
}

function findMatchingLtfTrendAnchorTime(
	drawing: DrawingObject,
	point: PriceTimePoint,
	anchorKind: TrendAnchorKind
): UTCTimestamp | null {
	const sourceTimeframe = drawing.sourceTimeframe;
	if (
		drawing.kind !== 'trend' ||
		!sourceTimeframe ||
		TIMEFRAME_SECONDS[props.timeframe] >= TIMEFRAME_SECONDS[sourceTimeframe]
	) {
		return null;
	}

	const startTime = Number(point.time);
	const firstLoadedTime = props.candles[0]?.time;
	const startPrecedesLoadedCandles =
		firstLoadedTime !== undefined && startTime < firstLoadedTime;
	const windowEnd = startPrecedesLoadedCandles
		? Number.POSITIVE_INFINITY
		: startTime + TIMEFRAME_SECONDS[sourceTimeframe];
	const searchStartTime =
		startPrecedesLoadedCandles && firstLoadedTime !== undefined
			? firstLoadedTime
			: startTime;
	const priceTolerance = Math.max(
		Number.EPSILON * Math.max(1, Math.abs(point.price)) * 16,
		Math.abs(point.price) * 1e-10,
		1e-12
	);

	for (const candle of props.candles) {
		if (candle.time < searchStartTime || candle.time >= windowEnd) continue;
		const anchorPrice = anchorKind === 'high' ? candle.high : candle.low;
		if (Math.abs(anchorPrice - point.price) <= priceTolerance) {
			return candle.time as UTCTimestamp;
		}
	}
	return null;
}

function getTrendStartX(drawing: DrawingObject): number | null {
	if (drawing.kind !== 'trend' || !drawing.startAnchorKind) return null;
	const mappedTime =
		findMatchingLtfTrendAnchorTime(drawing, drawing.start, drawing.startAnchorKind) ??
		drawing.start.time;
	return timeToX(mappedTime) ?? getSegmentStartX(drawing, mappedTime);
}

function getTrendEndX(drawing: DrawingObject, endTime: UTCTimestamp): number | null {
	if (drawing.kind !== 'trend' || !drawing.end || !drawing.startAnchorKind) return null;
	const endAnchorKind = drawing.startAnchorKind === 'high' ? 'low' : 'high';
	const mappedTime =
		findMatchingLtfTrendAnchorTime(drawing, drawing.end, endAnchorKind) ?? endTime;
	return timeToX(mappedTime) ?? getSegmentEndX(drawing, mappedTime);
}

function getSegmentStartX(
	drawing: DrawingObject,
	startTime: UTCTimestamp
): number | null {
	const x = timeToX(startTime);
	if (x !== null) return x;

	const firstLoadedTime = props.candles[0]?.time;
	if (
		(drawing.kind === 'segment' || drawing.kind === 'trend') &&
		drawing.sourceTimeframe &&
		TIMEFRAME_SECONDS[props.timeframe] < TIMEFRAME_SECONDS[drawing.sourceTimeframe] &&
		firstLoadedTime !== undefined &&
		Number(startTime) < firstLoadedTime
	) {
		return 0;
	}

	return null;
}

function getSegmentEndX(
	_drawing: DrawingObject,
	endTime: UTCTimestamp
): number | null {
	const firstLoadedTime = props.candles[0]?.time;
	if (firstLoadedTime !== undefined && Number(endTime) < firstLoadedTime) return 0;

	const lastCandle = props.candles[props.candles.length - 1];
	const maxEndTime = lastCandle
		? lastCandle.time + TIMEFRAME_SECONDS[props.timeframe] * 5
		: Number(endTime);
	return timeToX(Math.min(Number(endTime), maxEndTime) as UTCTimestamp);
}

function clearMagnetTarget() {
	if (magnetTarget.value !== null) {
		magnetTarget.value = null;
	}
}

function capturePointer(event: PointerEvent) {
	const target = event.currentTarget;
	if (!(target instanceof Element)) return;
	target.setPointerCapture(event.pointerId);
	capturedPointer = { target, pointerId: event.pointerId };
}

function releaseCapturedPointer() {
	if (!capturedPointer) return;
	const capture = capturedPointer;
	capturedPointer = null;
	if (capture.target.hasPointerCapture(capture.pointerId)) {
		capture.target.releasePointerCapture(capture.pointerId);
	}
}

function resetInteraction(removeDraft = false, clearTool = false) {
	const mode = dragState;
	if (
		removeDraft &&
		(mode.type === 'draft-segment' ||
			mode.type === 'draft-rect' ||
			mode.type === 'draft-trend')
	) {
		commitDrawings(props.drawings.filter((drawing) => drawing.id !== mode.id));
	}
	dragState = { type: 'none' };
	dragDidMove = false;
	buySellResizeGuideY.value = null;
	if (removeDraft || clearTool) pendingFiboStart.value = null;
	clearMagnetTarget();
	releaseCapturedPointer();
	if (clearTool) emit('clear-tool');
}

function bumpRender() {
	if (rafId !== null) return;
	rafId = window.requestAnimationFrame(() => {
		rafId = null;
		renderTick.value += 1;
	});
}

function priceToY(price: number): number | null {
	return priceToCoordinate(props.series, price);
}

function yToPrice(y: number): number | null {
	return coordinateToPrice(props.series, y);
}

function timeToX(time: UTCTimestamp): number | null {
	const lastCandle = props.candles[props.candles.length - 1];
	if (lastCandle && Number(time) > lastCandle.time) {
		const barsAfterLast =
			(Number(time) - lastCandle.time) / TIMEFRAME_SECONDS[props.timeframe];
		if (barsAfterLast > 5) return null;
		const x = timeToCoordinate(props.chart, Number(time));
		if (x !== null) return x;
		const lastX = timeToCoordinate(props.chart, lastCandle.time);
		const barSpacing = props.chart?.timeScale().options().barSpacing;
		if (
			lastX === null ||
			typeof barSpacing !== 'number' ||
			!Number.isFinite(barSpacing) ||
			barSpacing <= 0
		) {
			return null;
		}
		return lastX + barsAfterLast * barSpacing;
	}

	const x = timeToCoordinate(props.chart, Number(time));
	if (x !== null) return x;
	if (!lastCandle) return null;

	// Historical timestamps outside the loaded data remain unprojected here.
	return null;
}

function getBuySellX(_drawing: DrawingObject, time: UTCTimestamp): number | null {
	const directX = timeToCoordinate(props.chart, Number(time));
	if (directX !== null) return directX;

	const lastCandle = props.candles[props.candles.length - 1];
	if (!lastCandle || Number(time) < lastCandle.time) return null;
	const lastX = timeToCoordinate(props.chart, lastCandle.time);
	const barSpacing = props.chart?.timeScale().options().barSpacing;
	if (
		lastX === null ||
		typeof barSpacing !== 'number' ||
		!Number.isFinite(barSpacing) ||
		barSpacing <= 0
	) {
		return null;
	}
	return (
		lastX +
		((Number(time) - lastCandle.time) / TIMEFRAME_SECONDS[props.timeframe]) * barSpacing
	);
}

function xToTime(x: number): UTCTimestamp | null {
	return coordinateToTime(props.chart, x);
}

function formatPositionPrice(price: number): string {
	return formatCompactPrice(price);
}

function formatPositionLevelLabel(label: 'TP' | 'SL', price: number, entry: number): string {
	const percentage =
		entry !== 0 && Number.isFinite(entry) ? (Math.abs(price - entry) / Math.abs(entry)) * 100 : 0;
	const sign = percentage > 0 ? '+' : '';
	return `${label} ${formatPositionPrice(price)} (${sign}${percentage.toFixed(1)}%)`;
}

function formatPositionEntryLabel(entry: number, target: number, stop: number): string {
	const risk = Math.abs(stop - entry);
	const reward = Math.abs(target - entry);
	const ratio = risk > 0 ? (reward / risk).toFixed(1) : '—';
	return `Entry ${formatPositionPrice(entry)} ${ratio}`;
}

function getLocalCoords(event: PointerEvent): { x: number; y: number } | null {
	const el = overlayRef.value;
	if (!el) return null;
	const rect = el.getBoundingClientRect();
	return {
		x: event.clientX - rect.left,
		y: event.clientY - rect.top,
	};
}

function pickRawPoint(event: PointerEvent): PriceTimePoint | null {
	const coords = getLocalCoords(event);
	if (!coords) return null;

	const rawPrice = yToPrice(coords.y);
	if (rawPrice === null || !Number.isFinite(rawPrice)) return null;

	const rawTime = xToTime(coords.x);
	const isRightEdgeInteraction =
		props.activeTool === 'segment' ||
		props.activeTool === 'trend' ||
		props.activeTool === 'rectangle' ||
		dragState.type === 'draft-segment' ||
		dragState.type === 'draft-trend' ||
		dragState.type === 'draft-rect' ||
		dragState.type === 'resize-segment-end' ||
		dragState.type === 'resize-trend-start' ||
		dragState.type === 'resize-trend-end' ||
		dragState.type === 'resize-rect-end' ||
		dragState.type === 'move-segment' ||
		dragState.type === 'move-rect';
	const lastCandle = props.candles[props.candles.length - 1];
	if (isRightEdgeInteraction && lastCandle) {
		const lastX = timeToCoordinate(props.chart, lastCandle.time);
		const barSpacing = props.chart?.timeScale().options().barSpacing;
		if (lastX !== null && coords.x > lastX && typeof barSpacing === 'number' && barSpacing > 0) {
			const barsAfterLast = Math.min(5, (coords.x - lastX) / barSpacing);
			const time = lastCandle.time + barsAfterLast * TIMEFRAME_SECONDS[props.timeframe];
			if (!Number.isFinite(time)) return null;
			return {
				time: Math.floor(time) as UTCTimestamp,
				price: rawPrice,
			};
		}
	}
	if (rawTime !== null) {
		return { time: rawTime, price: rawPrice };
	}

	if (lastCandle) {
		return { time: lastCandle.time as UTCTimestamp, price: rawPrice };
	}

	return null;
}

function pickPoint(event: PointerEvent, useMagnet: boolean): PriceTimePoint | null {
	if (!useMagnet || !props.magnetEnabled) {
		clearMagnetTarget();
		return pickRawPoint(event);
	}

	const coords = getLocalCoords(event);
	if (!coords) return null;

	const resolved = resolveMagnetState(coords.x, coords.y, {
		enabled: props.magnetEnabled,
		candles: recentCandles.value,
		priceToY,
		yToPrice,
		timeToX,
		xToTime,
	});

	if (resolved) {
		magnetTarget.value = resolved.snapped ? resolved.target : null;
		return resolved.point;
	}

	clearMagnetTarget();
	return pickRawPoint(event);
}

function resolveTrendPoint(
	event: PointerEvent,
	requiredKind?: TrendAnchorKind
): { point: PriceTimePoint; kind: TrendAnchorKind } | null {
	const coords = getLocalCoords(event);
	if (!coords) return null;

	let nearestCandle: Candle | null = null;
	let nearestX = 0;
	let nearestDistance = Number.POSITIVE_INFINITY;
	for (const candle of props.candles) {
		const x = timeToX(candle.time as UTCTimestamp);
		if (x === null) continue;
		const distance = Math.abs(x - coords.x);
		if (distance < nearestDistance) {
			nearestCandle = candle;
			nearestX = x;
			nearestDistance = distance;
		}
	}
	if (!nearestCandle || nearestDistance > MAGNET_CONFIG.horizontalSnapPx) {
		clearMagnetTarget();
		return null;
	}

	const candidates: ReadonlyArray<{ kind: TrendAnchorKind; price: number }> = [
		{ kind: 'high', price: nearestCandle.high },
		{ kind: 'low', price: nearestCandle.low },
	];
	let nearest: { kind: TrendAnchorKind; price: number; y: number; distance: number } | null =
		null;
	for (const candidate of candidates) {
		if (requiredKind && candidate.kind !== requiredKind) continue;
		const y = priceToY(candidate.price);
		if (y === null) continue;
		const distance = Math.abs(y - coords.y);
		if (distance <= MAGNET_CONFIG.pixelRadius && (!nearest || distance < nearest.distance)) {
			nearest = { ...candidate, y, distance };
		}
	}
	if (!nearest) {
		clearMagnetTarget();
		return null;
	}

	magnetTarget.value = {
		x: nearestX,
		y: nearest.y,
		price: nearest.price,
		kind: nearest.kind,
	};
	return {
		point: { time: nearestCandle.time as UTCTimestamp, price: nearest.price },
		kind: nearest.kind,
	};
}

function updateTrendDraft(point: PriceTimePoint) {
	const mode = dragState;
	if (mode.type !== 'draft-trend' || Number(point.time) === Number(mode.start.time)) return;
	const trendDirection = getTrendDirection(mode.start, point, mode.startAnchorKind);
	if (!trendDirection) return;
	const existing = props.drawings.find((drawing) => drawing.id === mode.id);
	const drawing: DrawingObject =
		existing ?? {
			id: mode.id,
			symbol: props.symbol,
			kind: 'trend',
			start: mode.start,
			end: point,
			startAnchorKind: mode.startAnchorKind,
			trendDirection,
			sourceTimeframe: props.timeframe,
			style: { ...DEFAULT_DRAWING_STYLE, color: getTrendColor(trendDirection), label: '' },
		};
	if (existing) {
		applyDragUpdate(point, point.price);
		return;
	}
	const updated = updateDrawingForDrag(drawing, mode, point, point.price);
	if (updated) commitDrawings([...props.drawings, updated]);
}

function buildInitialStyle(kind: DrawingKind): DrawingObject['style'] {
	if (props.activePreset && props.activePreset.kind === kind) {
		return {
			color: props.activePreset.color,
			lineWidth: props.activePreset.lineWidth,
			label: props.activePreset.label,
		};
	}
	return { ...DEFAULT_DRAWING_STYLE };
}

function commitDrawings(next: DrawingObject[]) {
	emit('update:drawings', next);
	bumpRender();
}

function handleOverlayPointerDown(event: PointerEvent) {
	if (event.button !== 0) return;
	if (props.activeTool === 'none') return;

	if (props.activeTool === 'trend') {
		if (
			props.drawings.length >= 20 ||
			props.drawings.filter((drawing) => drawing.kind === 'trend').length >=
				MAX_TRENDS_PER_SYMBOL
		) {
			emit('clear-tool');
			return;
		}
		const anchor = resolveTrendPoint(event);
		if (!anchor) return;
		const id = `trend_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
		selectedId.value = id;
		focusedId.value = null;
		dragDidMove = false;
		dragState = {
			type: 'draft-trend',
			id,
			start: anchor.point,
			startAnchorKind: anchor.kind,
		};
		capturePointer(event);
		return;
	}

	const isPositionTool =
		props.activeTool === 'position-buy' || props.activeTool === 'position-sell';
	const point = pickPoint(event, !isPositionTool);
	if (!point) {
		if (props.activeTool === 'ray' || props.activeTool === 'segment') {
			resetInteraction(true, true);
		}
		return;
	}

	if (isPositionTool) {
		const existingPosition = props.drawings.some((drawing) => drawing.kind === 'buy_sell');
		if (existingPosition && !window.confirm('Change?')) return;
		if (!existingPosition && props.drawings.length >= 20) return;

		const side = props.activeTool === 'position-buy' ? 'buy' : 'sell';
		const range = point.price * 0.01;
		const timeframeSeconds = TIMEFRAME_SECONDS[props.timeframe];
		const id = `buy_sell_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
		const position: DrawingObject = {
			id,
			symbol: props.symbol,
			kind: 'buy_sell',
			side,
			start: point,
			end: {
				time: (Number(point.time) + timeframeSeconds * 10) as UTCTimestamp,
				price: point.price,
			},
			targetPrice: side === 'buy' ? point.price + range : point.price - range,
			stopPrice: side === 'buy' ? point.price - range : point.price + range,
			sourceTimeframe: props.timeframe,
			style: { ...DEFAULT_DRAWING_STYLE, label: side === 'buy' ? 'Buy' : 'Sell' },
		};
		selectedId.value = id;
		focusedId.value = null;
		clearMagnetTarget();
		commitDrawings([
			...props.drawings.filter((drawing) => drawing.kind !== 'buy_sell'),
			position,
		]);
		emit('clear-tool');
		return;
	}

	if (props.activeTool === 'fibo-up' || props.activeTool === 'fibo-down') {
		if (!pendingFiboStart.value) {
			if (props.drawings.length >= 20) return;
			const direction = props.activeTool === 'fibo-up' ? 'up' : 'down';
			pendingFiboStart.value = {
				point,
				direction,
				style: buildInitialStyle('fibo'),
			};
			return;
		}

		const pending = pendingFiboStart.value;
		pendingFiboStart.value = null;
		const label =
			pending.style.label.trim() ||
			`DR${pending.direction === 'up' ? 'up' : 'down'} ${props.timeframe}`;
		const id = `fibo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
		const nextItem: DrawingObject = {
			id,
			symbol: props.symbol,
			kind: 'fibo',
			direction: pending.direction,
			start: pending.point,
			end: point,
			sourceTimeframe: props.timeframe,
			style: { ...pending.style, label },
		};
		selectedId.value = id;
		clearMagnetTarget();
		commitDrawings([...props.drawings, nextItem]);
		emit('clear-tool');
		return;
	}

	if (props.activeTool === 'ray') {
		if (props.drawings.length >= 20) {
			resetInteraction(true, true);
			return;
		}
		const id = `ray_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
		const nextItem: DrawingObject = {
			id,
			symbol: props.symbol,
			kind: 'ray',
			start: point,
			sourceTimeframe: props.timeframe,
			style: buildInitialStyle('ray'),
		};
		selectedId.value = id;
		clearMagnetTarget();
		commitDrawings([...props.drawings, nextItem]);
		emit('clear-tool');
		return;
	}

	if (props.activeTool === 'rectangle') {
		if (props.drawings.length >= 20) return;
		const id = `rect_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
		const nextItem: DrawingObject = {
			id,
			symbol: props.symbol,
			kind: 'rectangle',
			start: point,
			end: point,
			sourceTimeframe: props.timeframe,
			style: buildInitialStyle('rectangle'),
		};
		selectedId.value = id;
		commitDrawings([...props.drawings, nextItem]);
		dragDidMove = false;
		dragState = { type: 'draft-rect', id, start: point };
		capturePointer(event);
		return;
	}

	if (props.activeTool === 'segment') {
		if (props.drawings.length >= 20) {
			resetInteraction(true, true);
			return;
		}
		const id = `seg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
		const nextItem: DrawingObject = {
			id,
			symbol: props.symbol,
			kind: 'segment',
			start: point,
			end: { time: point.time, price: point.price },
			sourceTimeframe: props.timeframe,
			style: buildInitialStyle('segment'),
		};
		selectedId.value = id;
		commitDrawings([...props.drawings, nextItem]);
		dragDidMove = false;
		dragState = { type: 'draft-segment', id, start: point };
		capturePointer(event);
	}
}

function handleTrendShapePointerDown(event: PointerEvent, item: DrawingObject) {
	if (event.button !== 0 || props.activeTool !== 'none') return;
	event.stopPropagation();
	selectedId.value = item.id;
	focusedId.value = null;
}

function handleTrendEndpointPointerDown(
	event: PointerEvent,
	item: DrawingObject,
	endpoint: 'start' | 'end'
) {
	if (event.button !== 0 || props.activeTool !== 'none' || !canEditDrawing(item)) return;
	if (item.kind !== 'trend' || !item.end || !item.startAnchorKind) return;
	event.stopPropagation();
	selectedId.value = item.id;
	focusedId.value = null;
	dragDidMove = false;
	const anchorKind =
		endpoint === 'start'
			? item.startAnchorKind
			: item.startAnchorKind === 'high'
				? 'low'
				: 'high';
	dragState = {
		type: endpoint === 'start' ? 'resize-trend-start' : 'resize-trend-end',
		id: item.id,
		anchorKind,
	};
	capturePointer(event);
}

function handleTrendStartPointerDown(event: PointerEvent, item: DrawingObject) {
	handleTrendEndpointPointerDown(event, item, 'start');
}

function handleTrendEndPointerDown(event: PointerEvent, item: DrawingObject) {
	handleTrendEndpointPointerDown(event, item, 'end');
}

function handleShapePointerDown(event: PointerEvent, item: DrawingObject) {
	let targetItem = item;
	if (event.button !== 0) return;
	if (props.activeTool !== 'none') return;
	event.stopPropagation();
	if (focusedId.value && focusedId.value !== item.id) {
		const candidate = props.drawings.find((d) => d.id === focusedId.value);
		if (candidate && (candidate.kind === 'segment' || candidate.kind === 'ray')) {
			targetItem = candidate;
		}
	}
	if (!canEditDrawing(targetItem)) return;

	selectedId.value = targetItem.id;
	focusedId.value = null;
	// При захвате всей фигуры якорь берётся без магнита, чтобы не было прыжков в зоне свечей
	const point = pickPoint(event, false);
	if (!point) return;

	if (targetItem.kind === 'ray') {
		dragDidMove = false;
		dragState = {
			type: 'move-ray',
			id: targetItem.id,
			offsetTime: Number(targetItem.start.time) - Number(point.time),
			offsetPrice: targetItem.start.price - point.price,
		};
	} else if (
		(targetItem.kind === 'rectangle' || targetItem.kind === 'fibo') &&
		targetItem.end
	) {
		dragDidMove = false;
		dragState = {
			type: 'move-rect',
			id: targetItem.id,
			anchor: point,
			origStart: { ...targetItem.start },
			origEnd: { ...targetItem.end },
		};
	} else if (targetItem.kind === 'segment') {
		const endPt = targetItem.end ?? targetItem.start;
		dragDidMove = false;
		dragState = {
			type: 'move-segment',
			id: targetItem.id,
			anchor: point,
			origStart: { ...targetItem.start },
			origEnd: { ...endPt },
		};
	}

	capturePointer(event);
}

function handleBuySellEntryPointerDown(event: PointerEvent, item: DrawingObject) {
	if (event.button !== 0 || props.activeTool !== 'none') return;
	event.stopPropagation();
	if (!canEditDrawing(item) || item.kind !== 'buy_sell' || !item.end) return;
	const point = pickPoint(event, false);
	if (!point) return;
	selectedId.value = item.id;
	dragState = {
		type: 'move-buy-sell',
		id: item.id,
		anchor: point,
		origStart: { ...item.start },
		origEnd: { ...item.end },
		origTargetPrice: item.targetPrice ?? item.start.price,
		origStopPrice: item.stopPrice ?? item.start.price,
	};
	capturePointer(event);
}

function handleBuySellLevelPointerDown(
	event: PointerEvent,
	item: DrawingObject,
	level: 'top' | 'bottom'
) {
	if (event.button !== 0 || props.activeTool !== 'none') return;
	event.stopPropagation();
	if (!canEditDrawing(item) || item.kind !== 'buy_sell') return;
	const isTargetLevel = (level === 'top') === (item.side === 'buy');
	const levelPrice = isTargetLevel ? item.targetPrice : item.stopPrice;
	if (levelPrice === undefined) return;
	selectedId.value = item.id;
	dragState = { type: 'resize-buy-sell-level', id: item.id, level };
	buySellResizeGuideY.value = priceToY(levelPrice);
	capturePointer(event);
}

function handleBuySellWidthPointerDown(event: PointerEvent, item: DrawingObject) {
	if (event.button !== 0 || props.activeTool !== 'none') return;
	event.stopPropagation();
	if (!canEditDrawing(item) || item.kind !== 'buy_sell') return;
	selectedId.value = item.id;
	dragState = { type: 'resize-buy-sell-width', id: item.id };
	capturePointer(event);
}

function handleRectRightEdgePointerDown(event: PointerEvent, item: DrawingObject) {
	if (event.button !== 0) return;
	if (props.activeTool !== 'none') return;
	event.stopPropagation();
	if (!canEditDrawing(item)) return;
	selectedId.value = item.id;
	dragDidMove = false;
	dragState = { type: 'resize-rect-end', id: item.id };
	capturePointer(event);
}

function handleSegmentRightPointerDown(event: PointerEvent, item: DrawingObject) {
	if (event.button !== 0) return;
	if (props.activeTool !== 'none') return;
	event.stopPropagation();
	if (!canEditDrawing(item)) return;
	selectedId.value = item.id;
	dragState = {
		type: 'resize-segment-end',
		id: item.id,
		startPrice: item.start.price,
	};
	capturePointer(event);
}

function pickBuySellWidthPoint(event: PointerEvent): PriceTimePoint | null {
	const point = pickPoint(event, false);
	const coords = getLocalCoords(event);
	const lastCandle = props.candles[props.candles.length - 1];
	if (!point || !coords || !lastCandle) return point;
	const lastX = timeToCoordinate(props.chart, lastCandle.time);
	const barSpacing = props.chart?.timeScale().options().barSpacing;
	if (lastX === null || typeof barSpacing !== 'number' || barSpacing <= 0 || coords.x <= lastX) {
		return point;
	}
	return {
		...point,
		time: (lastCandle.time +
			((coords.x - lastX) / barSpacing) * TIMEFRAME_SECONDS[props.timeframe]) as UTCTimestamp,
	};
}

function handlePointerMove(event: PointerEvent) {
	if (dragState.type === 'none') {
		if (props.activeTool !== 'none') {
			focusedId.value = null;
			pickPoint(
				event,
				props.activeTool !== 'position-buy' && props.activeTool !== 'position-sell'
			);
		} else {
			clearMagnetTarget();
			const coords = getLocalCoords(event);
			focusedId.value = coords
				? findFocusedDrawingId(computedShapes.value, coords.x, coords.y)
				: null;
		}
		syncChartCrosshair(event);
		return;
	}

	dragDidMove = true;

	if (dragState.type === 'draft-rect') {
		const point = pickPoint(event, true);
		if (!point) return;
		applyDragUpdate(point);
		return;
	}

	if (dragState.type === 'draft-segment') {
		const point = pickPoint(event, true);
		if (!point) return;
		applyDragUpdate(point, magnetTarget.value?.price);
		return;
	}

	if (dragState.type === 'draft-trend') {
		const requiredKind = dragState.startAnchorKind === 'high' ? 'low' : 'high';
		const anchor = resolveTrendPoint(event, requiredKind);
		if (anchor && Number(anchor.point.time) !== Number(dragState.start.time)) {
			updateTrendDraft(anchor.point);
		}
		return;
	}

	if (dragState.type === 'resize-trend-start' || dragState.type === 'resize-trend-end') {
		const anchor = resolveTrendPoint(event, dragState.anchorKind);
		if (anchor) applyDragUpdate(anchor.point, anchor.point.price);
		return;
	}

	if (
		dragState.type === 'resize-buy-sell-level'
	) {
		const point = pickPoint(event, false);
		if (!point) return;
		buySellResizeGuideY.value = priceToY(point.price);
		applyDragUpdate(point);
		return;
	}

	if (dragState.type === 'move-buy-sell') {
		const point = pickPoint(event, false);
		if (!point) return;
		applyDragUpdate(point);
		return;
	}

	if (dragState.type === 'resize-buy-sell-width') {
		const point = pickBuySellWidthPoint(event);
		if (!point) return;
		applyDragUpdate(point);
		return;
	}

	if (dragState.type === 'resize-rect-end') {
		const point = pickPoint(event, true);
		if (!point) return;
		applyDragUpdate(point);
		return;
	}

	if (dragState.type === 'resize-segment-end') {
		const point = pickPoint(event, true);
		if (!point) return;
		applyDragUpdate(point, magnetTarget.value?.price);
		return;
	}

	if (dragState.type === 'move-ray') {
		const point = pickPoint(event, true);
		if (!point) return;
		applyDragUpdate(point, magnetTarget.value?.price);
		return;
	}

	if (dragState.type === 'move-rect') {
		const point = pickPoint(event, false);
		if (!point) return;
		applyDragUpdate(point);
		return;
	}

	if (dragState.type === 'move-segment') {
		const point = pickPoint(event, true);
		if (!point) return;
		applyDragUpdate(point, magnetTarget.value?.price);
		return;
	}
}

function applyDragUpdate(point: PriceTimePoint, snappedPrice?: number) {
	const mode = dragState;
	const lastCandle = props.candles[props.candles.length - 1];
	const maxEndTime = lastCandle
		? lastCandle.time + TIMEFRAME_SECONDS[props.timeframe] * 5
		: undefined;
	commitDrawings(
		props.drawings.map(
			(drawing) =>
				updateDrawingForDrag(drawing, mode, point, snappedPrice, maxEndTime) ?? drawing
		)
	);
}

function handlePointerUp(event: PointerEvent) {
	const mode = dragState;
	if (event.type === 'pointerup' && mode.type === 'draft-trend') {
		const requiredKind = mode.startAnchorKind === 'high' ? 'low' : 'high';
		const anchor = resolveTrendPoint(event, requiredKind);
		if (anchor && Number(anchor.point.time) !== Number(mode.start.time)) {
			updateTrendDraft(anchor.point);
		}
		const completed = props.drawings.some((drawing) => drawing.id === mode.id);
		if (completed) {
			emit('clear-tool');
			resetInteraction();
		} else {
			resetInteraction(true, true);
		}
		return;
	}
	if (
		event.type === 'pointerup' &&
		(mode.type === 'resize-trend-start' || mode.type === 'resize-trend-end')
	) {
		if (dragDidMove) {
			const anchor = resolveTrendPoint(event, mode.anchorKind);
			if (anchor) applyDragUpdate(anchor.point, anchor.point.price);
		}
		resetInteraction();
		return;
	}
	if (event.type === 'pointerup' && dragDidMove) {
		const usesMagnet =
			mode.type === 'move-ray' ||
			mode.type === 'move-segment' ||
			mode.type === 'draft-rect' ||
			mode.type === 'draft-segment' ||
			mode.type === 'resize-rect-end' ||
			mode.type === 'resize-segment-end';
		const point = pickPoint(event, usesMagnet);
		if (point) {
			applyDragUpdate(
				point,
				mode.type === 'move-ray' ||
					mode.type === 'move-segment' ||
					mode.type === 'draft-segment' ||
					mode.type === 'resize-segment-end'
					? magnetTarget.value?.price
					: undefined
			);
		}
	}
	if (
		dragState.type === 'draft-rect' ||
		dragState.type === 'draft-segment' ||
		dragState.type === 'draft-trend'
	) {
		emit('clear-tool');
	}
	resetInteraction();
}

function handlePointerCancel() {
	resetInteraction(true, true);
}

function handleLostPointerCapture() {
	if (capturedPointer && dragState.type !== 'none') handlePointerCancel();
}

function handleWindowBlur() {
	resetInteraction(true, true);
}

function handleDocumentKeyDown(event: KeyboardEvent) {
	if (event.key !== 'Escape') return;
	if (dragState.type === 'none' && !pendingFiboStart.value && props.activeTool === 'none') return;
	event.preventDefault();
	resetInteraction(true, true);
}

function syncChartCrosshair(event: PointerEvent) {
	if (!props.chart || !props.series) return;
	if (dragState.type !== 'none' || props.activeTool !== 'none') return;

	const coords = getLocalCoords(event);
	if (!coords) return;

	const rawTime = xToTime(coords.x);
	const rawPrice = yToPrice(coords.y);
	if (rawTime === null || rawPrice === null || !Number.isFinite(rawPrice)) return;

	const shiftedTime = toChartTimestamp(Number(rawTime));
	props.chart.setCrosshairPosition(rawPrice, shiftedTime, props.series);
}

function clearChartCrosshair() {
	clearMagnetTarget();
	focusedId.value = null;
	if (dragState.type === 'none') {
		props.chart?.clearCrosshairPosition();
	}
}

function updateSelectedStyle(patch: Partial<DrawingObject['style']>) {
	if (!selectedId.value) return;
	const id = selectedId.value;
	const drawing = props.drawings.find((item) => item.id === id);
	if (!drawing || (!canEditDrawing(drawing) && drawing.kind !== 'trend')) return;
	const stylePatch = drawing.kind === 'trend'
		? { lineWidth: patch.lineWidth }
		: patch;
	commitDrawings(
		props.drawings.map((d) =>
			d.id === id ? { ...d, style: { ...d.style, ...stylePatch } } : d
		)
	);
}

function saveSelectedAsPreset() {
	if (!selectedDrawing.value) return;
	emit('save-preset', selectedDrawing.value);
}

function deleteSelected() {
	if (!selectedId.value) return;
	const id = selectedId.value;
	const drawing = props.drawings.find((item) => item.id === id);
	if (!drawing || (!canEditDrawing(drawing) && drawing.kind !== 'trend')) return;
	selectedId.value = null;
	commitDrawings(props.drawings.filter((d) => d.id !== id));
}

function clearSelection() {
	selectedId.value = null;
}

defineExpose({
	clearSelection,
});

const computedShapes = computed<ProjectedDrawing[]>(() => {
	void renderTick.value;
	void props.candles.length;

	const fullWidth = overlayRef.value?.clientWidth ?? 800;
	const paneWidth = props.chart?.timeScale().width() ?? fullWidth;
	const currentSeconds = TIMEFRAME_SECONDS[props.timeframe];
	const visibleDrawings = props.drawings.filter((drawing) => {
		if (drawing.kind === 'fibo' || drawing.kind === 'buy_sell') {
			return drawing.sourceTimeframe === props.timeframe;
		}
		if (!drawing.sourceTimeframe) return true;
		return currentSeconds <= TIMEFRAME_SECONDS[drawing.sourceTimeframe];
	});
	return projectDrawings(visibleDrawings, {
		timeToX,
		priceToY,
		leftEdge: 0,
		rightEdge: Math.max(0, paneWidth),
		projectedStartTime: (drawing) =>
			findMatchingLtfAnchorTime(drawing) ?? drawing.start.time,
		trendStartX: (drawing) => getTrendStartX(drawing),
		segmentStartX: getSegmentStartX,
		segmentEndX: getSegmentEndX,
		trendEndX: getTrendEndX,
		buySellStartX: getBuySellX,
		buySellEndX: getBuySellX,
	});
});

watch(
	() => [props.chart, props.series, props.symbol, props.timeframe],
	() => {
		if (dragState.type === 'draft-trend') resetInteraction(true, true);
		else releaseCapturedPointer();
		selectedId.value = null;
		focusedId.value = null;
		buySellResizeGuideY.value = null;
		pendingFiboStart.value = null;
		dragState = { type: 'none' };
		clearMagnetTarget();
		bumpRender();
	}
);

watch(
	() => props.chart,
	(chart, previousChart) => {
		previousChart?.timeScale().unsubscribeVisibleLogicalRangeChange(onRangeOrSize);
		chart?.timeScale().subscribeVisibleLogicalRangeChange(onRangeOrSize);
	},
	{ immediate: true }
);

watch(
	() => props.activeTool,
	(tool) => {
		if (
			pendingFiboStart.value &&
			tool !== `fibo-${pendingFiboStart.value.direction}`
		) {
			pendingFiboStart.value = null;
		}
	}
);

watch(
	() => props.magnetEnabled,
	(enabled) => {
		if (!enabled) clearMagnetTarget();
	}
);

watch(
	() => props.activeTool,
	(tool) => {
		if (tool !== 'none') {
			focusedId.value = null;
			clearMagnetTarget();
		}
	}
);

onMounted(() => {
	window.addEventListener('resize', onRangeOrSize);
	window.addEventListener('blur', handleWindowBlur);
	document.addEventListener('keydown', handleDocumentKeyDown);
	pollSyncId = window.setInterval(onRangeOrSize, 120);
});

onBeforeUnmount(() => {
	window.removeEventListener('blur', handleWindowBlur);
	document.removeEventListener('keydown', handleDocumentKeyDown);
	releaseCapturedPointer();
	props.chart?.timeScale().unsubscribeVisibleLogicalRangeChange(onRangeOrSize);
	window.removeEventListener('resize', onRangeOrSize);
	if (pollSyncId !== null) {
		window.clearInterval(pollSyncId);
		pollSyncId = null;
	}
	if (rafId !== null) {
		window.cancelAnimationFrame(rafId);
		rafId = null;
	}
});
</script>

<template>
	<div class="pointer-events-none absolute inset-0 z-10">
		<!-- Компактная панель свойств выбранного элемента -->
		<DrawingStyleToolbar v-if="selectedDrawing" :drawing="selectedDrawing" @update-style="updateSelectedStyle"
			@save-preset="saveSelectedAsPreset" @delete="deleteSelected" />
		<!-- SVG overlay for rays, segments, rectangles, and Fibo ranges -->
		<svg ref="overlayRef" class="h-full w-full"
			:class="activeTool !== 'none' ? 'pointer-events-auto cursor-crosshair' : 'pointer-events-none'"
			@pointerdown="handleOverlayPointerDown" @pointermove="handlePointerMove" @pointerup="handlePointerUp"
			@pointercancel="handlePointerCancel" @lostpointercapture="handleLostPointerCapture"
			@pointerleave="clearChartCrosshair">
			<g v-for="highlight in snapshotHighlights" :key="highlight.id" class="pointer-events-none">
				<rect :x="highlight.x - highlight.width / 2" :y="highlight.top" :width="highlight.width"
					:height="highlight.height" rx="1" :fill="highlight.color"
					:fill-opacity="highlight.kind === 'snr' ? 1 : 0.60" />
			</g>

			<g v-for="guide in snrPriceGuides" :key="guide.id" class="pointer-events-none">
				<line :x1="guide.x1" :x2="guide.x2" :y1="guide.y" :y2="guide.y" :stroke="guide.color" stroke-width="1.5"
					stroke-dasharray="3 4" />
				<text :x="guide.x2 + 5" :y="guide.y" :fill="guide.color" font-size="11" font-family="monospace"
					dominant-baseline="middle">
					{{ guide.label }}
				</text>
			</g>

			<g v-for="shape in computedShapes" :key="shape.item.id" class="pointer-events-auto cursor-move">
				<TrendDrawing v-if="shape.kind === 'trend'" :item="shape.item" :x1="shape.x1" :y1="shape.y1"
					:x2="shape.x2" :y2="shape.y2" :mid-x="shape.midX" :mid-y="shape.midY"
					:selected="selectedId === shape.item.id" :editable="canEditDrawing(shape.item)"
					@shape-pointer-down="handleTrendShapePointerDown"
					@start-handle-pointer-down="handleTrendStartPointerDown"
					@end-handle-pointer-down="handleTrendEndPointerDown" />

				<RayDrawing v-if="shape.kind === 'ray'" :item="shape.item" :x1="shape.x1" :y1="shape.y1" :x2="shape.x2"
					:y2="shape.y2" @shape-pointer-down="handleShapePointerDown" :focused="focusedId === shape.item.id" />

				<SegmentDrawing v-else-if="shape.kind === 'segment'" :item="shape.item" :x1="shape.x1" :y1="shape.y1"
					:x2="shape.x2" :end-x="shape.endX" :selected="selectedId === shape.item.id"
					@shape-pointer-down="handleShapePointerDown" @right-handle-pointer-down="handleSegmentRightPointerDown"
					:focused="focusedId === shape.item.id" />

				<RectangleDrawing v-else-if="shape.kind === 'rectangle'" :item="shape.item" :left="shape.left" :top="shape.top"
					:width="shape.width" :height="shape.height" :selected="selectedId === shape.item.id"
					@shape-pointer-down="handleShapePointerDown" @right-handle-pointer-down="handleRectRightEdgePointerDown" />

				<FiboDrawing v-else-if="shape.kind === 'fibo'" :item="shape.item" :left="shape.left" :right="shape.right"
					:y-top="shape.yTop" :y-mid="shape.yMid" :y-bottom="shape.yBottom"
					@shape-pointer-down="handleShapePointerDown" />

				<BuySellDrawing v-else-if="shape.kind === 'buy_sell'" :item="shape.item" :left="shape.left" :right="shape.right"
					:y-entry="shape.yEntry" :y-target="shape.yTarget" :y-stop="shape.yStop" :y-top="shape.yTop"
					:y-bottom="shape.yBottom"
					:entry-label="formatPositionEntryLabel(shape.entryPrice, shape.targetPrice, shape.stopPrice)"
					:target-label="formatPositionLevelLabel('TP', shape.targetPrice, shape.entryPrice)"
					:stop-label="formatPositionLevelLabel('SL', shape.stopPrice, shape.entryPrice)"
					:selected="selectedId === shape.item.id" @entry-pointer-down="handleBuySellEntryPointerDown"
					@level-pointer-down="handleBuySellLevelPointerDown" @width-pointer-down="handleBuySellWidthPointerDown" />
			</g>

			<line v-if="buySellResizeGuideY !== null" x1="0" :x2="plotWidth" :y1="buySellResizeGuideY"
				:y2="buySellResizeGuideY" stroke="#94a3b8" stroke-width="1" stroke-dasharray="3 4" stroke-opacity="0.65"
				class="pointer-events-none" />

			<!-- Индикатор магнитной привязки к H / L / C при наведении или протягивании конца -->
			<g v-if="magnetTarget" class="pointer-events-none">
				<circle :cx="magnetTarget.x" :cy="magnetTarget.y" r="7" fill="rgba(245, 158, 11, 0.16)" stroke="#fbbf24"
					stroke-width="1.5" />
				<circle :cx="magnetTarget.x" :cy="magnetTarget.y" r="2.2" fill="#fde68a" />
			</g>
		</svg>
	</div>
</template>