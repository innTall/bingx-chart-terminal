<script setup lang="ts">
import { toDisplaySymbol, type Timeframe } from '../config/watchlist';
import type { DrawingObject } from '../types/drawings';

defineProps<{
	setups: readonly DrawingObject[];
	triggeredSetupIds: readonly string[];
}>();

const emit = defineEmits<{
	(e: 'navigate', symbol: string, timeframe: Timeframe): void;
}>();
</script>

<template>
	<footer class="flex h-8 shrink-0 items-center gap-1.5 overflow-x-auto border-t border-slate-800/80 bg-[#161616] px-1.5">
		<template v-for="setup in setups" :key="setup.id">
			<button
				v-if="setup.kind === 'buy_sell' && setup.side && setup.sourceTimeframe"
				type="button"
				class="shrink-0 rounded border px-2 py-0.5 font-mono text-[10px] leading-4 transition-colors"
				:class="[
					setup.side === 'buy'
						? 'border-emerald-500/50 text-emerald-300'
						: 'border-rose-500/50 text-rose-300',
					triggeredSetupIds.includes(setup.id)
						? setup.side === 'buy'
							? 'bg-emerald-950/70'
							: 'bg-rose-950/70'
						: 'bg-[#1d1d1d] hover:bg-[#292929]',
				]"
				:aria-label="`Navigate to ${setup.symbol} ${setup.sourceTimeframe} Buy/Sell setup`"
				@click="emit('navigate', setup.symbol, setup.sourceTimeframe)"
			>
				{{ toDisplaySymbol(setup.symbol) }}, {{ setup.sourceTimeframe }}
			</button>
		</template>
	</footer>
</template>