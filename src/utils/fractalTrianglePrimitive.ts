import type {
	IPrimitivePaneRenderer,
	IPrimitivePaneView,
	ISeriesPrimitive,
	SeriesAttachedParameter,
	SeriesType,
	Time,
} from 'lightweight-charts';
import { toChartTimestamp } from './chartCoordinates';
import type { Fractal } from './fractals';

export interface FractalTriangleOptions {
	color: string;
	size: number;
}

interface FractalTrianglePoint {
	x: number;
	y: number;
	type: Fractal['type'];
}

const DEFAULT_OPTIONS: FractalTriangleOptions = {
	color: '#9ca3af',
	size: 6,
};

class FractalTriangleRenderer implements IPrimitivePaneRenderer {
	private points: readonly FractalTrianglePoint[] = [];
	private options = DEFAULT_OPTIONS;

	setPoints(points: readonly FractalTrianglePoint[]) {
		this.points = points;
	}

	setOptions(options: FractalTriangleOptions) {
		this.options = options;
	}

	draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]) {
		if (this.points.length === 0) return;

		target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio, verticalPixelRatio }) => {
			context.fillStyle = this.options.color;
			const size = Math.max(1, Math.round(this.options.size * horizontalPixelRatio));
			const halfWidth = size / 2;
			const halfHeight = Math.max(1, Math.round(size * 0.4 * verticalPixelRatio));
			const gap = Math.round(5 * verticalPixelRatio);

			for (const point of this.points) {
				const x = Math.round(point.x * horizontalPixelRatio);
				const y =
					Math.round(point.y * verticalPixelRatio) +
					(point.type === 'high' ? -(gap + halfHeight) : gap + halfHeight);

				context.beginPath();
				if (point.type === 'high') {
					context.moveTo(x - halfWidth, y - halfHeight);
					context.lineTo(x + halfWidth, y - halfHeight);
					context.lineTo(x, y + halfHeight);
				} else {
					context.moveTo(x - halfWidth, y + halfHeight);
					context.lineTo(x + halfWidth, y + halfHeight);
					context.lineTo(x, y - halfHeight);
				}
				context.closePath();
				context.fill();
			}
		});
	}
}

class FractalTrianglePaneView implements IPrimitivePaneView {
	private readonly triangleRenderer = new FractalTriangleRenderer();

	renderer() {
		return this.triangleRenderer;
	}

	setPoints(points: readonly FractalTrianglePoint[]) {
		this.triangleRenderer.setPoints(points);
	}

	setOptions(options: FractalTriangleOptions) {
		this.triangleRenderer.setOptions(options);
	}
}

export class FractalTrianglePrimitive implements ISeriesPrimitive<Time> {
	private readonly paneView = new FractalTrianglePaneView();
	private readonly views: readonly IPrimitivePaneView[] = [this.paneView];
	private fractals: readonly Fractal[] = [];
	private options: FractalTriangleOptions;
	private parameters: SeriesAttachedParameter<Time, SeriesType> | null = null;

	constructor(options: Partial<FractalTriangleOptions> = {}) {
		this.options = { ...DEFAULT_OPTIONS, ...options };
		this.validateOptions(this.options);
		this.paneView.setOptions(this.options);
	}

	attached(parameters: SeriesAttachedParameter<Time, SeriesType>) {
		this.parameters = parameters;
		this.updateAllViews();
	}

	detached() {
		this.parameters = null;
		this.paneView.setPoints([]);
	}

	updateAllViews() {
		const parameters = this.parameters;
		if (!parameters) return;

		const timeScale = parameters.chart.timeScale();
		const points: FractalTrianglePoint[] = [];
		for (const fractal of this.fractals) {
			const x = timeScale.timeToCoordinate(toChartTimestamp(fractal.time));
			const y = parameters.series.priceToCoordinate(fractal.price);
			if (x === null || y === null) continue;
			points.push({ x, y, type: fractal.type });
		}

		this.paneView.setPoints(points);
	}

	paneViews(): readonly IPrimitivePaneView[] {
		return this.views;
	}

	setFractals(fractals: readonly Fractal[]) {
		this.fractals = fractals;
		this.updateAllViews();
		this.parameters?.requestUpdate();
	}

	setOptions(options: Partial<FractalTriangleOptions>) {
		const nextOptions = { ...this.options, ...options };
		this.validateOptions(nextOptions);
		if (nextOptions.color === this.options.color && nextOptions.size === this.options.size) return;
		this.options = nextOptions;
		this.paneView.setOptions(nextOptions);
		this.parameters?.requestUpdate();
	}

	private validateOptions(options: FractalTriangleOptions) {
		if (!Number.isFinite(options.size) || options.size <= 0) {
			throw new RangeError('Fractal triangle size must be a positive finite number.');
		}
	}
}
