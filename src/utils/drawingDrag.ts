import type { UTCTimestamp } from 'lightweight-charts';
import {
	getTrendColor,
	getTrendDirection,
	type DrawingObject,
	type PriceTimePoint,
	type TrendAnchorKind,
} from '../types/drawings';

export type DragMode =
	| { type: 'none' }
	| { type: 'draft-rect'; id: string; start: PriceTimePoint }
	| { type: 'draft-segment'; id: string; start: PriceTimePoint }
	| {
			type: 'draft-trend';
			id: string;
			start: PriceTimePoint;
			startAnchorKind: TrendAnchorKind;
	  }
	| { type: 'move-ray'; id: string; offsetTime: number; offsetPrice: number }
	| {
			type: 'move-rect';
			id: string;
			anchor: PriceTimePoint;
			origStart: PriceTimePoint;
			origEnd: PriceTimePoint;
	  }
	| {
			type: 'move-segment';
			id: string;
			anchor: PriceTimePoint;
			origStart: PriceTimePoint;
			origEnd: PriceTimePoint;
	  }
	| { type: 'resize-rect-end'; id: string }
	| { type: 'resize-segment-end'; id: string; startPrice: number }
	| { type: 'resize-trend-start' | 'resize-trend-end'; id: string; anchorKind: TrendAnchorKind }
	| {
			type: 'move-buy-sell';
			id: string;
			anchor: PriceTimePoint;
			origStart: PriceTimePoint;
			origEnd: PriceTimePoint;
			origTargetPrice: number;
			origStopPrice: number;
	  }
	| { type: 'resize-buy-sell-level'; id: string; level: 'top' | 'bottom' }
	| { type: 'resize-buy-sell-width'; id: string };

function boundedTime(time: number): UTCTimestamp {
	return Math.max(1, Math.floor(time)) as UTCTimestamp;
}

function boundedSegmentTime(time: number, maxEndTime?: number): UTCTimestamp | null {
	if (!Number.isFinite(time)) return null;
	const limitedTime = maxEndTime === undefined ? time : Math.min(time, maxEndTime);
	return Number.isFinite(limitedTime) ? boundedTime(limitedTime) : null;
}

export function updateDrawingForDrag(
	drawing: DrawingObject,
	mode: DragMode,
	point: PriceTimePoint,
	snappedPrice?: number,
	maxEndTime?: number
): DrawingObject | null {
	if (mode.type === 'none') return null;
	if (drawing.id !== mode.id) return null;

	switch (mode.type) {
		case 'draft-rect':
			return {
				...drawing,
				end: {
					time: (maxEndTime === undefined
						? Number(point.time)
						: Math.min(Number(point.time), maxEndTime)) as UTCTimestamp,
					price: point.price,
				},
			};
		case 'draft-segment':
			{
				const endTime = boundedSegmentTime(Number(point.time), maxEndTime);
				const price = snappedPrice ?? mode.start.price;
				if (endTime === null || !Number.isFinite(price)) return null;
				return {
					...drawing,
					start: { ...drawing.start, price },
					end: {
						time: endTime,
						price,
					},
				};
			}
		case 'draft-trend': {
			if (snappedPrice === undefined || !drawing.end) return null;
			const endTime = boundedSegmentTime(Number(point.time), maxEndTime);
			if (endTime === null) return null;
			const end = { time: endTime, price: snappedPrice };
			const trendDirection = getTrendDirection(mode.start, end, mode.startAnchorKind);
			if (!trendDirection) return null;
			return {
				...drawing,
				end,
				startAnchorKind: mode.startAnchorKind,
				trendDirection,
				style: { ...drawing.style, color: getTrendColor(trendDirection), label: '' },
			};
		}
		case 'resize-rect-end':
			if (!drawing.end) return null;
			return {
				...drawing,
				end: {
					time: (maxEndTime === undefined
						? Number(point.time)
						: Math.min(Number(point.time), maxEndTime)) as UTCTimestamp,
					price: drawing.end.price,
				},
			};
		case 'resize-segment-end':
			{
				const endTime = boundedSegmentTime(Number(point.time), maxEndTime);
				const price = snappedPrice ?? mode.startPrice;
				if (endTime === null || !Number.isFinite(price)) return null;
				return {
					...drawing,
					start: { ...drawing.start, price },
					end: {
						time: endTime,
						price,
					},
				};
			}
		case 'resize-trend-start':
		case 'resize-trend-end': {
			if (drawing.kind !== 'trend' || !drawing.end || snappedPrice === undefined) {
				return null;
			}
			const expectedAnchorKind =
				mode.type === 'resize-trend-start'
					? drawing.startAnchorKind
					: drawing.startAnchorKind === 'high'
						? 'low'
						: 'high';
			if (mode.anchorKind !== expectedAnchorKind) return null;
			const time = boundedSegmentTime(Number(point.time), maxEndTime);
			if (time === null) return null;
			const nextPoint = { time, price: snappedPrice };
			const start = mode.type === 'resize-trend-start' ? nextPoint : drawing.start;
			const end = mode.type === 'resize-trend-end' ? nextPoint : drawing.end;
			if (!drawing.startAnchorKind) return null;
			const trendDirection = getTrendDirection(start, end, drawing.startAnchorKind);
			if (!trendDirection) return null;
			return {
				...drawing,
				start,
				end,
				trendDirection,
				style: { ...drawing.style, color: getTrendColor(trendDirection), label: '' },
			};
		}
		case 'move-buy-sell': {
			if (
				drawing.kind !== 'buy_sell' ||
				drawing.targetPrice === undefined ||
				drawing.stopPrice === undefined
			) {
				return null;
			}
			const dt = Number(point.time) - Number(mode.anchor.time);
			const dp = point.price - mode.anchor.price;
			const startTime = boundedTime(Number(mode.origStart.time) + dt);
			return {
				...drawing,
				start: { time: startTime, price: mode.origStart.price + dp },
				end: {
					time: boundedTime(Number(mode.origEnd.time) + dt),
					price: mode.origEnd.price + dp,
				},
				targetPrice: mode.origTargetPrice + dp,
				stopPrice: mode.origStopPrice + dp,
			};
		}
		case 'resize-buy-sell-level': {
			if (
				drawing.kind !== 'buy_sell' ||
				drawing.targetPrice === undefined ||
				drawing.stopPrice === undefined
			) {
				return null;
			}
			const side = drawing.side ?? 'buy';
			const updatesTarget =
				mode.level === 'top' ? side === 'buy' : side === 'sell';
			const targetIsAboveEntry = side === 'buy';
			const isLevelAboveEntry = updatesTarget
				? targetIsAboveEntry
				: !targetIsAboveEntry;
			const minDistance = Math.max(Math.abs(drawing.start.price) * 1e-8, Number.EPSILON);
			const price = isLevelAboveEntry
				? Math.max(drawing.start.price + minDistance, point.price)
				: Math.min(drawing.start.price - minDistance, point.price);
			return updatesTarget
				? { ...drawing, targetPrice: price }
				: { ...drawing, stopPrice: price };
		}
		case 'resize-buy-sell-width':
			if (drawing.kind !== 'buy_sell' || !drawing.end) return null;
			return {
				...drawing,
				end: {
					time: Math.max(Number(drawing.start.time) + 1, Number(point.time)) as UTCTimestamp,
					price: drawing.end.price,
				},
			};
		case 'move-ray':
			const rayIsSnapped = snappedPrice !== undefined;
			return {
				...drawing,
				start: {
					time: boundedTime(
						rayIsSnapped ? Number(point.time) : Number(point.time) + mode.offsetTime
					),
					price: rayIsSnapped ? snappedPrice : point.price + mode.offsetPrice,
				},
			};
		case 'move-rect': {
			const requestedDt = Number(point.time) - Number(mode.anchor.time);
			const maxDt =
				maxEndTime === undefined
					? Number.POSITIVE_INFINITY
					: maxEndTime -
						Math.max(Number(mode.origStart.time), Number(mode.origEnd.time));
			const dt = Math.min(requestedDt, maxDt);
			const dp = point.price - mode.anchor.price;
			return {
				...drawing,
				start: {
					time: boundedTime(Number(mode.origStart.time) + dt),
					price: mode.origStart.price + dp,
				},
				end: {
					time: boundedTime(Number(mode.origEnd.time) + dt),
					price: mode.origEnd.price + dp,
				},
			};
		}
		case 'move-segment': {
			if (
				!Number.isFinite(Number(point.time)) ||
				!Number.isFinite(point.price) ||
				!Number.isFinite(Number(mode.anchor.time)) ||
				!Number.isFinite(Number(mode.origStart.time)) ||
				!Number.isFinite(Number(mode.origEnd.time))
			) {
				return null;
			}
			const dt = Number(point.time) - Number(mode.anchor.time);
			const spanSec = Math.max(
				0,
				Number(mode.origEnd.time) - Number(mode.origStart.time)
			);
			if (!Number.isFinite(spanSec)) return null;
			const maxStartTime =
				maxEndTime === undefined ? Number.POSITIVE_INFINITY : maxEndTime - spanSec;
			const requestedStartTime =
				snappedPrice === undefined
					? Number(mode.origStart.time) + dt
					: Number(point.time);
			const startTime = boundedSegmentTime(requestedStartTime, maxStartTime);
			const nextPrice = snappedPrice ?? mode.origStart.price + point.price - mode.anchor.price;
			if (startTime === null || !Number.isFinite(nextPrice)) return null;
			return {
				...drawing,
				start: { time: startTime, price: nextPrice },
				end: {
					time: (Number(startTime) + spanSec) as UTCTimestamp,
					price: nextPrice,
				},
			};
		}
	}
}
