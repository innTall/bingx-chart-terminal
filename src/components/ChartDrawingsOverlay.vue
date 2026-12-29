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
import ConfirmDeleteDialog from './ConfirmDeleteDialog.vue';
import {
	DEFAULT_DRAWING_STYLE,
	type DrawingKind,
	type DrawingObject,
	type DrawingPreset,
	type FiboDirection,
	type PriceTimePoint,
} from '../types/drawings';
import type { Candle } from '../types/market';
import {
	MAGNET_CONFIG,
	resolveMagnetState,
	type MagnetAnchorKind,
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
	calculateWeightedRiskReward,
	findFocusedDrawingId,
	projectDrawings,
	type ProjectedDrawing,
} from '../utils/drawingGeometry';
import { updateDrawingForDrag, type DragMode } from '../utils/drawingDrag';
import { clampBuySellTp1Price } from '../utils/buySellPrices';
import { formatInstrumentPrice } from '../utils/priceFormatting';

const props = defineProps<{
	chart: IChartApi | null;
	series: ISeriesApi<'Candlestick'> | null;
	candles: readonly Candle[];
	symbol: string;
	timeframe: Timeframe;
	activeTool: DrawingToolType;
	magnetEnabled: boolean;
	drawings: readonly DrawingObject[];
	tickSize?: number | null;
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
const buySellResizeGuideX = ref<number | null>(null);
const pendingTrendStart = ref<PriceTimePoint | null>(null);
const pendingBuySellReplacement = ref<{
	point: PriceTimePoint;
	side: 'buy' | 'sell';
} | null>(null);
const pendingFiboStart = ref<{
	point: PriceTimePoint;
	direction: FiboDirection;
	style: DrawingObject['style'];
} | null>(null);

let dragState: DragMode = { type: 'none' };
let dragDidMove = false;
let rafId: number | null = null;

const recentCandles = computed(() =>
	props.candles.length > MAGNET_CONFIG.recentCandleLimit
		? props.candles.slice(-MAGNET_CONFIG.recentCandleLimit)
		: props.candles
);

const selectedDrawing = computed(
	() =>
		props.drawings.find((drawing) => drawing.id === selectedId.value && canEditDrawing(drawing)) ??
		null
);

function canEditDrawing(drawing: DrawingObject): boolean {
	if (drawing.source === 'auto') return false;
	if (drawing.kind === 'trend') return true;
	if (drawing.kind === 'buy_sell') {
		return drawing.sourceTimeframe === props.timeframe;
	}
	if (!drawing.sourceTimeframe) return true;
	return TIMEFRAME_SECONDS[props.timeframe] >= TIMEFRAME_SECONDS[drawing.sourceTimeframe];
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

function getSegmentStartX(
	drawing: DrawingObject,
	startTime: UTCTimestamp
): number | null {
	const x = timeToX(startTime);
	if (x !== null) return x;

	const firstLoadedTime = props.candles[0]?.time;
	if (
		drawing.kind === 'segment' &&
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
		if (lastX === null || typeof barSpacing !== 'number') return null;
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
	if (lastX === null || typeof barSpacing !== 'number' || barSpacing <= 0) return null;
	return (
		lastX +
		((Number(time) - lastCandle.time) / TIMEFRAME_SECONDS[props.timeframe]) * barSpacing
	);
}

function xToTime(x: number): UTCTimestamp | null {
	return coordinateToTime(props.chart, x);
}

function formatPositionPrice(price: number): string {
	return formatInstrumentPrice(price, props.tickSize, props.candles[props.candles.length - 1]?.close ?? price);
}

function formatPositionLevelLabel(label: 'TP' | 'TP1' | 'SL', price: number, entry: number): string {
	const percentage = (Math.abs(price - entry) / Math.abs(entry)) * 100;
	const sign = percentage > 0 ? '+' : '';
	return `${label} ${formatPositionPrice(price)} (${sign}${percentage.toFixed(1)}%)`;
}

function formatPositionEntryLabel(
	entry: number,
	tp1: number,
	target: number,
	stop: number
): string {
	const weightedRiskReward = calculateWeightedRiskReward(entry, tp1, target, stop);
	const ratio = weightedRiskReward === null ? '—' : weightedRiskReward.toFixed(1);
	return `Entry ${formatPositionPrice(entry)} ${ratio}`;
}

function getBuySellLeft(id: string): number | null {
	const shape = computedShapes.value.find((candidate) => candidate.item.id === id);
	return shape?.kind === 'buy_sell' ? shape.left : null;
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
		props.activeTool === 'rectangle' ||
		dragState.type === 'draft-segment' ||
		dragState.type === 'draft-rect' ||
		dragState.type === 'resize-segment-end' ||
		dragState.type === 'resize-rect-end' ||
		dragState.type === 'move-segment' ||
		dragState.type === 'move-rect';
	const lastCandle = props.candles[props.candles.length - 1];
	if (isRightEdgeInteraction && lastCandle) {
		const lastX = timeToCoordinate(props.chart, lastCandle.time);
		const barSpacing = props.chart?.timeScale().options().barSpacing;
		if (lastX !== null && coords.x > lastX && typeof barSpacing === 'number' && barSpacing > 0) {
			const barsAfterLast = Math.min(5, (coords.x - lastX) / barSpacing);
			return {
				time: (lastCandle.time + barsAfterLast * TIMEFRAME_SECONDS[props.timeframe]) as UTCTimestamp,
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

function pickPoint(
	event: PointerEvent,
	useMagnet: boolean,
	anchorKinds?: readonly MagnetAnchorKind[]
): PriceTimePoint | null {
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
		anchorKinds,
	});

	if (resolved) {
		magnetTarget.value = resolved.snapped ? resolved.target : null;
		return resolved.point;
	}

	clearMagnetTarget();
	return pickRawPoint(event);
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

function usesCustomPresetLabel(kind: DrawingKind): boolean {
	return (
		props.activePreset?.kind === kind &&
		props.activePreset.id.startsWith('preset_') &&
		props.activePreset.label.trim().length > 0
	);
}

function commitDrawings(next: DrawingObject[]) {
	emit('update:drawings', next);
	bumpRender();
}

function manualDrawingCount(): number {
	return props.drawings.filter((drawing) => drawing.source !== 'auto').length;
}

function createBuySellDrawing(
	point: PriceTimePoint,
	side: 'buy' | 'sell',
	replacing = false
) {
	if (!replacing && manualDrawingCount() >= 20) return;

	const range = point.price * 0.01;
	const timeframeSeconds = TIMEFRAME_SECONDS[props.timeframe];
	const lastCandle = props.candles[props.candles.length - 1];
	const targetPrice = side === 'buy' ? point.price + range : point.price - range;
	const stopPrice = side === 'buy' ? point.price - range : point.price + range;
	const start = {
		...point,
		time: (lastCandle
			? lastCandle.time + timeframeSeconds * 2
			: Number(point.time)) as UTCTimestamp,
	};
	const id = `buy_sell_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
	const position: DrawingObject = {
		id,
		symbol: props.symbol,
		kind: 'buy_sell',
		side,
		start,
		end: {
			time: (Number(start.time) + timeframeSeconds * 10) as UTCTimestamp,
			price: start.price,
		},
		targetPrice,
		tp1Price: (start.price + targetPrice) / 2,
		stopPrice,
		sourceTimeframe: props.timeframe,
		style: { ...DEFAULT_DRAWING_STYLE, label: side === 'buy' ? 'Buy' : 'Sell' },
	};
	selectedId.value = id;
	focusedId.value = null;
	clearMagnetTarget();
	commitDrawings([
		...props.drawings.filter(
			(drawing) => drawing.kind !== 'buy_sell' || drawing.symbol !== props.symbol
		),
		position,
	]);
	emit('clear-tool');
}

function confirmBuySellReplacement() {
	const pending = pendingBuySellReplacement.value;
	pendingBuySellReplacement.value = null;
	if (pending) createBuySellDrawing(pending.point, pending.side, true);
}

function handleOverlayPointerDown(event: PointerEvent) {
	if (event.button !== 0) return;
	if (props.activeTool === 'none') return;

	const isPositionTool =
		props.activeTool === 'position-buy' || props.activeTool === 'position-sell';
	const point = pickPoint(
		event,
		!isPositionTool,
		props.activeTool === 'trend' ? ['high', 'low'] : undefined
	);
	if (!point) return;

	if (isPositionTool) {
		const side = props.activeTool === 'position-buy' ? 'buy' : 'sell';
		const existingPosition = props.drawings.some(
			(drawing) => drawing.kind === 'buy_sell' && drawing.symbol === props.symbol
		);
		if (existingPosition) {
			pendingBuySellReplacement.value = { point, side };
			return;
		}
		createBuySellDrawing(point, side);
		return;
	}

	if (props.activeTool === 'trend') {
		if (!pendingTrendStart.value) {
			pendingTrendStart.value = point;
			return;
		}

		const first = pendingTrendStart.value;
		const second = point;
		pendingTrendStart.value = null;
		if (manualDrawingCount() >= 20) return;

		const start = first;
		const end = second;
		const leftIsLower = Number(start.time) < Number(end.time)
			? start.price < end.price
			: end.price < start.price;
		const id = `trend_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
		const nextItem: DrawingObject = {
			id,
			symbol: props.symbol,
			kind: 'trend',
			direction: leftIsLower ? 'up' : 'down',
			start,
			end,
			sourceTimeframe: props.timeframe,
			style: {
				...DEFAULT_DRAWING_STYLE,
				color: leftIsLower ? '#22c55e' : '#f43f5e',
				label: 'Trend',
			},
		};
		selectedId.value = id;
		clearMagnetTarget();
		commitDrawings([...props.drawings, nextItem]);
		emit('clear-tool');
		return;
	}

	if (props.activeTool === 'fibo-up' || props.activeTool === 'fibo-down') {
		if (!pendingFiboStart.value) {
			if (manualDrawingCount() >= 20) return;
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
		if (manualDrawingCount() >= 20) return;
		const id = `ray_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
		const nextItem: DrawingObject = {
			id,
			symbol: props.symbol,
			kind: 'ray',
			customLabel: usesCustomPresetLabel('ray'),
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
		if (manualDrawingCount() >= 20) return;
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
		(event.currentTarget as Element | null)?.setPointerCapture?.(event.pointerId);
		return;
	}

	if (props.activeTool === 'segment') {
		if (manualDrawingCount() >= 20) return;
		const id = `seg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
		const nextItem: DrawingObject = {
			id,
			symbol: props.symbol,
			kind: 'segment',
			customLabel: usesCustomPresetLabel('segment'),
			start: point,
			end: { time: point.time, price: point.price },
			sourceTimeframe: props.timeframe,
			style: buildInitialStyle('segment'),
		};
		selectedId.value = id;
		commitDrawings([...props.drawings, nextItem]);
		dragDidMove = false;
		dragState = { type: 'draft-segment', id, start: point };
		(event.currentTarget as Element | null)?.setPointerCapture?.(event.pointerId);
	}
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

	(event.currentTarget as Element | null)?.setPointerCapture?.(event.pointerId);
}

function handleBuySellEntryPointerDown(event: PointerEvent, item: DrawingObject) {
	if (event.button !== 0 || props.activeTool !== 'none') return;
	event.stopPropagation();
	if (!canEditDrawing(item) || item.kind !== 'buy_sell' || !item.end) return;
	const point = pickBuySellPoint(event);
	if (!point) return;
	selectedId.value = item.id;
	buySellResizeGuideY.value = priceToY(item.start.price);
	buySellResizeGuideX.value = getBuySellLeft(item.id);
	dragState = {
		type: 'move-buy-sell',
		id: item.id,
		anchor: point,
		origStart: { ...item.start },
		origEnd: { ...item.end },
		origTargetPrice: item.targetPrice ?? item.start.price,
		origTp1Price: clampBuySellTp1Price(
			item.start.price,
			item.targetPrice ?? item.start.price,
			item.tp1Price
		),
		origStopPrice: item.stopPrice ?? item.start.price,
	};
	(event.currentTarget as Element | null)?.setPointerCapture?.(event.pointerId);
}

function handleBuySellLevelPointerDown(
	event: PointerEvent,
	item: DrawingObject,
	level: 'top' | 'bottom' | 'tp1'
) {
	if (event.button !== 0 || props.activeTool !== 'none') return;
	event.stopPropagation();
	if (!canEditDrawing(item) || item.kind !== 'buy_sell') return;
	const isTargetLevel = (level === 'top') === (item.side === 'buy');
	const levelPrice =
		level === 'tp1'
			? item.tp1Price ?? (item.start.price + (item.targetPrice ?? item.start.price)) / 2
			: isTargetLevel
				? item.targetPrice
				: item.stopPrice;
	if (levelPrice === undefined) return;
	selectedId.value = item.id;
	dragState = { type: 'resize-buy-sell-level', id: item.id, level };
	buySellResizeGuideY.value = priceToY(levelPrice);
	buySellResizeGuideX.value = getBuySellLeft(item.id);
	(event.currentTarget as Element | null)?.setPointerCapture?.(event.pointerId);
}

function handleRectRightEdgePointerDown(event: PointerEvent, item: DrawingObject) {
	if (event.button !== 0) return;
	if (props.activeTool !== 'none') return;
	event.stopPropagation();
	if (!canEditDrawing(item)) return;
	selectedId.value = item.id;
	dragDidMove = false;
	dragState = { type: 'resize-rect-end', id: item.id };
	(event.currentTarget as Element | null)?.setPointerCapture?.(event.pointerId);
}

function handleTrendEndpointPointerDown(
	event: PointerEvent,
	item: DrawingObject,
	endpoint: 'start' | 'end'
) {
	if (event.button !== 0 || props.activeTool !== 'none') return;
	event.stopPropagation();
	if (!canEditDrawing(item) || item.kind !== 'trend') return;
	selectedId.value = item.id;
	dragState = endpoint === 'start'
		? { type: 'resize-trend-start', id: item.id }
		: { type: 'resize-trend-end', id: item.id };
	(event.currentTarget as Element | null)?.setPointerCapture?.(event.pointerId);
}

function handleSegmentRightPointerDown(event: PointerEvent, item: DrawingObject) {
	if (event.button !== 0) return;
	if (props.activeTool !== 'none') return;
	event.stopPropagation();
	if (!canEditDrawing(item)) return;
	selectedId.value = item.id;
	dragState = { type: 'resize-segment-end', id: item.id };
	(event.currentTarget as Element | null)?.setPointerCapture?.(event.pointerId);
}

function pickBuySellPoint(event: PointerEvent): PriceTimePoint | null {
	const point = pickPoint(event, false);
	const coords = getLocalCoords(event);
	const lastCandle = props.candles[props.candles.length - 1];
	if (!point || !coords || !lastCandle) return point;
	const chartTime = xToTime(coords.x);
	if (chartTime !== null) return { ...point, time: chartTime };
	const lastX = timeToCoordinate(props.chart, lastCandle.time);
	const barSpacing = props.chart?.timeScale().options().barSpacing;
	if (lastX === null || typeof barSpacing !== 'number' || barSpacing <= 0) {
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
				props.activeTool !== 'position-buy' && props.activeTool !== 'position-sell',
				props.activeTool === 'trend' ? ['high', 'low'] : undefined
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
		// Сегмент строго горизонтальный и правый край не цепляется
		clearMagnetTarget();
		const point = pickPoint(event, false);
		if (!point) return;
		applyDragUpdate(point);
		return;
	}

	if (dragState.type === 'resize-trend-start' || dragState.type === 'resize-trend-end') {
		const point = pickPoint(event, true, ['high', 'low']);
		if (!point) return;
		applyDragUpdate(point);
		return;
	}

	if (
		dragState.type === 'resize-buy-sell-level'
	) {
		const point = pickPoint(event, false);
		if (!point) return;
		buySellResizeGuideY.value = priceToY(point.price);
		applyDragUpdate(point);
		buySellResizeGuideX.value = getBuySellLeft(dragState.id);
		return;
	}

	if (dragState.type === 'move-buy-sell') {
		const point = pickBuySellPoint(event);
		if (!point) return;
		buySellResizeGuideY.value = priceToY(point.price);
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
		// Правый край сегмента тянется свободно без магнита, сохраняя горизонтальность
		clearMagnetTarget();
		const point = pickPoint(event, false);
		if (!point) return;
		applyDragUpdate(point);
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
	if (event.type === 'pointerup' && dragDidMove) {
		const usesMagnet =
			mode.type === 'move-ray' ||
			mode.type === 'draft-rect' ||
			mode.type === 'resize-rect-end' ||
			mode.type === 'resize-trend-start' ||
			mode.type === 'resize-trend-end';
		const point = mode.type === 'move-buy-sell'
			? pickBuySellPoint(event)
			: pickPoint(
					event,
					usesMagnet,
					mode.type === 'resize-trend-start' || mode.type === 'resize-trend-end'
						? ['high', 'low']
						: undefined
				);
		if (point) {
			applyDragUpdate(
				point,
				mode.type === 'move-ray' ? magnetTarget.value?.price : undefined
			);
		}
	}
	if (dragState.type === 'draft-rect' || dragState.type === 'draft-segment') {
		emit('clear-tool');
	}
	dragState = { type: 'none' };
	dragDidMove = false;
	buySellResizeGuideY.value = null;
	buySellResizeGuideX.value = null;
	clearMagnetTarget();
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
	if (!drawing || !canEditDrawing(drawing)) return;
	commitDrawings(
		props.drawings.map((d) =>
			d.id === id
				? {
						...d,
						...(patch.label !== undefined
							? { customLabel: patch.label.trim().length > 0 }
							: {}),
						style: { ...d.style, ...patch },
					}
				: d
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
	if (!drawing || !canEditDrawing(drawing)) return;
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
	const timeframeDrawings = props.drawings.filter((drawing) => {
		if (drawing.kind === 'trend') return true;
		if (drawing.kind === 'fibo' || drawing.kind === 'buy_sell') {
			return drawing.sourceTimeframe === props.timeframe;
		}
		if (!drawing.sourceTimeframe) return true;
		return currentSeconds <= TIMEFRAME_SECONDS[drawing.sourceTimeframe];
	});
	const autoLevelDrawings = timeframeDrawings
		.filter(
			(drawing) =>
				drawing.source === 'auto' &&
				drawing.kind === 'ray' &&
				(drawing.autoMetadata?.levelType === 'FH' ||
					drawing.autoMetadata?.levelType === 'FL')
		);
	const visibleDrawings = timeframeDrawings.filter((drawing) => {
		if (
			drawing.source === 'auto' ||
			drawing.kind === 'buy_sell' ||
			drawing.kind === 'fibo' ||
			drawing.kind === 'trend' ||
			(drawing.customLabel ?? drawing.style.label.trim().length > 0)
		) {
			return true;
		}
		const isHorizontalLevel =
			drawing.kind === 'ray' ||
			(drawing.kind === 'segment' &&
				drawing.end !== undefined &&
				drawing.start.price === drawing.end.price);
		if (!isHorizontalLevel) return true;
		return !autoLevelDrawings.some((autoDrawing) => {
			const tickSize = autoDrawing.autoMetadata?.tickSize;
			return (
				normalizeInstrumentPrice(drawing.start.price, tickSize) ===
				normalizeInstrumentPrice(autoDrawing.start.price, tickSize)
			);
		});
	});
	return projectDrawings(visibleDrawings, {
		timeToX,
		priceToY,
		leftEdge: 0,
		rightEdge: Math.max(0, paneWidth),
		projectedStartTime: (drawing) =>
			findMatchingLtfAnchorTime(drawing) ?? drawing.start.time,
		segmentStartX: getSegmentStartX,
		segmentEndX: getSegmentEndX,
		buySellStartX: getBuySellX,
	});
});

watch(
	() => {
		const lastCandle = props.candles[props.candles.length - 1];
		return lastCandle ? `${lastCandle.time}:${props.timeframe}:${props.candles.length}` : '';
	},
	() => {
		const lastCandle = props.candles[props.candles.length - 1];
		if (!lastCandle) return;
		const timeframeSeconds = TIMEFRAME_SECONDS[props.timeframe];
		const targetStartTime = (lastCandle.time + timeframeSeconds * 2) as UTCTimestamp;
		let changed = false;
		const nextDrawings = props.drawings.map((drawing) => {
			if (
				drawing.kind !== 'buy_sell' ||
				drawing.sourceTimeframe !== props.timeframe ||
				Number(drawing.start.time) === Number(targetStartTime)
			) {
				return drawing;
			}
			changed = true;
			return {
				...drawing,
				start: { ...drawing.start, time: targetStartTime },
				end: {
					...(drawing.end ?? drawing.start),
					time: (Number(targetStartTime) + timeframeSeconds * 10) as UTCTimestamp,
				},
			};
		});
		if (changed) emit('update:drawings', nextDrawings as DrawingObject[]);
	},
	{ immediate: true }
);

function normalizeInstrumentPrice(price: number, tickSize?: number): number {
	if (tickSize !== undefined && Number.isFinite(tickSize) && tickSize > 0) {
		const text = tickSize.toString().toLowerCase();
		const [coefficient, exponentText] = text.split('e');
		const precision = Math.max(
			0,
			Math.min(
				12,
				(coefficient?.split('.')[1]?.length ?? 0) - Number(exponentText ?? 0)
			)
		);
		return Number((Math.round(price / tickSize) * tickSize).toFixed(precision));
	}
	const referencePrice =
		props.candles[props.candles.length - 1]?.close ?? price;
	const integerLength = Math.trunc(Math.abs(referencePrice)).toString().length;
	const precision =
		integerLength >= 6
			? 0
			: Math.min(5, Math.max(0, 7 - integerLength - 1));
	return Number(price.toFixed(precision));
}

watch(
	() => [props.chart, props.series, props.symbol, props.timeframe],
	() => {
		selectedId.value = null;
		focusedId.value = null;
		buySellResizeGuideY.value = null;
		buySellResizeGuideX.value = null;
		pendingFiboStart.value = null;
		pendingTrendStart.value = null;
		dragState = { type: 'none' };
		clearMagnetTarget();
		bumpRender();
	}
);

watch(
	() => props.activeTool,
	(tool) => {
		if (tool !== 'trend') pendingTrendStart.value = null;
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
		pendingBuySellReplacement.value = null;
		if (tool !== 'none') {
			focusedId.value = null;
			clearMagnetTarget();
		}
	}
);

watch(
	() => [props.symbol, props.timeframe],
	() => {
		pendingBuySellReplacement.value = null;
	}
);

function handleDocumentKeyDown(event: KeyboardEvent) {
	if (event.key === 'Escape') {
		pendingBuySellReplacement.value = null;
		selectedId.value = null;
		focusedId.value = null;
		dragState = { type: 'none' };
		pendingTrendStart.value = null;
	}
}

onMounted(() => {
	document.addEventListener('keydown', handleDocumentKeyDown);
	const onRangeOrSize = () => bumpRender();
	props.chart?.timeScale().subscribeVisibleLogicalRangeChange(onRangeOrSize);
	window.addEventListener('resize', onRangeOrSize);

	const pollSync = window.setInterval(onRangeOrSize, 120);
	onBeforeUnmount(() => {
		window.clearInterval(pollSync);
		window.removeEventListener('resize', onRangeOrSize);
	});
});

onBeforeUnmount(() => {
	document.removeEventListener('keydown', handleDocumentKeyDown);
	if (rafId !== null) {
		window.cancelAnimationFrame(rafId);
		rafId = null;
	}
});
</script>

<template>
	<div class="pointer-events-none absolute inset-0 z-10">
		<div v-if="pendingBuySellReplacement"
			class="pointer-events-auto absolute inset-0 z-30 flex items-start justify-center bg-black/20 pt-3">
			<ConfirmDeleteDialog
				message="Replace the existing Buy/Sell setup?"
				@confirm="confirmBuySellReplacement"
				@cancel="pendingBuySellReplacement = null"
			/>
		</div>
		<!-- Компактная панель свойств выбранного элемента -->
		<DrawingStyleToolbar v-if="selectedDrawing" :drawing="selectedDrawing" @update-style="updateSelectedStyle"
			@save-preset="saveSelectedAsPreset" @delete="deleteSelected" />
		<!-- SVG overlay for rays, segments, rectangles, and Fibo ranges -->
		<svg ref="overlayRef" class="h-full w-full"
			:class="activeTool !== 'none' ? 'pointer-events-auto cursor-crosshair' : 'pointer-events-none'"
			@pointerdown="handleOverlayPointerDown" @pointermove="handlePointerMove" @pointerup="handlePointerUp"
			@pointercancel="handlePointerUp" @pointerleave="clearChartCrosshair">
			<g v-for="shape in computedShapes" :key="shape.item.id" class="pointer-events-auto cursor-move">
				<RayDrawing v-if="shape.kind === 'ray'" :item="shape.item" :x1="shape.x1" :y1="shape.y1" :x2="shape.x2"
					:y2="shape.y2" @shape-pointer-down="handleShapePointerDown" :focused="focusedId === shape.item.id"/>

				<TrendDrawing v-else-if="shape.kind === 'trend'" :item="shape.item"
					:x1="shape.x1" :y1="shape.y1" :x2="shape.x2" :y2="shape.y2"
					:selected="selectedId === shape.item.id" :focused="focusedId === shape.item.id"
					@shape-pointer-down="handleShapePointerDown"
					@endpoint-pointer-down="handleTrendEndpointPointerDown" />

				<SegmentDrawing v-else-if="shape.kind === 'segment'" :item="shape.item" :x1="shape.x1" :y1="shape.y1"
					:x2="shape.x2" :end-x="shape.endX" :selected="selectedId === shape.item.id"
					@shape-pointer-down="handleShapePointerDown" @right-handle-pointer-down="handleSegmentRightPointerDown" :focused="focusedId === shape.item.id"/>

				<RectangleDrawing v-else-if="shape.kind === 'rectangle'" :item="shape.item" :left="shape.left" :top="shape.top" :width="shape.width"
					:height="shape.height" :selected="selectedId === shape.item.id" @shape-pointer-down="handleShapePointerDown"
					@right-handle-pointer-down="handleRectRightEdgePointerDown" />

				<FiboDrawing v-else-if="shape.kind === 'fibo'" :item="shape.item" :left="shape.left"
					:right="shape.right" :y-top="shape.yTop" :y-mid="shape.yMid" :y-bottom="shape.yBottom"
					:ray-end="shape.rayEnd" @shape-pointer-down="handleShapePointerDown" />

				<BuySellDrawing v-else-if="shape.kind === 'buy_sell'" :item="shape.item" :left="shape.left"
					:right="shape.right" :y-entry="shape.yEntry" :y-tp1="shape.yTp1"
					:y-target="shape.yTarget" :y-stop="shape.yStop"
					:y-top="shape.yTop" :y-bottom="shape.yBottom"
					:entry-label="formatPositionEntryLabel(shape.entryPrice, shape.item.tp1Price ?? (shape.entryPrice + shape.targetPrice) / 2, shape.targetPrice, shape.stopPrice)"
					:tp1-label="formatPositionLevelLabel('TP1', shape.item.tp1Price ?? (shape.entryPrice + shape.targetPrice) / 2, shape.entryPrice)"
					:target-label="formatPositionLevelLabel('TP', shape.targetPrice, shape.entryPrice)"
					:stop-label="formatPositionLevelLabel('SL', shape.stopPrice, shape.entryPrice)"
					:selected="selectedId === shape.item.id"
					@entry-pointer-down="handleBuySellEntryPointerDown"
					@level-pointer-down="handleBuySellLevelPointerDown" />
			</g>

			<line v-if="buySellResizeGuideY !== null && buySellResizeGuideX !== null" x1="0"
				:x2="buySellResizeGuideX"
				:y1="buySellResizeGuideY" :y2="buySellResizeGuideY" stroke="#94a3b8"
				stroke-width="1" stroke-dasharray="3 4" stroke-opacity="0.65"
				class="pointer-events-none" />

			<!-- Индикатор магнитной привязки к H / L / C при наведении или протягивании конца -->
			<g v-if="magnetTarget" class="pointer-events-none">
				<circle :cx="magnetTarget.x" :cy="magnetTarget.y" r="7" fill="rgba(245, 158, 11, 0.16)"
					stroke="#fbbf24" stroke-width="1.5" />
				<circle :cx="magnetTarget.x" :cy="magnetTarget.y" r="2.2" fill="#fde68a" />
			</g>
		</svg>
	</div>
</template>