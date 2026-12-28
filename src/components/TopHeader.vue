<script setup lang="ts">
import { Camera, Bell, ChevronDown, Magnet, Square, Trash2 } from 'lucide-vue-next';
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { TIMEFRAMES, type Timeframe } from '../config/watchlist';
import type { DrawingKind, DrawingPreset } from '../types/drawings';

export type DataSourceType = 'bingx' | 'oanda';
export type DrawingToolType =
	| 'none'
	| 'segment'
	| 'trend'
	| 'ray'
	| 'rectangle'
	| 'fibo-up'
	| 'fibo-down'
	| 'position-buy'
	| 'position-sell';

const TOOL_CONFIG: ReadonlyArray<{
	kind: Exclude<DrawingKind, 'fibo' | 'buy_sell'>;
	label: string;
}> = [
		{ kind: 'segment', label: 'Segment' },
		{ kind: 'trend', label: 'Trend' },
		{ kind: 'ray', label: 'Ray' },
		{ kind: 'rectangle', label: 'Rectangle' },
	];

const props = defineProps<{
	activeSymbolLabel: string;
	activeTimeframe: Timeframe;
	activeSource: DataSourceType;
	activeTool: DrawingToolType;
	magnetEnabled: boolean;
	contractError: string | null;
	presets: readonly DrawingPreset[];
	activePresetId: string | null;
	alertPlacing: boolean;
	capturingScreenshot?: boolean;
	fractalsVisible: boolean;
	autoEnabled: boolean;
	autoBusy: boolean;
	autoError: string | null;
}>();

const emit = defineEmits<{
	(e: 'select-timeframe', tf: Timeframe): void;
	(e: 'select-source', source: DataSourceType): void;
	(e: 'select-tool', tool: DrawingToolType): void;
	(e: 'select-preset', preset: DrawingPreset | null): void;
	(e: 'delete-preset', presetId: string): void;
	(e: 'toggle-magnet'): void;
	(e: 'toggle-alert-placing'): void;
	(e: 'capture-screenshot'): void;
	(e: 'clear-drawings'): void;
	(e: 'toggle-fractals'): void;
	(e: 'toggle-auto'): void;
	(e: 'update-auto'): void;
	(e: 'delete-auto'): void;
}>();

const toolbarRef = ref<HTMLElement | null>(null);
const openMenuKind = ref<DrawingKind | null>(null);
const clearControlRef = ref<HTMLElement | null>(null);
const clearPromptOpen = ref(false);
const autoDeleteControlRef = ref<HTMLElement | null>(null);
const autoDeletePromptOpen = ref(false);

function presetsByKind(kind: DrawingKind): DrawingPreset[] {
	return props.presets.filter((p) => p.kind === kind);
}

function handleDraftClick(target: DrawingToolType) {
	openMenuKind.value = null;
	emit('select-preset', null);
	if (props.activeTool === target && props.activePresetId === null) {
		emit('select-tool', 'none');
		return;
	}
	emit('select-tool', target);
}

function togglePresetMenu(kind: DrawingKind) {
	openMenuKind.value = openMenuKind.value === kind ? null : kind;
}

function handlePickPreset(preset: DrawingPreset) {
	openMenuKind.value = null;
	emit('select-preset', preset);
	emit(
		'select-tool',
		preset.kind === 'fibo' ? `fibo-${preset.direction ?? 'up'}` : preset.kind
	);
}

function selectFiboDirection(direction: 'up' | 'down') {
	openMenuKind.value = null;
	emit('select-preset', null);
	const tool: DrawingToolType = direction === 'up' ? 'fibo-up' : 'fibo-down';
	emit(
		'select-tool',
		props.activeTool === tool && props.activePresetId === null ? 'none' : tool
	);
}

function handleDocumentPointerDown(event: PointerEvent) {
	const target = event.target;
	if (!(target instanceof Node)) return;

	const root = toolbarRef.value;
	if (openMenuKind.value && root && !root.contains(target)) {
		openMenuKind.value = null;
	}

	const clearControl = clearControlRef.value;
	if (clearPromptOpen.value && clearControl && !clearControl.contains(target)) {
		clearPromptOpen.value = false;
	}
	const autoDeleteControl = autoDeleteControlRef.value;
	if (
		autoDeletePromptOpen.value &&
		autoDeleteControl &&
		!autoDeleteControl.contains(target)
	) {
		autoDeletePromptOpen.value = false;
	}
}

function handleDocumentKeyDown(event: KeyboardEvent) {
	if (event.key !== 'Escape') return;
	openMenuKind.value = null;
	clearPromptOpen.value = false;
	autoDeletePromptOpen.value = false;
}

function confirmClearDrawings() {
	clearPromptOpen.value = false;
	emit('clear-drawings');
}

function confirmDeleteAutoDrawings() {
	autoDeletePromptOpen.value = false;
	emit('delete-auto');
}

onMounted(() => {
	document.addEventListener('pointerdown', handleDocumentPointerDown);
	document.addEventListener('keydown', handleDocumentKeyDown);
});

onBeforeUnmount(() => {
	document.removeEventListener('pointerdown', handleDocumentPointerDown);
	document.removeEventListener('keydown', handleDocumentKeyDown);
});
</script>

<template>
	<header class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
		<!-- Левая зона: логотип, символ и таймфрейм -->
		<div class="flex items-center gap-3">
			<div class="flex items-center gap-2">
				<img src="/icon-192x192.svg" alt="RM chart" class="h-6 w-6 shrink-0 object-contain" />
				<span class="text-sm font-bold tracking-wide text-slate-100">RM chart</span>
			</div>

			<span class="h-4 w-px bg-slate-800" />

			<div class="flex items-center gap-1.5">
				<span class="rounded bg-sky-500/15 px-2 py-0.5 text-sm font-bold tracking-wide text-sky-300">
					{{ activeSymbolLabel }}
				</span>
				<span class="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-xs font-semibold text-amber-300">
					{{ activeTimeframe }}
				</span>
			</div>

			<span v-if="contractError" class="text-[11px] text-amber-400">
				{{ contractError }}
			</span>
		</div>

		<!-- Центральная зона: источник данных, компактные split-кнопки элементов с пресетами и магнит -->
		<div class="flex items-center gap-2.5">
			<div class="flex items-center rounded border border-slate-800 bg-[#161616] p-0.5 text-xs">
				<button type="button" class="rounded px-2.5 py-1 font-medium transition" :class="activeSource === 'bingx'
					? 'bg-sky-600 text-white'
					: 'text-slate-400 hover:text-slate-200'
					" @click="emit('select-source', 'bingx')">
					BingX
				</button>
				<button type="button" class="rounded px-2.5 py-1 font-medium transition" :class="activeSource === 'oanda'
					? 'bg-emerald-600 text-white'
					: 'text-slate-400 hover:text-slate-200'
					" @click="emit('select-source', 'oanda')">
					Oanda
				</button>
			</div>

			<div ref="toolbarRef"
				class="flex items-center gap-1.5 rounded border border-slate-800 bg-[#161616] px-1.5 py-0.5 text-xs">
				<div v-for="tool in TOOL_CONFIG" :key="tool.kind" class="relative">
					<div class="flex items-center rounded transition"
						:class="activeTool === tool.kind ? 'ring-1 ring-slate-400/70' : ''">
						<button type="button" :aria-label="tool.label"
							class="flex items-center justify-center border border-slate-600/80 bg-slate-700/45 px-2 py-1 font-medium transition"
							:class="[
								tool.kind === 'trend' ? 'rounded' : 'rounded-l',
								activeTool === tool.kind
									? 'border-slate-400 bg-slate-600/70 text-slate-100'
									: 'text-slate-300 hover:border-slate-500 hover:bg-slate-700/70 hover:text-slate-100',
							]"
							@click="handleDraftClick(tool.kind)">
							<svg v-if="tool.kind === 'segment'" aria-hidden="true" viewBox="0 0 16 16"
								class="h-3.5 w-3.5" fill="none">
								<path d="M3.25 12.25 12.75 3.75" stroke="currentColor" stroke-width="1.5" />
								<circle cx="3.25" cy="12.25" r="1.75" fill="currentColor" />
								<circle cx="12.75" cy="3.75" r="1.75" fill="currentColor" />
							</svg>
							<svg v-else-if="tool.kind === 'trend'" aria-hidden="true" viewBox="0 0 16 16" fill="none">
								<path d="M2.5 12 13.5 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
								<path d="M8 8v3" stroke="currentColor" stroke-width="1" stroke-linecap="round" />
								<circle cx="8" cy="8" r="1.25" fill="currentColor" />
							</svg>
							<svg v-else-if="tool.kind === 'ray'" aria-hidden="true" viewBox="0 0 16 16"
								class="h-3.5 w-3.5" fill="none">
								<path d="M3.5 8h10" stroke="currentColor" stroke-width="1.5" />
								<circle cx="3.5" cy="8" r="1.75" fill="currentColor" />
							</svg>
							<Square v-else class="h-3.5 w-3.5" />
						</button>

						<button v-if="tool.kind !== 'trend'" type="button" :aria-label="`${tool.label} presets`" :aria-expanded="openMenuKind === tool.kind"
							class="flex items-center rounded-r border border-l-0 border-slate-600/80 bg-neutral-900 px-1 py-1 text-slate-400 transition hover:border-slate-500 hover:bg-neutral-800 hover:text-slate-200"
							:class="openMenuKind === tool.kind ? 'bg-neutral-800 text-slate-100' : ''"
							@click.stop="togglePresetMenu(tool.kind)">
							<ChevronDown class="h-3.5 w-3.5 transition-transform"
								:class="openMenuKind === tool.kind ? 'rotate-180' : ''" />
						</button>
					</div>

					<!-- Выпадающий список пресетов -->
					<div v-if="tool.kind !== 'trend' && openMenuKind === tool.kind"
						class="preset-scroll absolute left-0 top-full z-30 mt-1.5 max-h-64 min-w-42 overflow-y-auto rounded border border-slate-700 bg-[#161616] py-1 shadow-lg">
						<div v-if="presetsByKind(tool.kind).length === 0" class="px-2.5 py-1.5 text-[11px] text-slate-500">
							No saved presets
						</div>

						<div v-for="p in presetsByKind(tool.kind)" :key="p.id"
							class="flex items-center justify-between gap-2 px-2 py-1 text-xs transition hover:bg-neutral-800/90"
							:class="activePresetId === p.id ? 'bg-amber-500/15 text-amber-200' : 'text-slate-200'">
							<button type="button" class="flex min-w-0 flex-1 items-center gap-2 text-left"
								@click="handlePickPreset(p)">
								<span class="h-2.5 w-2.5 shrink-0 rounded-full border border-white/20"
									:style="{ backgroundColor: p.color }" />
								<span class="truncate">{{ p.name }}</span>
							</button>

							<button type="button" title="Delete preset"
								class="shrink-0 rounded p-0.5 text-slate-500 transition hover:bg-rose-950/60 hover:text-rose-400"
								@click.stop="emit('delete-preset', p.id)">
								<Trash2 class="h-3 w-3" />
							</button>
						</div>
					</div>
				</div>

				<div class="relative flex items-center rounded border border-slate-700/80 bg-neutral-900/80">
					<button type="button" aria-label="Draw Fibo up range"
						class="rounded-l px-2 py-1 font-medium transition"
						:class="activeTool === 'fibo-up' ? 'bg-emerald-500/20 text-emerald-300' : 'text-emerald-500/80 hover:bg-emerald-500/15 hover:text-emerald-300'"
						@click="selectFiboDirection('up')">
						<svg aria-hidden="true" viewBox="0 0 16 16" class="h-4 w-4" fill="none">
							<path d="M3 4h10M3 8h10M3 12h10" stroke="currentColor" stroke-width="1.5"
								stroke-linecap="round" />
						</svg>
					</button>
					<button type="button" aria-label="Draw Fibo down range"
						class="border-l border-slate-700/80 px-2 py-1 font-medium transition"
						:class="activeTool === 'fibo-down' ? 'bg-rose-500/20 text-rose-300' : 'text-rose-500/80 hover:bg-rose-500/15 hover:text-rose-300'"
						@click="selectFiboDirection('down')">
						<svg aria-hidden="true" viewBox="0 0 16 16" class="h-4 w-4" fill="none">
							<path d="M3 4h10M3 8h10M3 12h10" stroke="currentColor" stroke-width="1.5"
								stroke-linecap="round" />
						</svg>
					</button>
					<button type="button" aria-label="Fibo presets" :aria-expanded="openMenuKind === 'fibo'"
						class="rounded-r border-l border-slate-700/80 px-1 py-1 text-slate-400 transition hover:bg-neutral-800 hover:text-slate-200"
						@click.stop="togglePresetMenu('fibo')">
						<ChevronDown class="h-3.5 w-3.5" :class="openMenuKind === 'fibo' ? 'rotate-180' : ''" />
					</button>
					<div v-if="openMenuKind === 'fibo'"
						class="preset-scroll absolute left-0 top-full z-30 mt-1.5 max-h-64 min-w-42 overflow-y-auto rounded border border-slate-700 bg-[#161616] py-1 shadow-lg">
						<div v-if="presetsByKind('fibo').length === 0" class="px-2.5 py-1.5 text-[11px] text-slate-500">
							No saved presets
						</div>
						<div v-for="p in presetsByKind('fibo')" :key="p.id"
							class="flex items-center justify-between gap-2 px-2 py-1 text-xs transition hover:bg-neutral-800/90"
							:class="activePresetId === p.id ? 'bg-amber-500/15 text-amber-200' : 'text-slate-200'">
							<button type="button" class="flex min-w-0 flex-1 items-center gap-2 text-left"
								@click="handlePickPreset(p)">
								<span class="h-2.5 w-2.5 shrink-0 rounded-full border border-white/20"
									:style="{ backgroundColor: p.color }" />
								<span class="truncate">{{ p.name }}</span>
							</button>
							<button type="button" title="Delete preset"
								class="shrink-0 rounded p-0.5 text-slate-500 transition hover:bg-rose-950/60 hover:text-rose-400"
								@click.stop="emit('delete-preset', p.id)">
								<Trash2 class="h-3 w-3" />
							</button>
						</div>
					</div>
				</div>

				<div class="flex items-center rounded border border-slate-700/80 bg-neutral-900/80">
					<button type="button" aria-label="Draw Buy position"
						class="rounded-l px-2 py-1 font-medium transition"
						:class="activeTool === 'position-buy' ? 'bg-emerald-500/20 text-emerald-300' : 'text-emerald-500/80 hover:bg-emerald-500/15 hover:text-emerald-300'"
						@click="handleDraftClick('position-buy')">
						Buy
					</button>
					<button type="button" aria-label="Draw Sell position"
						class="border-l border-slate-700/80 px-2 py-1 font-medium transition"
						:class="activeTool === 'position-sell' ? 'bg-rose-500/20 text-rose-300' : 'text-rose-500/80 hover:bg-rose-500/15 hover:text-rose-300'"
						@click="handleDraftClick('position-sell')">
						Sell
					</button>
				</div>

				<span class="mx-0.5 h-4 w-px bg-slate-800" />

				<button type="button" title="Magnet to High / Low / Close" :aria-pressed="magnetEnabled"
					class="flex items-center gap-1 rounded px-2 py-1 font-medium transition" :class="magnetEnabled
						? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/50'
						: 'text-slate-400 hover:bg-neutral-800 hover:text-slate-200'
						" @click="emit('toggle-magnet')">
					<Magnet class="h-3.5 w-3.5" />
				</button>

				<button type="button" title="Toggle Fractal(3) markers" aria-label="Toggle Fractal(3) markers"
					:aria-pressed="fractalsVisible"
					class="rounded px-2 py-1 text-[11px] font-semibold transition" :class="fractalsVisible
						? 'bg-slate-500/20 text-slate-200 ring-1 ring-slate-500/50'
						: 'text-slate-500 hover:bg-neutral-800 hover:text-slate-300'
						" @click="emit('toggle-fractals')">
					F3
				</button>

				<div class="flex items-center gap-1 border-l border-slate-800 pl-1">
					<button type="button" title="Toggle automatic 1d and 4h key levels"
						:aria-pressed="autoEnabled"
						class="rounded px-2 py-1 text-[11px] font-semibold transition"
						:class="autoEnabled
							? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/50'
							: 'text-slate-400 hover:bg-neutral-800 hover:text-slate-200'"
						@click="emit('toggle-auto')">
						Auto
					</button>
					<button type="button" title="Recalculate automatic 1d and 4h key levels"
						:aria-busy="autoBusy"
						class="rounded px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-neutral-800 hover:text-white disabled:cursor-wait disabled:opacity-60"
						@click="emit('update-auto')">
						Update
					</button>
					<div ref="autoDeleteControlRef" class="relative">
						<button type="button" title="Delete automatic drawings for this symbol"
							aria-label="Delete automatic drawings for this symbol"
							class="flex items-center gap-0.5 rounded border border-slate-700/80 bg-neutral-900/80 px-2 py-1 text-[11px] font-semibold text-rose-300 transition hover:border-rose-700/70 hover:bg-rose-950/40 hover:text-rose-200"
							:aria-expanded="autoDeletePromptOpen"
							@click="autoDeletePromptOpen = !autoDeletePromptOpen">
							<Trash2 class="h-3.5 w-3.5" />
							<span>A</span>
						</button>
						<div v-if="autoDeletePromptOpen"
							class="absolute right-0 top-full z-40 mt-1 flex items-center gap-2 whitespace-nowrap rounded border border-slate-700 bg-[#161616] px-2 py-1.5 text-xs shadow-lg">
							<span class="font-medium text-slate-200">Delete auto?</span>
							<button type="button"
								class="rounded px-2 py-0.5 font-medium text-slate-300 transition hover:bg-slate-700 hover:text-white"
								@click="autoDeletePromptOpen = false">
								Cancel
							</button>
							<button type="button"
								class="rounded bg-rose-600/80 px-2 py-0.5 font-medium text-white transition hover:bg-rose-500"
								@click="confirmDeleteAutoDrawings">
								Delete
							</button>
						</div>
					</div>
				</div>
				<span v-if="autoError" role="alert" class="max-w-32 truncate text-[10px] text-rose-300"
					:title="autoError">{{ autoError }}</span>

				<button type="button" title="Place price alert" aria-label="Place price alert" :aria-pressed="alertPlacing"
					class="flex items-center justify-center rounded border px-2 py-1 transition" :class="alertPlacing
							? 'border-amber-400/70 bg-amber-500/20 text-amber-300'
							: 'border-slate-700/80 bg-neutral-900/80 text-slate-400 hover:border-slate-600 hover:bg-neutral-800 hover:text-slate-200'
						" @click="emit('toggle-alert-placing')">
					<Bell class="h-3.5 w-3.5" />
				</button>

				<div ref="clearControlRef" class="relative">
					<button type="button" title="Clear all drawings for this symbol"
						aria-label="Clear all drawings for this symbol"
						class="flex items-center justify-center rounded border border-slate-700/80 bg-neutral-900/80 px-2 py-1 text-slate-400 transition hover:border-rose-700/70 hover:bg-rose-950/40 hover:text-rose-300"
						:aria-expanded="clearPromptOpen" @click="clearPromptOpen = !clearPromptOpen">
						<Trash2 class="h-3.5 w-3.5" />
					</button>
					<div v-if="clearPromptOpen"
						class="absolute right-0 top-full z-40 mt-1 flex items-center gap-2 whitespace-nowrap rounded border border-slate-700 bg-[#161616] px-2 py-1.5 text-xs shadow-lg">
						<span class="font-medium text-slate-200">Clear?</span>
						<button type="button"
							class="rounded bg-rose-600/80 px-2 py-0.5 font-medium text-white transition hover:bg-rose-500"
							@click="confirmClearDrawings">
							Yes
						</button>
						<button type="button"
							class="rounded px-2 py-0.5 font-medium text-slate-300 transition hover:bg-slate-700 hover:text-white"
							@click="clearPromptOpen = false">
							No
						</button>
					</div>
				</div>

				<button type="button" title="Send chart screenshot to Telegram" aria-label="Send chart screenshot to Telegram"
					:disabled="capturingScreenshot"
					class="flex items-center justify-center rounded border border-slate-700/80 bg-neutral-900/80 px-2 py-1 text-slate-400 transition hover:border-slate-600 hover:bg-neutral-800 hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-50"
					@click="emit('capture-screenshot')">
					<Camera class="h-3.5 w-3.5" :class="capturingScreenshot ? 'animate-pulse text-sky-300' : ''" />	
				</button>
			</div>
		</div>

		<!-- Правая зона: таймфреймы -->
		<nav aria-label="Timeframes" class="flex items-center gap-1">
			<button v-for="tf in TIMEFRAMES" :key="tf" type="button"
				class="rounded px-2.5 py-1 text-xs font-medium transition" :class="activeTimeframe === tf
					? 'bg-sky-600 text-white'
					: 'bg-neutral-900 text-slate-300 hover:bg-neutral-800'
					" @click="emit('select-timeframe', tf)">
				{{ tf }}
			</button>
		</nav>
	</header>
</template>

<style scoped>
.preset-scroll {
	scrollbar-width: thin;
	scrollbar-color: #334155 #020617;
}

.preset-scroll::-webkit-scrollbar {
	width: 10px;
}

.preset-scroll::-webkit-scrollbar-track {
	background: #161616;
}

.preset-scroll::-webkit-scrollbar-thumb {
	background-color: #262626;
	border-radius: 4px;
	border: 2px solid #161616;
}

.preset-scroll::-webkit-scrollbar-thumb:hover {
	background-color: #334155;
}

.preset-scroll::-webkit-scrollbar-button {
	background-color: #020617;
	color: #64748b;
	height: 10px;
}

.preset-scroll::-webkit-scrollbar-button:hover {
	background-color: #0f172a;
}
</style>