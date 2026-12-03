<script lang="ts">
	/**
	 * The card's mark with its owner's face on the corner — order assignment
	 * (docs/ORDER_ASSIGNMENT_PLAN.md; sizes and springs from the prototype,
	 * docs/prototypes/order-assignment.html).
	 *
	 * At rest the face (30px) sits on the source logo's corner. Resting the
	 * pointer on the pair unfolds it: the logo grows a little, the face slides
	 * out beside it at 38px, the card's text makes room, and a bubble floats up
	 * with who, since when, and how. The pair stays unfolded while its handover
	 * popover is open. Clicking the face opens that popover.
	 *
	 * The bubble is drawn in a fixed layer on <body>: the card has
	 * `content-visibility: auto`, whose paint containment clips anything outside
	 * it — the same reason the corner fan lives there (ActionNode).
	 *
	 * An order nobody owns wears the face of whoever did the most on it
	 * (`order.worked`), a touch quieter than an owner's; its bubble says
	 * «عمل عليه» and their part, never «عند». A record, not an owner.
	 */
	import type { Snippet } from 'svelte';
	import type { Order } from '$lib/api';
	import { handover } from '$lib/stores/handover.svelte';
	import { profile } from '$lib/stores/profile.svelte';
	import { faceOf } from '$lib/utils/avatar.svelte';
	import { assignAge, holderLabel, howText, isOpen } from '$lib/utils/assign';
	import { dropFace, landFace } from '$lib/utils/faceFlight';

	type Props = {
		order: Order;
		/** The source logo (OrderCard's mark), drawn inside the pair. */
		logo: Snippet;
		/** A just-arrived order: its face drops on instead of being there. */
		fresh?: boolean;
	};
	let { order, logo, fresh = false }: Props = $props();

	const a = $derived(order.assignment ?? null);
	const w = $derived(!a && order.worked?.people.length ? order.worked : null);
	const lead = $derived(w?.people[0] ?? null);
	const held = $derived(handover.holds(order));
	// Past the queue the owner is a record: still shown, no longer handed on.
	const live = $derived(isOpen(order) && handover.canAct);

	let pair = $state<HTMLElement | null>(null);
	let faceEl = $state<HTMLElement | null>(null);

	// A new owner lands with a squash; a fresh order's face drops in.
	let seenHolder: string | null | undefined = undefined;
	$effect(() => {
		const id = a?.to?.id ?? (a?.branch ? `b:${a.branch}` : null);
		if (seenHolder === undefined) {
			seenHolder = id;
			if (fresh && id) queueMicrotask(() => dropFace(faceEl));
			return;
		}
		if (id !== seenHolder) {
			seenHolder = id;
			if (id) queueMicrotask(() => landFace(faceEl));
		}
	});

	// The bubble: shown a beat after the pair unfolds, placed over where the
	// face goes (measured from the pair's fixed edge, as the popover is).
	let bubble = $state<{ x: number; y: number } | null>(null);
	let bubbleTimer: ReturnType<typeof setTimeout> | undefined;
	function enter(e: PointerEvent) {
		if (e.pointerType === 'touch' || (!a && !w)) return;
		clearTimeout(bubbleTimer);
		bubbleTimer = setTimeout(() => {
			if (!pair || handover.holds(order)) return;
			const m = pair.getBoundingClientRect();
			const rtl = getComputedStyle(pair).direction === 'rtl';
			const x = rtl ? m.right - 88 + 19 : m.left + 88 - 19;
			bubble = { x, y: m.top - 7 };
		}, 270);
	}
	function leave() {
		clearTimeout(bubbleTimer);
		bubble = null;
	}

	function openHandover(e: MouseEvent) {
		e.stopPropagation();
		leave();
		// A closed order nobody owns: the face is who worked on it — their card.
		if (!live) {
			if (!a && lead) profile.show(lead.id, lead.name);
			return;
		}
		handover.open(order, e.currentTarget as HTMLElement);
	}

	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}
</script>

<!-- data-holder-mark: the handover store measures the unfolded face from it. -->
<span
	bind:this={pair}
	class="mk"
	class:held
	class:live
	class:has={Boolean(a) || Boolean(w) || live}
	class:past={!a && Boolean(w)}
	data-holder-mark
	role="presentation"
	onpointerenter={enter}
	onpointerleave={leave}
>
	<span class="logo">{@render logo()}</span>
	<button
		type="button"
		class="holder"
		data-holder-for={order.id}
		aria-label="{a || !lead ? holderLabel(a) : `عمل عليه ${lead.name}`}{live ? ' — تحويل الطلب' : ''}"
		title={a || w ? undefined : live ? 'بلا مسؤول — اضغط لتوزيعه' : undefined}
		tabindex={live || (!a && lead) ? 0 : -1}
		onclick={openHandover}
	>
		{#if a?.to}
			<img bind:this={faceEl} src={faceOf(a.to)} alt="" class="face" draggable="false" />
		{:else if a?.branch}
			<span bind:this={faceEl} class="face branch">{(a.branchName || a.branch).slice(0, 1)}</span>
		{:else if lead}
			<img bind:this={faceEl} src={faceOf(lead)} alt="" class="face" draggable="false" />
		{:else if live}
			<span class="add" aria-hidden="true">+</span>
		{/if}
	</button>
</span>

{#if bubble && a}
	<div use:portal class="hm-bubble" style="left:{bubble.x}px; top:{bubble.y}px" aria-hidden="true">
		<b>{a.to?.name ?? `لفرع ${a.branchName}`}</b>
		<span>{[assignAge(a.at), howText(a) || (a.to ? '' : 'لا أحد في الدور')].filter(Boolean).join(' · ')}</span>
	</div>
{:else if bubble && w && lead}
	<div use:portal class="hm-bubble" style="left:{bubble.x}px; top:{bubble.y}px" aria-hidden="true">
		<b>عمل عليه {w.people.map((p) => p.name).join('، ')}</b>
		<span>{[lead.steps.join('، '), w.branchName].filter(Boolean).join(' · ')}</span>
	</div>
{/if}

<style>
	/* The pair. RTL: the logo holds the inline start (right), the face hangs off
	   its bottom-end corner and slides out to the end when it unfolds. */
	.mk {
		position: relative;
		flex: none;
		width: 36px;
		height: 36px;
		margin-inline-end: 6px;
		transition: width 360ms cubic-bezier(0.22, 1, 0.36, 1);
	}
	/* A fixed hit area. At rest the face hangs ~8px below the pair's box; on
	   unfolding it rises into the box. Without this, a pointer on that hanging
	   strip unfolded the pair, the face rose out from under it, the pair folded
	   back, the face fell under the pointer again — a jitter loop. The strip is
	   now always the pair's own, whichever way it is folded. ::before so the
	   logo and the face paint over it. */
	.mk::before {
		content: '';
		position: absolute;
		inset: 0 0 -10px 0;
	}
	.logo {
		position: absolute;
		top: 0;
		inset-inline-start: 0;
		display: block;
		transform-origin: 100% 50%;
		transition: transform 380ms cubic-bezier(0.34, 1.36, 0.64, 1);
	}
	:global([dir='ltr']) .logo {
		transform-origin: 0% 50%;
	}
	/* Only a pair with something to show unfolds: an old order nobody owned
	   keeps its plain logo. */
	.mk.has:is(:hover, :focus-within, .held) {
		width: 88px;
	}
	.mk.has:is(:hover, :focus-within, .held) .logo {
		transform: scale(1.17);
	}
	/* intent: a pointer passing down the list does not unfold every card it crosses */
	.mk:hover,
	.mk:hover .logo,
	.mk:hover .holder {
		transition-delay: 70ms;
	}
	.holder {
		position: absolute;
		inset-inline-end: 0;
		top: -1px;
		z-index: 2;
		display: grid;
		place-items: center;
		width: 38px;
		height: 38px;
		border-radius: 9999px;
		transform: translate(-19px, 11px) scale(0.79);
		transition: transform 420ms cubic-bezier(0.34, 1.36, 0.64, 1);
		cursor: default;
	}
	.live .holder,
	.past .holder {
		cursor: pointer;
	}
	:global([dir='ltr']) .holder {
		transform: translate(19px, 11px) scale(0.79);
	}
	.mk.has:is(:hover, :focus-within, .held) .holder {
		transform: none;
	}
	.face {
		display: grid;
		place-items: center;
		width: 38px;
		height: 38px;
		border-radius: 9999px;
		object-fit: cover;
		box-shadow: 0 0 0 2.5px var(--card);
		transition: transform 220ms cubic-bezier(0.34, 1.36, 0.64, 1);
	}
	/* Who worked on it, not who holds it: the same face, a step quieter. */
	.past .face {
		opacity: 0.82;
		filter: saturate(0.7);
	}
	.past:is(:hover, :focus-within) .face {
		opacity: 1;
		filter: none;
	}
	.live .holder:hover .face {
		transform: scale(1.05);
	}
	.face.branch {
		background: color-mix(in oklch, var(--muted-foreground) 22%, var(--card));
		color: color-mix(in oklch, var(--foreground) 70%, transparent);
		font-size: 16px;
		font-weight: 700;
	}
	.add {
		display: grid;
		place-items: center;
		width: 38px;
		height: 38px;
		border-radius: 9999px;
		border: 1.5px dashed color-mix(in oklch, var(--muted-foreground) 80%, transparent);
		background: var(--card);
		color: var(--muted-foreground);
		font-size: 17px;
		font-weight: 700;
		line-height: 1;
		opacity: 0;
		transition: opacity 180ms ease;
	}
	:global([data-order-card]:hover) .add,
	.holder:focus-visible .add {
		opacity: 1;
	}
	.hm-bubble {
		position: fixed;
		z-index: 60;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1px;
		padding: 4px 10px 5px;
		border-radius: 10px;
		white-space: nowrap;
		pointer-events: none;
		font-size: 12px;
		color: var(--foreground);
		background: color-mix(in oklch, var(--popover) 88%, transparent);
		border: 1px solid color-mix(in oklch, var(--foreground) 9%, transparent);
		box-shadow: 0 8px 20px -10px rgb(0 0 0 / 0.35);
		-webkit-backdrop-filter: blur(20px) saturate(180%);
		backdrop-filter: blur(20px) saturate(180%);
		transform: translate(-50%, -100%);
		animation: hm-up 240ms cubic-bezier(0.34, 1.36, 0.64, 1) both;
	}
	.hm-bubble b {
		font-weight: 700;
	}
	.hm-bubble span {
		font-size: 11px;
		color: var(--muted-foreground);
	}
	@keyframes hm-up {
		from {
			opacity: 0;
			transform: translate(-50%, calc(-100% + 5px)) scale(0.9);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.mk,
		.logo,
		.holder {
			transition: none;
		}
		.hm-bubble {
			animation: none;
		}
	}
</style>
