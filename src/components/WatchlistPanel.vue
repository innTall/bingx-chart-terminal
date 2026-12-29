<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { MarketSymbolItem } from '../services/bingx/tickers';
import {
	loadWatchlistMarkers,
	saveWatchlistMarkers,
	type WatchlistMarkerColor,
} from '../services/storage/terminalStorage';
import { normalizeBingxPerpetualSymbol } from '../config/watchlist';
import { formatInstrumentPrice } from '../utils/priceFormatting';

export type MarkerColor = 'none' | 'green' | 'yellow' | 'red' | 'white';
export type SymbolSortMode = 'default' | 'symbol-asc' | 'symbol-desc';

const PINNED_ORDER = ['BTC', 'ETH', 'SOL'] as const;

const MARKER_CYCLE: readonly MarkerColor[] = [
	'none',
	'green',
	'yellow',
	'red',
	'white',
];

const MARKER_DOT_CLASS: Record<MarkerColor, string> = {
	none: 'border-slate-700 bg-transparent opacity-0 group-hover/row:opacity-60',
	green: 'border-green-400 bg-green-400',
	yellow: 'border-yellow-400 bg-yellow-400',
	red: 'border-red-400 bg-red-400',
	white: 'border-white bg-white',
};

const props = defineProps<{
	items: MarketSymbolItem[];
	activeSymbol: string;
	activeAlertSymbols: readonly string[];
}>();

const emit = defineEmits<{
	(e: 'select-symbol', symbol: string): void;
	(e: 'add-symbol', symbol: string): void;
	(e: 'remove-symbol', symbol: string): void;
}>();

const symbolInput = ref('');
const sortMode = ref<SymbolSortMode>('default');
const pendingRemovalSymbol = ref<string | null>(null);
const markers = ref<Record<string, WatchlistMarkerColor>>(loadWatchlistMarkers());
const buttonRefs = ref<Record<string, HTMLButtonElement | null>>({});
const activeAlertSymbolSet = computed(
	() => new Set(props.activeAlertSymbols.map((symbol) => symbol.trim().toUpperCase()))
);

function getPinRank(label: string): number {
	const idx = PINNED_ORDER.indexOf(label.toUpperCase() as (typeof PINNED_ORDER)[number]);
	return idx === -1 ? PINNED_ORDER.length : idx;
}

const orderedItems = computed(() => {
	const list = [...props.items];

	if (sortMode.value === 'symbol-desc') {
		return list.sort((a, b) => b.label.localeCompare(a.label));
	}

	// По умолчанию (и при 'symbol-asc'): BTC, ETH, SOL закреплены сверху, остальные по алфавиту
	return list.sort((a, b) => {
		const pinA = getPinRank(a.label);
		const pinB = getPinRank(b.label);
		if (pinA !== pinB) {
			return pinA - pinB;
		}
		return a.label.localeCompare(b.label);
	});
});

function getMarker(symbol: string): MarkerColor {
	return markers.value[symbol] ?? 'none';
}

function cycleMarker(event: MouseEvent, symbol: string) {
	event.stopPropagation();
	const upper = symbol.toUpperCase();
	const current = markers.value[upper] ?? 'none';
	const nextIndex = (MARKER_CYCLE.indexOf(current) + 1) % MARKER_CYCLE.length;
	const nextMarkers: Record<string, WatchlistMarkerColor> = {
		...markers.value,
		[upper]: MARKER_CYCLE[nextIndex] ?? 'none',
	};
	markers.value = nextMarkers;
	saveWatchlistMarkers(nextMarkers);
}

const autocompleteHint = computed(() => {
	const prefix = symbolInput.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
	if (prefix.length < 1 || prefix.length > 2) return '';
	const match = props.items.find((item) =>
		item.label.toUpperCase().startsWith(prefix)
	);
	return match?.label ?? '';
});

function addSymbol() {
	const normalized = normalizeBingxPerpetualSymbol(symbolInput.value);
	if (!normalized) return;
	if (props.items.some((item) => item.symbol === normalized)) {
		symbolInput.value = '';
		return;
	}
	emit('add-symbol', normalized);
	symbolInput.value = '';
}

function removeSymbol(symbol: string) {
	if (symbol.toUpperCase() === props.activeSymbol.toUpperCase()) return;
	pendingRemovalSymbol.value = symbol;
}

function cancelRemoval() {
	pendingRemovalSymbol.value = null;
}

function confirmRemoval() {
	const symbol = pendingRemovalSymbol.value;
	if (!symbol) return;
	if (symbol.toUpperCase() === props.activeSymbol.toUpperCase()) {
		cancelRemoval();
		return;
	}
	emit('remove-symbol', symbol);
	cancelRemoval();
}

function selectSymbol(symbol: string) {
	cancelRemoval();
	emit('select-symbol', symbol);
}

function handleDocumentKeydown(event: KeyboardEvent) {
	if (event.key === 'Escape') {
		cancelRemoval();
	} else if (event.key === 'Enter') {
		if (pendingRemovalSymbol.value) {
			event.preventDefault();
			confirmRemoval();
		}
	}
}

function setButtonRef(symbol: string, el: unknown) {
	buttonRefs.value[symbol] = el instanceof HTMLButtonElement ? el : null;
}

function handleKeydown(event: KeyboardEvent) {
	if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
	if (orderedItems.value.length === 0) return;

	event.preventDefault();
	const currentIndex = orderedItems.value.findIndex((item) => item.symbol === props.activeSymbol);
	const delta = event.key === 'ArrowDown' ? 1 : -1;

	const nextIndex =
		currentIndex === -1
			? 0
			: (currentIndex + delta + orderedItems.value.length) % orderedItems.value.length;

	const nextItem = orderedItems.value[nextIndex];
	if (nextItem) {
		selectSymbol(nextItem.symbol);
	}
}

function cycleSymbolSort() {
	if (sortMode.value === 'default') {
		sortMode.value = 'symbol-asc';
	} else if (sortMode.value === 'symbol-asc') {
		sortMode.value = 'symbol-desc';
	} else {
		sortMode.value = 'default';
	}
}

watch(
	() => props.activeSymbol,
	async (nextSymbol) => {
		cancelRemoval();
		await nextTick();
		buttonRefs.value[nextSymbol]?.scrollIntoView({ block: 'nearest' });
	}
);

onMounted(() => {
	document.addEventListener('keydown', handleDocumentKeydown);
});

onBeforeUnmount(() => {
	document.removeEventListener('keydown', handleDocumentKeydown);
	cancelRemoval();
});
</script>

<template>
	<aside tabindex="0" aria-label="Watchlist"
		class="flex min-h-0 flex-col rounded border border-slate-800 bg-[#161616] p-2 outline-none focus:ring-1 focus:ring-sky-500/50"
		@keydown="handleKeydown">
		
		<div class="mb-1.5 border-b border-slate-800 pb-1.5 text-[11px]">
			<div class="mb-1 flex items-center gap-1">
				<button type="button" class="rounded px-2 py-0.5 font-medium transition" :class="sortMode === 'symbol-desc'
						? 'bg-sky-600/25 text-sky-300'
						: 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
					" @click="cycleSymbolSort">
					A-Z
					<span v-if="sortMode === 'symbol-desc'">↓</span>
					<span v-else>↑</span>
				</button>

				<span title="Symbols"
					class="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full border border-slate-700 bg-slate-800/90 px-1.5 font-mono text-[10px] font-semibold text-slate-200">
					{{ items.length }}
				</span>
			</div>
			<form class="flex items-center gap-1" @submit.prevent="addSymbol">
				<input v-model="symbolInput" type="text" maxlength="20" aria-label="Add symbol"
					placeholder="Symbol"
					class="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none" />
				<button type="submit" title="Add symbol"
					class="rounded border border-slate-700 bg-slate-800 px-1.5 py-1 text-slate-300 hover:bg-slate-700 hover:text-white">+</button>
			</form>
			<div v-if="autocompleteHint" class="mt-1 truncate px-1 text-slate-500">
				Suggestion: {{ autocompleteHint }}
			</div>
		</div>

		<div class="watchlist-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
			<template v-for="item in orderedItems" :key="item.symbol">
				<form v-if="pendingRemovalSymbol === item.symbol"
					class="mb-0.5 flex items-center gap-2 whitespace-nowrap rounded border border-slate-700 bg-[#161616] px-2 py-1.5 text-xs shadow-lg"
					@submit.prevent="confirmRemoval">
					<span class="min-w-0 flex-1 truncate font-medium text-slate-200">
						Remove {{ item.label }}?
					</span>
					<button type="button"
						class="rounded px-2 py-0.5 font-medium text-slate-300 transition hover:bg-slate-700 hover:text-white"
						@click="cancelRemoval">
						Cancel
					</button>
					<button type="submit"
						class="rounded bg-rose-600/80 px-2 py-0.5 font-medium text-white transition hover:bg-rose-500">
						Delete
					</button>
				</form>
				<div v-else :ref="(el) => setButtonRef(item.symbol, el)"
					class="group/row mb-0.5 flex h-6 w-full items-center rounded px-1 text-left text-xs transition"
					:class="activeSymbol === item.symbol
							? 'bg-sky-600/25 font-semibold text-sky-300 ring-1 ring-sky-500/60'
							: 'text-slate-300 hover:bg-slate-800/70'">
					<button type="button" class="flex min-w-0 flex-1 items-center justify-between gap-1 text-left"
						@click="selectSymbol(item.symbol)">
						<span class="flex min-w-0 items-center gap-1.5">
							<span role="button" tabindex="-1" title="Colored marker"
								class="inline-block h-2 w-2 shrink-0 rounded-full border transition"
								:class="MARKER_DOT_CLASS[getMarker(item.symbol)]" @click="cycleMarker($event, item.symbol)" />
							<span class="truncate"
								:class="activeAlertSymbolSet.has(item.symbol.trim().toUpperCase()) ? 'text-amber-300' : ''">
								{{ item.label }}
							</span>
						</span>
						<span class="ml-1 shrink-0 font-mono text-[11px] text-slate-400">
							{{ item.price !== null ? formatInstrumentPrice(item.price, item.tickSize, item.price) : '—' }}
						</span>
					</button>
					<button type="button" title="Remove symbol" :disabled="activeSymbol === item.symbol"
						class="ml-1 shrink-0 rounded px-1 text-slate-500 transition hover:bg-rose-950/60 hover:text-rose-400 disabled:cursor-not-allowed disabled:opacity-25"
						@click.stop="removeSymbol(item.symbol)">×</button>
				</div>
			</template>
		</div>
	</aside>
</template>

<style scoped>
.watchlist-scroll {
	scrollbar-width: thin;
	scrollbar-color: #334155 #020617;
}

.watchlist-scroll::-webkit-scrollbar {
	width: 10px;
}

.watchlist-scroll::-webkit-scrollbar-track {
	background: #161616;
}

.watchlist-scroll::-webkit-scrollbar-thumb {
	background-color: #262626;
	border-radius: 4px;
	border: 2px solid #161616;
}

.watchlist-scroll::-webkit-scrollbar-thumb:hover {
	background-color: #334155;
}

.watchlist-scroll::-webkit-scrollbar-button {
	background-color: #020617;
	color: #64748b;
	height: 10px;
}

.watchlist-scroll::-webkit-scrollbar-button:hover {
	background-color: #0f172a;
}
</style>