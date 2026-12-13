<script setup lang="ts">
import type { DrawingObject } from '../../types/drawings';

defineProps<{
	item: DrawingObject;
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	midX: number;
	midY: number;
	selected: boolean;
	editable: boolean;
}>();

defineEmits<{
	(e: 'shape-pointer-down', event: PointerEvent, item: DrawingObject): void;
	(e: 'start-handle-pointer-down', event: PointerEvent, item: DrawingObject): void;
	(e: 'end-handle-pointer-down', event: PointerEvent, item: DrawingObject): void;
}>();
</script>

<template>
	<g class="pointer-events-auto">
		<line :x1="x1" :y1="y1" :x2="x2" :y2="y2" stroke="transparent" stroke-width="10"
			class="cursor-pointer" @pointerdown="$emit('shape-pointer-down', $event, item)" />
		<line v-if="selected" :x1="x1" :y1="y1" :x2="x2" :y2="y2" :stroke="item.style.color"
			:stroke-width="item.style.lineWidth + 5" stroke-opacity="0.25" stroke-linecap="round"
			class="pointer-events-none" />
		<line :x1="x1" :y1="y1" :x2="x2" :y2="y2" :stroke="item.style.color"
			:stroke-width="item.style.lineWidth" class="pointer-events-none" />
		<line :x1="midX - 6" :x2="midX + 6" :y1="midY" :y2="midY" :stroke="item.style.color"
			:stroke-width="item.style.lineWidth" class="pointer-events-none" />
		<template v-if="selected">
			<circle :cx="x1" :cy="y1" r="4" fill="#161616" :stroke="item.style.color" stroke-width="2"
				:class="editable ? 'cursor-grab' : 'cursor-not-allowed'"
				@pointerdown="$emit('start-handle-pointer-down', $event, item)" />
			<circle :cx="x2" :cy="y2" r="4" fill="#161616" :stroke="item.style.color" stroke-width="2"
				:class="editable ? 'cursor-grab' : 'cursor-not-allowed'"
				@pointerdown="$emit('end-handle-pointer-down', $event, item)" />
		</template>
	</g>
</template>
