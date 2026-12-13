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
	normalizeWatchlistSymbol,
	toDisplaySymbol,
	WATCHLIST_SYMBOLS,
	type Timeframe,
} from '../config/watchlist';
import { fetchBingxKlines } from '../services/bingx/klines';
import { startLiveKlineStream, type LiveKlineSubscription } from '../services/bingx/liveKline';
import {
	fetchBingxContracts,
	fetchBingxPrices,
	type MarketSymbolItem,
} from '../services/bingx/tickers';
import {
	loadTriggeredAlertEvents,
	loadAllAlerts,
	saveAlertsForSymbol,
	saveTriggeredAlertEvents,
} from '../services/storage/alertsStorage';
import {
	loadFractalsVisible,
	saveFractalsVisible,
} from '../services/storage/terminalStorage';
import { loadWatchlistPrices, saveWatchlistPrices } from '../services/storage/watchlistStorage';
import { playAlertSound } from '../utils/alertSound';
import {
	clearDrawingsForSymbol,
	loadDrawingsForSymbol,
	saveDrawingsForSymbol,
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
import type { SnrSnapshot } from '../types/snrSnapshot';
import { fetchSnrSnapshot } from '../services/snr/snapshot';
import { sendScreenshotToTelegram } from '../services/telegram/sendScreenshot';

const WATCHLIST_STORAGE_KEY = 'rm_chart:watchlist:v1';

const symbols = ref<MarketSymbolItem[]>(
	WATCHLIST_SYMBOLS.map((sym) => ({
		symbol: sym,
		label: toDisplaySymbol(sym),
		price: null,
	}))
);

const activeSymbol = ref<string>(WATCHLIST_SYMBOLS[0] ?? 'BTC-USDT');
const activeTimeframe = ref<Timeframe>('15m');
const activeSource = ref<DataSourceType>('bingx');
const activeTool = ref<DrawingToolType>('none');
const magnetEnabled = ref<boolean>(true);
const fractalsVisible = ref<boolean>(loadFractalsVisible());

const presets = ref<DrawingPreset[]>(loadDrawingPresets());
const activePreset = ref<DrawingPreset | null>(null);

const drawings = ref<DrawingObject[]>([]);
const alerts = ref<PriceAlert[]>([]);
const alertPlacing = ref<boolean>(false);
const triggeredAlerts = ref<TriggeredAlertEvent[]>([]);

const candles = ref<Candle[]>([]);
const latestCandle = ref<Candle | null>(null);
const snrSnapshot = ref<SnrSnapshot | null>(null);
const snrSnapshotError = ref<boolean>(false);
const loadingCandles = ref<boolean>(false);
const candleError = ref<string | null>(null);
const contractError = ref<string | null>(null);

const activeSymbolLabel = computed(() => toDisplaySymbol(activeSymbol.value));
const activeAlertSymbols = computed(() => [
	...new Set(
		alerts.value
			.filter((alert) => alert.active)
			.map((alert) => alert.symbol.trim().toUpperCase())
	),
]);

const chartStageRef = ref<InstanceType<typeof ChartStage> | null>(null);
const capturingScreenshot = ref<boolean>(false);
const screenshotToast = ref<{ ok: boolean; text: string } | null>(null);
let toastTimerId: number | null = null;

let klinesRequestSeq = 0;
let activeAbortController: AbortController | null = null;
let liveSub: LiveKlineSubscription | null = null;
let pricesTimerId: number | null = null;
let alertPricesTimerId: number | null = null;
let snrSnapshotTimerId: number | null = null;
let alertPricePolling = false;
let snrSnapshotPolling = false;
let watchlistPricePolling = false;
let watchlistPriceRefreshPending = false;
let isDisposed = false;
let watchlistWriteQueue: Promise<void> = Promise.resolve();
const previousAlertPrices = new Map<string, number>();

function parseWatchlist(payload: unknown): string[] | null {
	if (!Array.isArray(payload)) return null;
	const normalized: string[] = [];
	for (const symbol of payload) {
		if (typeof symbol !== 'string') return null;
		const cleanSymbol = normalizeWatchlistSymbol(symbol);
		if (!cleanSymbol) return null;
		if (!normalized.includes(cleanSymbol)) normalized.push(cleanSymbol);
	}
	return normalized;
}

function updateWatchlist(nextSymbols: string[], persistToDisk: boolean) {
	const previousItems = new Map(symbols.value.map((item) => [item.symbol, item]));
	const cachedPrices = loadWatchlistPrices();
	symbols.value = nextSymbols.map((symbol) => ({
		symbol,
		label: toDisplaySymbol(symbol),
		price: previousItems.get(symbol)?.price ?? cachedPrices[symbol] ?? null,
	}));
	persistWatchlistPrices();
	try {
		window.localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(nextSymbols));
	} catch (error) {
		console.error('Failed to save watchlist to localStorage', error);
	}
	if (persistToDisk) {
		watchlistWriteQueue = watchlistWriteQueue
			.then(async () => {
				const response = await fetch('/api/watchlist', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(nextSymbols),
				});
				if (!response.ok) throw new Error(`Watchlist write failed (${response.status})`);
			})
			.catch((error: unknown) => {
				console.error('Failed to persist watchlist.json', error);
			});
	}
}

async function initializeWatchlist() {
	let savedValue: string | null = null;
	try {
		savedValue = window.localStorage.getItem(WATCHLIST_STORAGE_KEY);
	} catch (error) {
		console.error('Failed to read watchlist from localStorage', error);
	}

	if (savedValue !== null) {
		try {
			const savedSymbols = parseWatchlist(JSON.parse(savedValue) as unknown);
			if (savedSymbols) {
				updateWatchlist(savedSymbols, false);
				if (savedSymbols.length > 0 && !savedSymbols.includes(activeSymbol.value)) {
					activeSymbol.value = savedSymbols[0]!;
				}
				return;
			}
		} catch (error) {
			console.error('Failed to parse saved watchlist', error);
		}
	}

	let initialSymbols: string[] = [...WATCHLIST_SYMBOLS];
	try {
		const response = await fetch('/api/watchlist', { cache: 'no-store' });
		if (!response.ok) throw new Error(`Watchlist read failed (${response.status})`);
		const diskSymbols = parseWatchlist((await response.json()) as unknown);
		if (!diskSymbols) throw new Error('Invalid watchlist.json payload');
		initialSymbols = diskSymbols;
	} catch (error) {
		console.error('Failed to load watchlist.json; using default symbols', error);
	}

	updateWatchlist(initialSymbols, false);
	if (initialSymbols.length > 0 && !initialSymbols.includes(activeSymbol.value)) {
		activeSymbol.value = initialSymbols[0]!;
	}
}

function addWatchlistSymbol(rawSymbol: string) {
	const symbol = normalizeWatchlistSymbol(rawSymbol);
	if (!symbol || symbols.value.some((item) => item.symbol === symbol)) return;
	updateWatchlist([...symbols.value.map((item) => item.symbol), symbol], true);
	void refreshWatchlistPrices([symbol]);
}

function removeWatchlistSymbol(symbol: string) {
	const nextSymbols = symbols.value
		.map((item) => item.symbol)
		.filter((itemSymbol) => itemSymbol !== symbol);
	if (nextSymbols.length === symbols.value.length) return;
	updateWatchlist(nextSymbols, true);
	if (activeSymbol.value === symbol && nextSymbols.length > 0) {
		activeSymbol.value = nextSymbols[0]!;
	}
}

function persistWatchlistPrices() {
	const prices: Record<string, number> = {};
	for (const item of symbols.value) {
		if (item.price !== null && Number.isFinite(item.price) && item.price > 0) {
			prices[item.symbol] = item.price;
		}
	}
	saveWatchlistPrices(prices, symbols.value.map((item) => item.symbol));
}

function handleToggleFractals() {
	fractalsVisible.value = !fractalsVisible.value;
	saveFractalsVisible(fractalsVisible.value);
}

function applySymbolPrice(symbol: string, price: number) {
	const upper = symbol.toUpperCase();
	if (!Number.isFinite(price) || price <= 0) return;
	let changed = false;
	symbols.value = symbols.value.map((item) => {
		if (item.symbol !== upper) return item;
		changed = true;
		return { ...item, price };
	});
	if (changed) persistWatchlistPrices();
}

function loadDrawings(symbol: string) {
	drawings.value = loadDrawingsForSymbol(symbol);
}

function handleDrawingsUpdate(nextItems: DrawingObject[]) {
	const symbolKey = activeSymbol.value;
	drawings.value = nextItems;
	saveDrawingsForSymbol(symbolKey, nextItems);
}

function handleClearDrawings() {
	clearDrawingsForSymbol(activeSymbol.value);
	drawings.value = [];
	activeTool.value = 'none';
	activePreset.value = null;
	chartStageRef.value?.clearDrawingSelection();
}

function syncAlerts(nextItems: PriceAlert[]) {
	const symbolsToPersist = new Set([
		...alerts.value.map((item) => item.symbol.trim().toUpperCase()),
		...nextItems.map((item) => item.symbol.trim().toUpperCase()),
	]);
	alerts.value = nextItems;
	for (const symbol of symbolsToPersist) {
		saveAlertsForSymbol(
			symbol,
			nextItems.filter((item) => item.symbol.trim().toUpperCase() === symbol)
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
		const symbol = alert.symbol.trim().toUpperCase();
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
		if (isDisposed) return;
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
				if (!alert.active || alert.symbol.trim().toUpperCase() !== symbol) return alert;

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

async function refreshSnrSnapshot() {
	if (snrSnapshotPolling) return;
	snrSnapshotPolling = true;
	try {
		const snapshot = await fetchSnrSnapshot();
		if (isDisposed) return;
		snrSnapshot.value = snapshot;
		snrSnapshotError.value = false;
	} catch (error) {
		if (isDisposed) return;
		snrSnapshotError.value = true;
		console.error('Failed to load snr_snapshot.json', error);
	} finally {
		snrSnapshotPolling = false;
	}
}

function handleSavePreset(drawing: DrawingObject) {
	if (drawing.kind === 'buy_sell' || drawing.kind === 'trend') return;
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

async function refreshWatchlistPrices(
	targetSymbols: string[] = symbols.value.map((item) => item.symbol)
) {
	if (targetSymbols.length === 0) {
		persistWatchlistPrices();
		return;
	}
	if (isDisposed) return;
	if (watchlistPricePolling) {
		watchlistPriceRefreshPending = true;
		return;
	}

	watchlistPricePolling = true;
	try {
		const pricesMap = await fetchBingxPrices(targetSymbols);
		if (isDisposed) return;
		symbols.value = symbols.value.map((item) => {
			const nextPrice = pricesMap[item.symbol];
			return nextPrice !== undefined ? { ...item, price: nextPrice } : item;
		});
		persistWatchlistPrices();
	} catch (error) {
		if (!isDisposed) console.error('Failed to refresh watchlist prices', error);
	} finally {
		watchlistPricePolling = false;
		if (watchlistPriceRefreshPending && !isDisposed) {
			watchlistPriceRefreshPending = false;
			void refreshWatchlistPrices();
		}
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
	if (symbols.value.length === 0) return;

	try {
		const items = await fetchBingxContracts(symbols.value.map((s) => s.symbol));
		if (items.length > 0) {
			const contractsBySymbol = new Map(items.map((item) => [item.symbol, item]));
			symbols.value = symbols.value.map(
				(item) => contractsBySymbol.get(item.symbol) ?? item
			);
		}
	} catch (err) {
		contractError.value =
			err instanceof Error ? err.message : 'Не удалось загрузить список символов';
	}
}

async function loadCandles(symbol: string, interval: Timeframe) {
	activeAbortController?.abort();
	liveSub?.stop();
	liveSub = null;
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
			err instanceof Error ? err.message : 'Ошибка сети при загрузке свечей';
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

onMounted(async () => {
	isDisposed = false;
	await initializeWatchlist();
	if (isDisposed) return;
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
	void refreshSnrSnapshot();

	pricesTimerId = window.setInterval(() => {
		void refreshWatchlistPrices();
	}, 5000);
	snrSnapshotTimerId = window.setInterval(() => {
		void refreshSnrSnapshot();
	}, 5000);
	alertPricesTimerId = window.setInterval(() => {
		void pollActiveAlertPrices();
	}, 5000);
});

watch(activeSymbol, (nextSymbol) => {
	activeTool.value = 'none';
	alertPlacing.value = false;
	drawings.value = [];
	loadDrawings(nextSymbol);
});

watch([activeSymbol, activeTimeframe], ([nextSymbol, nextTf]) => {
	void loadCandles(nextSymbol, nextTf);
});

onBeforeUnmount(() => {
	isDisposed = true;
	activeAbortController?.abort();
	liveSub?.stop();
	if (pricesTimerId !== null) {
		window.clearInterval(pricesTimerId);
		pricesTimerId = null;
	}
	if (alertPricesTimerId !== null) {
		window.clearInterval(alertPricesTimerId);
		alertPricesTimerId = null;
	}
	if (snrSnapshotTimerId !== null) {
		window.clearInterval(snrSnapshotTimerId);
		snrSnapshotTimerId = null;
	}
});
</script>

<template>
	<div class="flex h-screen flex-col gap-2 overflow-hidden bg-[#161616] p-2.5 text-slate-100">
		<TopHeader :active-symbol-label="activeSymbolLabel" :active-timeframe="activeTimeframe"
			:active-source="activeSource" :active-tool="activeTool" :magnet-enabled="magnetEnabled"
			:fractals-visible="fractalsVisible"
			:alert-placing="alertPlacing" :contract-error="contractError" :presets="presets"
			:active-preset-id="activePreset?.id ?? null"
			:bot-generated-at="snrSnapshot?.generated_at ?? null"
			:bot-snapshot-error="snrSnapshotError"
			@select-timeframe="activeTimeframe = $event"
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
				<ChartStage ref="chartStageRef" :candles="candles" :latest-candle="latestCandle" :snr-snapshot="snrSnapshot" :loading="loadingCandles" :error="candleError"
					:symbol="activeSymbol" :timeframe="activeTimeframe" :active-tool="activeTool" :magnet-enabled="magnetEnabled" :fractals-visible="fractalsVisible" :drawings="drawings"
					:active-preset="activePreset" :alerts="alerts" :alert-placing="alertPlacing" @save-preset="handleSavePreset"
					@update:drawings="handleDrawingsUpdate" @clear-tool="activeTool = 'none'" @create-alert="handleCreateAlert"
					@update-alert-price="handleUpdateAlertPrice" @delete-alert="deleteAlertById"
					@clear-alert-placing="alertPlacing = false" />
			</section>

			<WatchlistPanel class="h-full min-h-0" :items="symbols" :active-symbol="activeSymbol"
				:active-alert-symbols="activeAlertSymbols"
				@select-symbol="activeSymbol = $event" @add-symbol="addWatchlistSymbol"
				@delete-symbol="removeWatchlistSymbol" />
		</main>

		<BottomFooter />

		<AlertTriggeredModal :events="triggeredAlerts" @dismiss="deleteAlertById" />
	</div>
</template>