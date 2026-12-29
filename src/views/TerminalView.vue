<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import AlertTriggeredModal from '../components/AlertTriggeredModal.vue';
import BottomFooter from '../components/BottomFooter.vue';
import ChartStage from '../components/ChartStage.vue';
import TopHeader, {
	type DataSourceType,
	type DrawingToolType,
} from '../components/TopHeader.vue';
import WatchlistPanel from '../components/WatchlistPanel.vue';
import {
	normalizeBingxPerpetualSymbol,
	toDisplaySymbol,
	WATCHLIST_SYMBOLS,
	type Timeframe,
} from '../config/watchlist';
import { fetchBingxKlines } from '../services/bingx/klines';
import {
	calculateAutoKeyLevels,
	createEmptyAutoMarkupState,
	loadAutoEnabled,
	loadAutoMarkupState,
	removeAutoMarkupState,
	saveAutoEnabled,
	saveAutoMarkupState,
	type AutoMarkupState,
} from '../services/autoKeyLevels';
import { startLiveKlineStream, type LiveKlineSubscription } from '../services/bingx/liveKline';
import {
	fetchBingxContracts,
	fetchBingxPrices,
	type MarketSymbolItem,
} from '../services/bingx/tickers';
import {
	loadTriggeredAlertEvents,
	loadAllAlerts,
	migrateAlertStorageSymbols,
	saveAlertsForSymbol,
	saveTriggeredAlertEvents,
} from '../services/storage/alertsStorage';
import {
	loadFractalsVisible,
	loadWatchlistSymbols,
	saveFractalsVisible,
	saveWatchlistSymbols,
} from '../services/storage/terminalStorage';
import { playAlertSound } from '../utils/alertSound';
import {
	clearDrawingsForSymbol,
	loadAllBuySellDrawings,
	loadDrawingsForSymbol,
	loadTrendDrawingsForSymbol,
	migrateDrawingStorageSymbols,
	saveDrawingsForSymbol,
	saveTrendDrawingsForSymbol,
} from '../services/storage/drawingsStorage';
import {
	deleteDrawingPreset,
	formatDefaultPresetName,
	loadDrawingPresets,
	saveDrawingPresets,
} from '../services/storage/presetsStorage';
import type { PriceAlert, TriggeredAlertEvent } from '../types/alerts';
import type { DrawingObject, DrawingPreset } from '../types/drawings';
import type { Candle } from '../types/market';
import { sendScreenshotToTelegram } from '../services/telegram/sendScreenshot';

migrateAlertStorageSymbols();
migrateDrawingStorageSymbols();
const initialWatchlistSymbols = loadWatchlistSymbols(WATCHLIST_SYMBOLS);
const symbols = ref<MarketSymbolItem[]>(
	initialWatchlistSymbols.map((sym) => ({
		symbol: sym,
		label: toDisplaySymbol(sym),
		price: null,
	}))
);

const activeSymbol = ref<string>(
	normalizeBingxPerpetualSymbol(WATCHLIST_SYMBOLS[0]) ?? 'BTC-USDT'
);
const autoError = ref<string | null>(null);

function loadGlobalAutoEnabled(): boolean {
	try {
		return loadAutoEnabled();
	} catch (error) {
		autoError.value =
			error instanceof Error ? error.message : 'Failed to load Auto setting.';
		return false;
	}
}

function handleBuySellSetupNavigation(symbol: string, timeframe: Timeframe) {
	activeSymbol.value = symbol;
	activeTimeframe.value = timeframe;
}

function handleDeleteBuySellSetup(setup: DrawingObject) {
	const targetSymbol = setup.symbol;
	const drawings =
		targetSymbol === activeSymbol.value
			? manualDrawings.value
			: loadDrawingsForSymbol(targetSymbol);
	const remaining = drawings.filter(
		(drawing) => drawing.id !== setup.id || drawing.kind !== 'buy_sell'
	);
	if (targetSymbol === activeSymbol.value) {
		manualDrawings.value = remaining;
	}
	const manualItems = remaining.filter(
		(drawing) => drawing.source !== 'auto' && drawing.kind !== 'trend'
	);
	saveDrawingsForSymbol(targetSymbol, manualItems);
	refreshBuySellSetups();
}

const autoEnabled = ref<boolean>(loadGlobalAutoEnabled());

function readAutoState(symbol: string): AutoMarkupState {
	try {
		autoError.value = null;
		const state = loadAutoMarkupState(symbol);
		return state.status === 'running'
			? {
					...state,
					status: autoEnabled.value ? 'idle' : 'paused',
					requestId: null,
				}
			: state;
	} catch (error) {
		autoError.value =
			error instanceof Error ? error.message : 'Failed to load automatic drawings.';
		return createEmptyAutoMarkupState(symbol);
	}
}

const autoState = ref<AutoMarkupState>(readAutoState(activeSymbol.value));
const activeTimeframe = ref<Timeframe>('4h');
const activeSource = ref<DataSourceType>('bingx');
const activeTool = ref<DrawingToolType>('none');
const magnetEnabled = ref<boolean>(true);
const fractalsVisible = ref<boolean>(loadFractalsVisible());

const presets = ref<DrawingPreset[]>(loadDrawingPresets());
const activePreset = ref<DrawingPreset | null>(null);

const manualDrawings = ref<DrawingObject[]>([]);
const buySellSetups = ref<DrawingObject[]>([]);
const triggeredBuySellIds = ref<string[]>([]);
const chartDrawings = computed(() => [
	...manualDrawings.value,
	...autoState.value.drawings,
]);
const alerts = ref<PriceAlert[]>([]);
const alertPlacing = ref<boolean>(false);
const triggeredAlerts = ref<TriggeredAlertEvent[]>([]);

const candles = ref<Candle[]>([]);
const latestCandle = ref<Candle | null>(null);
const loadingCandles = ref<boolean>(false);
const candleError = ref<string | null>(null);
const contractError = ref<string | null>(null);

const activeSymbolLabel = computed(() => toDisplaySymbol(activeSymbol.value));
const activeTickSize = computed(() =>
	symbols.value.find((item) => item.symbol === activeSymbol.value)?.tickSize ?? null
);
const activeAlertSymbols = computed(() => [
	...new Set(
		alerts.value
			.filter((alert) => alert.active)
			.map((alert) => normalizeBingxPerpetualSymbol(alert.symbol))
			.filter((symbol): symbol is string => symbol !== null)
	),
]);

const chartStageRef = ref<InstanceType<typeof ChartStage> | null>(null);
const capturingScreenshot = ref<boolean>(false);
const screenshotToast = ref<{ ok: boolean; text: string } | null>(null);
let toastTimerId: number | null = null;

let klinesRequestSeq = 0;
let activeAbortController: AbortController | null = null;
let autoRequestSeq = 0;
let autoAbortController: AbortController | null = null;
let liveSub: LiveKlineSubscription | null = null;
let pricesTimerId: number | null = null;
let alertPricesTimerId: number | null = null;
let alertPricePolling = false;
const previousAlertPrices = new Map<string, number>();
const previousBuySellPrices = new Map<string, number>();

function refreshBuySellSetups() {
	buySellSetups.value = loadAllBuySellDrawings();
	const setupIds = new Set(buySellSetups.value.map((setup) => setup.id));
	triggeredBuySellIds.value = triggeredBuySellIds.value.filter((id) =>
		setupIds.has(id)
	);
}

function handleToggleFractals() {
	fractalsVisible.value = !fractalsVisible.value;
	saveFractalsVisible(fractalsVisible.value);
}

function applySymbolPrice(symbol: string, price: number) {
	const normalized = normalizeBingxPerpetualSymbol(symbol);
	if (!normalized) return;
	const previousPrice =
		previousBuySellPrices.get(normalized) ??
		symbols.value.find((item) => item.symbol === normalized)?.price;
	if (
		previousPrice !== null &&
		previousPrice !== undefined &&
		Number.isFinite(previousPrice) &&
		Number.isFinite(price)
	) {
		const crossedSetupIds = buySellSetups.value
			.filter(
				(setup) =>
					setup.kind === 'buy_sell' &&
					setup.symbol === normalized &&
					(previousPrice - setup.start.price) * (price - setup.start.price) <= 0
			)
			.map((setup) => setup.id);
		triggeredBuySellIds.value = [
			...new Set([...triggeredBuySellIds.value, ...crossedSetupIds]),
		];
	}
	if (Number.isFinite(price)) previousBuySellPrices.set(normalized, price);
	symbols.value = symbols.value.map((item) =>
		item.symbol === normalized ? { ...item, price } : item
	);
}

function persistWatchlist(next: MarketSymbolItem[]) {
	symbols.value = next;
	saveWatchlistSymbols(next.map((item) => item.symbol));
}

function addWatchlistSymbol(symbol: string) {
	const normalized = normalizeBingxPerpetualSymbol(symbol);
	if (!normalized || symbols.value.some((item) => item.symbol === normalized)) return;
	persistWatchlist([
		...symbols.value,
		{ symbol: normalized, label: toDisplaySymbol(normalized), price: null },
	]);
}

function removeWatchlistSymbol(symbol: string) {
	const normalized = normalizeBingxPerpetualSymbol(symbol);
	if (!normalized || normalized === activeSymbol.value) return;
	persistWatchlist(symbols.value.filter((item) => item.symbol !== normalized));
}

function loadDrawings(symbol: string) {
	manualDrawings.value = [
		...loadDrawingsForSymbol(symbol).filter((item) => item.kind !== 'trend'),
		...loadTrendDrawingsForSymbol(symbol),
	];
	refreshBuySellSetups();
}

function handleDrawingsUpdate(nextItems: DrawingObject[]) {
	const symbolKey = activeSymbol.value;
	const manualItems = nextItems.filter(
		(item) => item.source !== 'auto' && item.kind !== 'trend'
	);
	const trendItems = nextItems.filter(
		(item) => item.source !== 'auto' && item.kind === 'trend'
	);
	manualDrawings.value = [...manualItems, ...trendItems];
	saveDrawingsForSymbol(symbolKey, manualItems);
	saveTrendDrawingsForSymbol(symbolKey, trendItems);
	refreshBuySellSetups();
}

function handleClearDrawings() {
	clearDrawingsForSymbol(activeSymbol.value);
	manualDrawings.value = [];
	refreshBuySellSetups();
	activeTool.value = 'none';
	activePreset.value = null;
	chartStageRef.value?.clearDrawingSelection();
}

function abortAutoCalculation() {
	autoRequestSeq += 1;
	autoAbortController?.abort();
	autoAbortController = null;
	if (autoState.value.status === 'running') {
		const settledState: AutoMarkupState = {
			...autoState.value,
			status: autoEnabled.value ? 'idle' : 'paused',
			requestId: autoRequestSeq,
		};
		autoState.value = settledState;
		try {
			saveAutoMarkupState(settledState);
		} catch (error) {
			handleAutoStorageError(error);
		}
	}
}

function handleAutoStorageError(error: unknown) {
	autoError.value =
		error instanceof Error ? error.message : 'Failed to save automatic drawings.';
}

function runAutoCalculation(force = false) {
	const symbol = activeSymbol.value;
	if ((!autoEnabled.value && !force) || autoState.value.symbol !== symbol) return;

	abortAutoCalculation();
	const requestId = ++autoRequestSeq;
	const controller = new AbortController();
	autoAbortController = controller;
	const runningState: AutoMarkupState = {
		...autoState.value,
		status: 'running',
		requestId,
	};
	autoState.value = runningState;
	try {
		saveAutoMarkupState(runningState);
	} catch (error) {
		controller.abort();
		autoAbortController = null;
		autoState.value = { ...runningState, status: 'error' };
		handleAutoStorageError(error);
		return;
	}

	void calculateAutoKeyLevels(runningState, controller.signal)
		.then((result) => {
			if (
				controller.signal.aborted ||
				requestId !== autoRequestSeq ||
				symbol !== activeSymbol.value
			) {
				return;
			}
			const nextState: AutoMarkupState = {
				...runningState,
				drawings: result.drawings,
				timeframes: result.timeframes,
				computedAt: result.computedAt,
				status: 'ready',
			};
			autoState.value = nextState;
			autoError.value = null;
			saveAutoMarkupState(nextState);
		})
		.catch((error: unknown) => {
			if (
				controller.signal.aborted ||
				requestId !== autoRequestSeq ||
				(error instanceof DOMException && error.name === 'AbortError')
			) {
				return;
			}
			const failedState: AutoMarkupState = { ...runningState, status: 'error' };
			autoState.value = failedState;
			try {
				saveAutoMarkupState(failedState);
			} catch (storageError) {
				handleAutoStorageError(storageError);
				return;
			}
			handleAutoStorageError(error);
		})
		.finally(() => {
			if (autoAbortController === controller) autoAbortController = null;
		});
}

function handleToggleAuto() {
	const enabled = !autoEnabled.value;
	abortAutoCalculation();
	try {
		saveAutoEnabled(enabled);
		autoEnabled.value = enabled;
		autoError.value = null;
	} catch (error) {
		handleAutoStorageError(error);
		return;
	}
	const nextState: AutoMarkupState = {
		...autoState.value,
		status: enabled ? 'idle' : 'paused',
		requestId: autoRequestSeq,
	};
	autoState.value = nextState;
	try {
		saveAutoMarkupState(nextState);
		autoError.value = null;
	} catch (error) {
		handleAutoStorageError(error);
		return;
	}
	if (enabled) runAutoCalculation();
}

function handleDeleteAutoDrawings() {
	abortAutoCalculation();
	try {
		removeAutoMarkupState(activeSymbol.value);
		const emptyState: AutoMarkupState = {
			...createEmptyAutoMarkupState(activeSymbol.value),
			status: autoEnabled.value ? 'idle' : 'paused',
			requestId: autoRequestSeq,
		};
		autoState.value = emptyState;
		saveAutoMarkupState(emptyState);
		autoError.value = null;
	} catch (error) {
		handleAutoStorageError(error);
	}
}

function syncAlerts(nextItems: PriceAlert[]) {
	const symbolsToPersist = new Set(
		[...alerts.value, ...nextItems]
			.map((item) => normalizeBingxPerpetualSymbol(item.symbol))
			.filter((symbol): symbol is string => symbol !== null)
	);
	alerts.value = nextItems;
	for (const symbol of symbolsToPersist) {
		saveAlertsForSymbol(
			symbol,
			nextItems.filter(
				(item) => normalizeBingxPerpetualSymbol(item.symbol) === symbol
			)
		);
	}
}

function syncTriggeredAlerts(nextEvents: TriggeredAlertEvent[]) {
	triggeredAlerts.value = nextEvents;
	saveTriggeredAlertEvents(nextEvents);
}

function handleToggleAlertPlacing() {
	activeTool.value = 'none';
	activePreset.value = null;
	alertPlacing.value = !alertPlacing.value;
}

function resolvePriceDecimals(refPrice: number | null | undefined): number {
	if (typeof refPrice !== 'number' || !Number.isFinite(refPrice) || refPrice <= 0) {
		return 4;
	}
	const str = String(refPrice);
	const dotIdx = str.indexOf('.');
	if (dotIdx === -1) return 2;
	return Math.min(6, Math.max(2, str.length - dotIdx - 1));
}

function normalizeAlertPrice(price: number, refPrice?: number | null): number {
	const decimals = resolvePriceDecimals(refPrice ?? latestCandle.value?.close);
	return Number(price.toFixed(decimals));
}

function handleCreateAlert(price: number) {
	if (!Number.isFinite(price) || price <= 0) return;
	const cleanPrice = normalizeAlertPrice(price);
	const created: PriceAlert = {
		id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
		symbol: activeSymbol.value,
		price: cleanPrice,
		active: true,
		createdAt: Date.now(),
	};
	syncAlerts([...alerts.value, created]);
}

function handleUpdateAlertPrice(payload: { id: string; price: number }) {
	if (!Number.isFinite(payload.price) || payload.price <= 0) return;
	const cleanPrice = normalizeAlertPrice(payload.price);
	const next = alerts.value.map((item) =>
		item.id === payload.id
			? { ...item, price: cleanPrice, active: true, triggeredAt: undefined }
			: item
	);
	syncAlerts(next);
	syncTriggeredAlerts(
		triggeredAlerts.value.filter((event) => event.alert.id !== payload.id)
	);
}

function deleteAlertById(id: string) {
	syncAlerts(alerts.value.filter((item) => item.id !== id));
	syncTriggeredAlerts(
		triggeredAlerts.value.filter((event) => event.alert.id !== id)
	);
}

async function pollActiveAlertPrices() {
	if (alertPricePolling) return;

	const activeBySymbol = new Map<string, PriceAlert[]>();
	for (const alert of alerts.value) {
		if (!alert.active) continue;
		const symbol = normalizeBingxPerpetualSymbol(alert.symbol);
		if (!symbol) continue;
		const grouped = activeBySymbol.get(symbol) ?? [];
		grouped.push(alert);
		activeBySymbol.set(symbol, grouped);
	}

	for (const symbol of previousAlertPrices.keys()) {
		if (!activeBySymbol.has(symbol)) previousAlertPrices.delete(symbol);
	}

	const targetSymbols = [...activeBySymbol.keys()];
	if (targetSymbols.length === 0) return;

	alertPricePolling = true;
	try {
		const pricesBySymbol = await Promise.all(
			targetSymbols.map((symbol) => fetchBingxPrices([symbol]))
		);
		const currentPrices = Object.assign({}, ...pricesBySymbol);
		let nextAlerts = alerts.value;
		const newEvents: TriggeredAlertEvent[] = [];

		for (const symbol of targetSymbols) {
			const currentPrice = currentPrices[symbol];
			if (currentPrice === undefined || !Number.isFinite(currentPrice)) continue;

			const previousPrice = previousAlertPrices.get(symbol);
			previousAlertPrices.set(symbol, currentPrice);
			if (previousPrice === undefined || previousPrice === currentPrice) continue;

			const now = Date.now();
			nextAlerts = nextAlerts.map((alert) => {
				if (
					!alert.active ||
					normalizeBingxPerpetualSymbol(alert.symbol) !== symbol
				) return alert;

				const crossedUp = previousPrice < alert.price && currentPrice >= alert.price;
				const crossedDown = previousPrice > alert.price && currentPrice <= alert.price;
				if (!crossedUp && !crossedDown) return alert;

				const triggeredAlert: PriceAlert = {
					...alert,
					active: false,
					triggeredAt: now,
				};
				newEvents.push({
					alert: triggeredAlert,
					prevPrice: previousPrice,
					currentPrice,
					direction: crossedUp ? 'up' : 'down',
					occurredAt: now,
				});
				return triggeredAlert;
			});
		}

		if (newEvents.length > 0) {
			syncAlerts(nextAlerts);
			const knownIds = new Set(triggeredAlerts.value.map((event) => event.alert.id));
			syncTriggeredAlerts([
				...triggeredAlerts.value,
				...newEvents.filter((event) => !knownIds.has(event.alert.id)),
			]);
			playAlertSound();
		}
	} catch (err) {
		console.error('Failed to poll prices for active alerts', err);
	} finally {
		alertPricePolling = false;
	}
}

function handleSavePreset(drawing: DrawingObject) {
	if (drawing.kind === 'buy_sell') return;
	const customText = drawing.style.label.trim();
	const resolvedName =
		customText.length > 0
			? customText
			: formatDefaultPresetName(
					drawing.kind,
					activeTimeframe.value,
					drawing.direction
				);

	const newPreset: DrawingPreset = {
		id: `preset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
		name: resolvedName,
		kind: drawing.kind,
		...(drawing.kind === 'fibo' ? { direction: drawing.direction } : {}),
		color: drawing.style.color,
		lineWidth: drawing.style.lineWidth,
		label: customText || resolvedName,
	};

	const next = [...presets.value, newPreset];
	presets.value = next;
	activePreset.value = newPreset;
	saveDrawingPresets(next);
}

function handleDeletePreset(presetId: string) {
	presets.value = deleteDrawingPreset(presets.value, presetId);
	if (activePreset.value?.id === presetId) {
		activePreset.value = null;
	}
}

async function refreshWatchlistPrices() {
	try {
		const inactiveSymbols = symbols.value
			.map((item) => item.symbol)
			.filter((sym) => sym !== activeSymbol.value);

		const watchlistTargets =
			inactiveSymbols.length > 0 ? inactiveSymbols : symbols.value.map((s) => s.symbol);
		const targets = [
			...new Set([
				...watchlistTargets,
				...buySellSetups.value
					.map((setup) => setup.symbol)
					.filter((symbol) => symbol !== activeSymbol.value),
			]),
		];
		const pricesMap = await fetchBingxPrices(targets);

		if (Object.keys(pricesMap).length === 0) return;

		for (const [symbol, price] of Object.entries(pricesMap)) {
			if (symbol !== activeSymbol.value) applySymbolPrice(symbol, price);
		}
	} catch {
		// Фоновое обновление цен не блокирует основной интерфейс
	}
}

function restartLiveStream(symbol: string, timeframe: Timeframe) {
	liveSub?.stop();
	liveSub = null;

	liveSub = startLiveKlineStream({
		symbol,
		timeframe,
		pollIntervalMs: 2500,
		onCandle: (candle) => {
			if (symbol !== activeSymbol.value || timeframe !== activeTimeframe.value) return;
			latestCandle.value = candle;
			applySymbolPrice(symbol, candle.close);

			const current = candles.value;
			if (current.length === 0) {
				candles.value = [candle];
				return;
			}

			const last = current[current.length - 1];
			if (last && last.time === candle.time) {
				candles.value = [...current.slice(0, -1), candle];
			} else if (last && Number(candle.time) > Number(last.time)) {
				candles.value = [...current.slice(-499), candle];
			}
		},
	});
}

async function loadContracts() {
	contractError.value = null;

	try {
		const items = await fetchBingxContracts(symbols.value.map((s) => s.symbol));
		if (items.length > 0) {
			const contractBySymbol = new Map(items.map((item) => [item.symbol, item]));
			symbols.value = symbols.value.map((item) =>
				contractBySymbol.get(item.symbol) ?? item
			);
		}
	} catch (err) {
		contractError.value =
			err instanceof Error ? err.message : 'Failed to load symbol list';
	}
}

async function loadCandles(symbol: string, interval: Timeframe) {
	activeAbortController?.abort();
	const controller = new AbortController();
	activeAbortController = controller;

	const seq = ++klinesRequestSeq;
	loadingCandles.value = true;
	candleError.value = null;
	latestCandle.value = null;

	try {
		const list = await fetchBingxKlines({
			symbol,
			interval,
			limit: 500,
			signal: controller.signal,
		});

		if (seq !== klinesRequestSeq) return;
		candles.value = list;

		const last = list[list.length - 1];
		if (last) {
			latestCandle.value = last;
			applySymbolPrice(symbol, last.close);
		}

		restartLiveStream(symbol, interval);
	} catch (err) {
		if (controller.signal.aborted || seq !== klinesRequestSeq) return;
		candles.value = [];
		candleError.value =
			err instanceof Error ? err.message : 'Network error while loading candles';
	} finally {
		if (seq === klinesRequestSeq) {
			loadingCandles.value = false;
		}
	}
}

function showScreenshotToast(ok: boolean, text: string) {
	screenshotToast.value = { ok, text };
	if (toastTimerId !== null) {
		window.clearTimeout(toastTimerId);
	}
	toastTimerId = window.setTimeout(() => {
		screenshotToast.value = null;
		toastTimerId = null;
	}, 3500);
}

async function handleCaptureScreenshot() {
	if (capturingScreenshot.value || !chartStageRef.value) return;
	capturingScreenshot.value = true;
	try {
		const blob = await chartStageRef.value.captureScreenshot();
		const res = await sendScreenshotToTelegram({
			blob,
			symbol: activeSymbol.value,
			timeframe: activeTimeframe.value,
			source: activeSource.value,
			lastPrice: latestCandle.value?.close ?? null,
		});

		if (res.ok) {
			showScreenshotToast(true, 'Sent to Telegram');
		} else {
			showScreenshotToast(false, res.error ?? 'Failed to send screenshot');
		}
	} catch (err) {
		showScreenshotToast(
			false,
			err instanceof Error ? err.message : 'Screenshot error'
		);
	} finally {
		capturingScreenshot.value = false;
	}
}

onMounted(() => {
	void loadContracts();
	loadDrawings(activeSymbol.value);
	alerts.value = loadAllAlerts();
	const completedAlertIds = new Set(
		alerts.value
			.filter((alert) => !alert.active && alert.triggeredAt !== undefined)
			.map((alert) => alert.id)
	);
	syncTriggeredAlerts(
		loadTriggeredAlertEvents().filter((event) =>
			completedAlertIds.has(event.alert.id)
		)
	);
	void loadCandles(activeSymbol.value, activeTimeframe.value);
	void refreshWatchlistPrices();
	void pollActiveAlertPrices();
	if (autoEnabled.value) runAutoCalculation();

	pricesTimerId = window.setInterval(() => {
		void refreshWatchlistPrices();
	}, 5000);
	alertPricesTimerId = window.setInterval(() => {
		void pollActiveAlertPrices();
	}, 5000);
});

watch(activeSymbol, (nextSymbol) => {
	activeTool.value = 'none';
	activePreset.value = null;
	alertPlacing.value = false;
	abortAutoCalculation();
	manualDrawings.value = [];
	loadDrawings(nextSymbol);
	autoState.value = readAutoState(nextSymbol);
	if (autoEnabled.value) runAutoCalculation();
}, { flush: 'sync' });

watch([activeSymbol, activeTimeframe], ([nextSymbol, nextTf]) => {
	void loadCandles(nextSymbol, nextTf);
});
watch(activeTimeframe, () => {
	if (autoEnabled.value) runAutoCalculation();
});

onBeforeUnmount(() => {
	activeAbortController?.abort();
	abortAutoCalculation();
	liveSub?.stop();
	if (pricesTimerId !== null) {
		window.clearInterval(pricesTimerId);
		pricesTimerId = null;
	}
	if (alertPricesTimerId !== null) {
		window.clearInterval(alertPricesTimerId);
		alertPricesTimerId = null;
	}
});
</script>

<template>
	<div class="flex h-screen flex-col gap-2 overflow-hidden bg-[#161616] p-2.5 text-slate-100">
		<TopHeader :active-symbol-label="activeSymbolLabel" :active-timeframe="activeTimeframe"
			:active-source="activeSource" :active-tool="activeTool" :magnet-enabled="magnetEnabled"
			:fractals-visible="fractalsVisible"
			:auto-enabled="autoEnabled" :auto-busy="autoState.status === 'running'"
			:auto-error="autoError" @toggle-auto="handleToggleAuto"
			@update-auto="runAutoCalculation(true)" @delete-auto="handleDeleteAutoDrawings"
			:alert-placing="alertPlacing" :contract-error="contractError" :presets="presets"
			:active-preset-id="activePreset?.id ?? null" @select-timeframe="activeTimeframe = $event"
			@select-source="activeSource = $event" @select-tool="alertPlacing = false; activeTool = $event"
			@select-preset="activePreset = $event" @delete-preset="handleDeletePreset"
			@toggle-magnet="magnetEnabled = !magnetEnabled" @toggle-alert-placing="handleToggleAlertPlacing"
			@toggle-fractals="handleToggleFractals"
			@clear-drawings="handleClearDrawings"
			:capturing-screenshot="capturingScreenshot" @capture-screenshot="handleCaptureScreenshot" />

		<div v-if="screenshotToast"
			class="fixed bottom-4 right-4 z-50 rounded border px-3 py-1.5 font-mono text-xs shadow-lg" :class="screenshotToast.ok
					? 'border-emerald-500/50 bg-[#161616]/95 text-emerald-300'
					: 'border-rose-500/50 bg-[#161616]/95 text-rose-300'
				">
			{{ screenshotToast.text }}
		</div>

		<main class="grid min-h-0 flex-1 grid-cols-1 gap-2.5 md:grid-cols-[1fr_180px]">
			<section class="flex h-full min-h-0 flex-col">
				<ChartStage ref="chartStageRef" :candles="candles" :latest-candle="latestCandle" :loading="loadingCandles" :error="candleError"
					:symbol="activeSymbol" :timeframe="activeTimeframe" :active-tool="activeTool" :magnet-enabled="magnetEnabled" :tick-size="activeTickSize" :fractals-visible="fractalsVisible" :drawings="chartDrawings"
					:active-preset="activePreset" :alerts="alerts" :alert-placing="alertPlacing" @save-preset="handleSavePreset"
					@update:drawings="handleDrawingsUpdate" @clear-tool="activeTool = 'none'" @create-alert="handleCreateAlert"
					@update-alert-price="handleUpdateAlertPrice" @delete-alert="deleteAlertById"
					@clear-alert-placing="alertPlacing = false" />
			</section>

			<WatchlistPanel class="h-full min-h-0" :items="symbols" :active-symbol="activeSymbol"
					:active-alert-symbols="activeAlertSymbols"
					@select-symbol="activeSymbol = $event"
					@add-symbol="addWatchlistSymbol"
					@remove-symbol="removeWatchlistSymbol" />
		</main>

		<BottomFooter :setups="buySellSetups" :triggered-setup-ids="triggeredBuySellIds"
			@navigate="handleBuySellSetupNavigation" @delete="handleDeleteBuySellSetup" />

		<AlertTriggeredModal :events="triggeredAlerts" @dismiss="deleteAlertById" />
	</div>
</template>