<script lang="ts">
	import type { Order } from '$lib/api';
	import { orderLabel } from '$lib/utils/orderSlug';

	let { order, path, position, duration, phase, scale, dim, onInspect, onLeave, onOpen }: {
		order: Order;
		path?: string;
		position?: string;
		duration: number;
		phase: number;
		scale: number;
		dim: boolean;
		onInspect: (e: Event, o: Order) => void;
		onLeave: () => void;
		onOpen: (o: Order) => void;
	} = $props();
</script>

<g class="vehicle" class:dim transform={position} role="button" tabindex="0"
	aria-label={`فتح الطلب ${orderLabel(order)} · ${order.cityName}`}
	onpointerenter={(e) => onInspect(e, order)} onpointerleave={onLeave}
	onfocus={(e) => onInspect(e, order)} onblur={onLeave}
	onclick={() => onOpen(order)} onkeydown={(e) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			onOpen(order);
		}
	}}>
	{#if path}
		<animateMotion {path} dur="{duration}s" begin="{-phase * duration}s" repeatCount="indefinite" rotate="auto" />
	{/if}
	<g transform="scale({scale})">
		<circle r="26" fill="transparent" />
		<rect class="outline" x="-20" y="-11" width="40" height="22" rx="6" />
		<path fill="#182e47" d="M-14 -10h7v-3h-7zm0 20h7v3h-7zM8 -10h6v-3H8zm0 20h6v3H8z" />
		<rect x="-18" y="-10" width="36" height="20" rx="5" fill="#2564a5" />
		<rect x="-16" y="-8" width="19" height="16" rx="3" fill="#e7f2ff" />
		<path fill="#99d9f5" d="M7 -8h5q3 8 0 16H7q2-8 0-16Z" />
		<path stroke="#ffdc8a" stroke-width="2.5" stroke-linecap="round" d="M17 -6v3m0 6v3" />
	</g>
</g>

<style>
	.vehicle { cursor: pointer; }
	.vehicle.dim { opacity: .28; }
	.outline { fill: var(--card); stroke: #25405c; stroke-width: 1.6; }
	.vehicle:hover .outline, .vehicle:focus-visible .outline { stroke: var(--foreground); stroke-width: 4; }
</style>
