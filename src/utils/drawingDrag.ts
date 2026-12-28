import type { UTCTimestamp } from 'lightweight-charts';
import type { DrawingObject, PriceTimePoint } from '../types/drawings';

export type DragMode =
	| { type: 'none' }
	| { type: 'draft-rect'; id: string; start: PriceTimePoint }
	| { type: 'draft-segment'; id: string; start: PriceTimePoint }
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
	| { type: 'resize-segment-end'; id: string }
	| { type: 'resize-trend-start'; id: string }
	| { type: 'resize-trend-end'; id: string }
	| {
			type: 'move-buy-sell';
			id: string;
			anchor: PriceTimePoint;
			origStart: PriceTimePoint;
			origEnd: PriceTimePoint;
			origTargetPrice: number;
			origStopPrice: number;
	  }
	| { type: 'resize-buy-sell-level'; id: string; level: 'top' | 'bottom' | 'tp1' };

function boundedTime(time: number): UTCTimestamp {
	return Math.max(1, Math.floor(time)) as UTCTimestamp;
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
			return {
				...drawing,
				end: {
					time: (maxEndTime === undefined
						? Number(point.time)
						: Math.min(Number(point.time), maxEndTime)) as UTCTimestamp,
					price: mode.start.price,
				},
			};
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
			return {
				...drawing,
				end: {
					time: (maxEndTime === undefined
						? Number(point.time)
						: Math.min(Number(point.time), maxEndTime)) as UTCTimestamp,
					price: drawing.start.price,
				},
			};
		case 'resize-trend-start':
			if (drawing.kind !== 'trend') return null;
			return {
				...drawing,
				start: point,
				direction: Number(point.time) < Number(drawing.end?.time ?? point.time)
					? (point.price < (drawing.end?.price ?? point.price) ? 'up' : 'down')
					: (point.price < (drawing.end?.price ?? point.price) ? 'down' : 'up'),
			};
		case 'resize-trend-end':
			if (drawing.kind !== 'trend') return null;
			return {
				...drawing,
				end: point,
				direction: Number(drawing.start.time) < Number(point.time)
					? (drawing.start.price < point.price ? 'up' : 'down')
					: (drawing.start.price < point.price ? 'down' : 'up'),
			};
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
				tp1Price: (drawing.tp1Price ?? (mode.origStart.price + mode.origTargetPrice) / 2) + dp,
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
			if (mode.level === 'tp1') {
				const minPrice = Math.min(drawing.start.price, drawing.targetPrice);
				const maxPrice = Math.max(drawing.start.price, drawing.targetPrice);
				const minDistance = Math.max(
					Math.abs(drawing.start.price) * 1e-8,
					Number.EPSILON
				);
				const price = Math.min(
					maxPrice - minDistance,
					Math.max(minPrice + minDistance, point.price)
				);
				return { ...drawing, tp1Price: price };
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
				? Math.max(drawing.start.price + minDistance * 2, point.price)
				: Math.min(drawing.start.price - minDistance * 2, point.price);
			if (!updatesTarget) return { ...drawing, stopPrice: price };
			const tp1Price = drawing.tp1Price ?? (drawing.start.price + drawing.targetPrice) / 2;
			const minPrice = Math.min(drawing.start.price, price);
			const maxPrice = Math.max(drawing.start.price, price);
			const tp1MinDistance = Math.max(
				Math.abs(drawing.start.price) * 1e-8,
				Number.EPSILON
			);
			return {
				...drawing,
				targetPrice: price,
				tp1Price: Math.min(
					maxPrice - tp1MinDistance,
					Math.max(minPrice + tp1MinDistance, tp1Price)
				),
			};
		}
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
			const dt = Number(point.time) - Number(mode.anchor.time);
			const spanSec = Math.max(
				0,
				Number(mode.origEnd.time) - Number(mode.origStart.time)
			);
			const maxStartTime =
				maxEndTime === undefined ? Number.POSITIVE_INFINITY : maxEndTime - spanSec;
			const startTime = Math.min(
				boundedTime(Number(mode.origStart.time) + dt),
				maxStartTime
			) as UTCTimestamp;
			const nextPrice = snappedPrice ?? mode.origStart.price + point.price - mode.anchor.price;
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
