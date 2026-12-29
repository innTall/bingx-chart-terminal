<script setup lang="ts">
import { toDisplaySymbol, type Timeframe } from '../config/watchlist';
import type { DrawingObject } from '../types/drawings';

defineProps<{
	setups: readonly DrawingObject[];
	triggeredSetupIds: readonly string[];
}>();

const emit = defineEmits<{
	(e: 'navigate', symbol: string, timeframe: Timeframe): void;
	(e: 'delete', setup: DrawingObject): void;
}>();

function confirmDelete(setup: DrawingObject) {
	if (window.confirm(`Delete the ${setup.side === 'buy' ? 'Buy' : 'Sell'} setup for ${toDisplaySymbol(setup.symbol)}?`)) {
		emit('delete', setup);
	}
}
</script>

<template>
	<footer class="flex h-8 shrink-0 items-center gap-1.5 overflow-x-auto border-t border-slate-800/80 bg-[#161616] px-1.5">
		<template v-for="setup in setups" :key="setup.id">
			<div v-if="setup.kind === 'buy_sell' && setup.side && setup.sourceTimeframe"
				class="group flex shrink-0 items-center rounded border font-mono text-[10px] leading-4"
				:class="setup.side === 'buy' ? 'border-emerald-500/50' : 'border-rose-500/50'">
				<button
					type="button"
					class="px-2 py-0.5 transition-colors"
					:class="[
						setup.side === 'buy' ? 'text-emerald-300' : 'text-rose-300',
						triggeredSetupIds.includes(setup.id)
							? setup.side === 'buy' ? 'bg-emerald-950/70' : 'bg-rose-950/70'
							: 'bg-[#1d1d1d] hover:bg-[#292929]',
					]"
					:aria-label="`Navigate to ${setup.symbol} ${setup.sourceTimeframe} Buy/Sell setup`"
					@click="emit('navigate', setup.symbol, setup.sourceTimeframe)"
				>
					{{ toDisplaySymbol(setup.symbol) }}, {{ setup.sourceTimeframe }}
				</button>
				<button type="button" title="Delete Buy/Sell setup"
					class="px-1 py-0.5 text-slate-500 opacity-0 transition hover:text-rose-400 group-hover:opacity-100 focus:opacity-100"
					:aria-label="`Delete ${setup.symbol} Buy/Sell setup`"
					@click.stop="confirmDelete(setup)">
					×
				</button>
			</div>
		</template>
	</footer>
</template>