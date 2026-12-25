<script setup lang="ts">
import type { DrawingObject } from '../../types/drawings';

const props = defineProps<{
	item: DrawingObject;
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	selected: boolean;
	focused?: boolean;
}>();

const emit = defineEmits<{
	(e: 'shape-pointer-down', event: PointerEvent, item: DrawingObject): void;
	(e: 'endpoint-pointer-down', event: PointerEvent, item: DrawingObject, endpoint: 'start' | 'end'): void;
}>();

const direction = props.item.direction;
const basePrice = props.x1 <= props.x2 ? props.item.start.price : props.item.end?.price ?? props.item.start.price;
const targetPrice = props.x1 <= props.x2
	? props.item.end?.price ?? props.item.start.price
	: props.item.start.price;
const percent = basePrice !== 0 ? ((targetPrice - basePrice) / basePrice) * 100 : 0;
const percentLabel = `${percent >= 0 ? '+' : ''}${percent.toFixed(1)}% ${direction === 'down' ? 'DOWN' : 'UP'}`;
const midX = (props.x1 + props.x2) / 2;
const midY = (props.y1 + props.y2) / 2;
const labelX = Math.min(props.x1, props.x2) - 8;
const labelY = midY;
</script>

<template>
	<g class="pointer-events-auto cursor-move" @pointerdown="emit('shape-pointer-down', $event, item)">
		<line :x1="x1" :y1="y1" :x2="x2" :y2="y2" stroke="transparent" stroke-width="10" />
		<line v-if="focused" :x1="x1" :y1="y1" :x2="x2" :y2="y2"
			:stroke="item.style.color" :stroke-width="item.style.lineWidth + 5" stroke-opacity="0.25" />
		<line :x1="x1" :y1="y1" :x2="x2" :y2="y2"
			:stroke="item.style.color" :stroke-width="focused ? item.style.lineWidth + 0.75 : item.style.lineWidth" />
		<line :x1="midX - 5" :y1="midY" :x2="midX + 5" :y2="midY"
			:stroke="item.style.color" :stroke-width="item.style.lineWidth" />
		<text :x="labelX" :y="labelY - 4" text-anchor="end" :fill="item.style.color"
			class="select-none font-sans text-[11px] font-semibold">
			{{ percentLabel }}
		</text>
		<circle v-if="selected" :cx="x1" :cy="y1" r="4" fill="#161616" :stroke="item.style.color" stroke-width="2"
			class="cursor-crosshair" @pointerdown.stop="emit('endpoint-pointer-down', $event, item, 'start')" />
		<circle v-if="selected" :cx="x2" :cy="y2" r="4" fill="#161616" :stroke="item.style.color" stroke-width="2"
			class="cursor-crosshair" @pointerdown.stop="emit('endpoint-pointer-down', $event, item, 'end')" />
	</g>
</template>
