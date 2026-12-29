<script setup lang="ts">
defineProps<{
	message: string;
	compact?: boolean;
}>();

const emit = defineEmits<{
	(e: 'confirm'): void;
	(e: 'cancel'): void;
}>();
</script>

<template>
	<form
		class="flex items-center whitespace-nowrap rounded border border-slate-700 bg-[#161616] text-xs shadow-lg"
		:class="compact ? 'gap-1 px-1 py-0.5' : 'gap-2 px-2 py-1.5'"
		@submit.prevent="emit('confirm')"
	>
		<span class="min-w-0 flex-1 truncate font-medium text-slate-200">{{ message }}</span>
		<button
			type="submit"
			class="rounded bg-rose-600/80 px-2 py-0.5 font-medium text-white transition hover:bg-rose-500"
		>
			Yes
		</button>
		<button
			type="button"
			class="rounded px-2 py-0.5 font-medium text-slate-300 transition hover:bg-slate-700 hover:text-white"
			@click="emit('cancel')"
		>
			No
		</button>
	</form>
</template>
