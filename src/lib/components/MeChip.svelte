<script lang="ts">
	/**
	 * My face in the header — order assignment (docs/ORDER_ASSIGNMENT_PLAN.md).
	 *
	 * The ring is where I stand in the turn: a green hairline while the
	 * auto-assigner may hand me orders, grey with ⏸ when I have paused it, a
	 * plain hairline when Katalog has not put me in the turn. Pressing it opens
	 * my card (ProfileSheet), which holds the switch.
	 */
	import { Pause } from '@lucide/svelte';
	import { auth } from '$lib/stores/auth.svelte';
	import { team } from '$lib/stores/team.svelte';
	import { profile } from '$lib/stores/profile.svelte';
	import { faceOf } from '$lib/utils/avatar.svelte';
	import { haptic } from '$lib/utils/haptic';

	let { size = 36, class: klass = '' }: { size?: number; class?: string } = $props();

	const me = $derived(team.me);
	const state = $derived(!me ? 'none' : !me.rotation ? 'out' : me.paused ? 'paused' : 'on');
	const title = $derived(
		state === 'on'
			? `أنت في دور ${team.branchShort(me?.branch)} — ملفي`
			: state === 'paused'
				? 'التوزيع التلقائي موقوف عليك — ملفي'
				: 'ملفي'
	);
	const canWork = $derived(auth.user?.role === 'ADMIN' || auth.user?.role === 'OPERATOR');
</script>

{#if auth.user && canWork}
	<button
		type="button"
		class="me {klass}"
		data-state={state}
		style="--s:{size}px"
		{title}
		aria-label={title}
		onclick={() => {
			haptic(8);
			if (auth.user) profile.show(auth.user.id, auth.user.name);
		}}
	>
		<img src={faceOf(me ?? auth.user)} alt="" />
		{#if state === 'paused'}
			<span class="pz"><Pause class="size-2" strokeWidth={3} /></span>
		{/if}
	</button>
{/if}

<style>
	.me {
		position: relative;
		display: grid;
		flex: none;
		place-items: center;
		width: calc(var(--s) + 4px);
		height: calc(var(--s) + 4px);
		border-radius: 9999px;
	}
	img {
		width: calc(var(--s) - 6px);
		height: calc(var(--s) - 6px);
		border-radius: 9999px;
		object-fit: cover;
		box-shadow:
			0 0 0 2px var(--background),
			0 0 0 2.75px color-mix(in oklch, var(--foreground) 14%, transparent);
		transition:
			box-shadow 300ms cubic-bezier(0.22, 1, 0.36, 1),
			filter 300ms ease,
			opacity 300ms ease,
			transform 220ms cubic-bezier(0.34, 1.36, 0.64, 1);
	}
	.me:hover img {
		transform: scale(1.06);
	}
	.me[data-state='on'] img {
		box-shadow:
			0 0 0 2px var(--background),
			0 0 0 3.25px #10b981;
	}
	.me[data-state='paused'] img {
		filter: grayscale(0.9);
		opacity: 0.7;
		box-shadow:
			0 0 0 2px var(--background),
			0 0 0 3.25px color-mix(in oklch, var(--muted-foreground) 70%, transparent);
	}
	.pz {
		position: absolute;
		inset-inline-end: 1px;
		bottom: 1px;
		display: grid;
		place-items: center;
		width: 15px;
		height: 15px;
		border-radius: 9999px;
		background: var(--foreground);
		color: var(--background);
		box-shadow: 0 0 0 2px var(--background);
	}
</style>
