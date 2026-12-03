<script lang="ts">
	/**
	 * «الكل · فرعي · لي» — order assignment's view filter, under the tab strip.
	 * The tab strip's smaller cousin: same sliding white pill, «لي» wearing my
	 * face. Counts are for the open tab when it is loaded whole (بانتظار,
	 * للتجهيز, إرجاع); the paged tabs filter on the server and show none.
	 */
	import { assignFilter, type AssignView } from '$lib/stores/assignFilter.svelte';
	import { auth } from '$lib/stores/auth.svelte';
	import { team } from '$lib/stores/team.svelte';
	import { faceOf } from '$lib/utils/avatar.svelte';
	import { haptic } from '$lib/utils/haptic';

	type Props = { counts?: Record<AssignView, number> | null; class?: string };
	let { counts = null, class: klass = '' }: Props = $props();

	const ITEMS: { key: AssignView; label: string }[] = [
		{ key: 'all', label: 'الكل' },
		{ key: 'branch', label: 'فرعي' },
		{ key: 'mine', label: 'لي' }
	];

	let group = $state<HTMLElement | null>(null);
	let pill = $state<HTMLElement | null>(null);
	const btns: Record<AssignView, HTMLElement | null> = $state({ all: null, branch: null, mine: null });
	let placed = false;

	function place(animate: boolean) {
		const el = btns[assignFilter.value];
		if (!el || !pill || !el.offsetWidth) return;
		if (!animate || !placed) pill.style.transition = 'none';
		pill.style.width = `${el.offsetWidth}px`;
		pill.style.transform = `translateX(${el.offsetLeft}px)`;
		if (!animate || !placed) {
			void pill.offsetWidth;
			pill.style.transition = '';
		}
		placed = true;
	}

	$effect(() => {
		void assignFilter.value;
		void counts;
		place(true);
	});

	// Fonts arriving, or a count growing a digit, move the edges under the pill.
	$effect(() => {
		if (!group) return;
		const ro = new ResizeObserver(() => place(false));
		ro.observe(group);
		return () => ro.disconnect();
	});

	function pick(key: AssignView) {
		if (key === assignFilter.value) return;
		haptic(8);
		assignFilter.set(key);
	}
</script>

<div bind:this={group} class="seg {klass}" role="group" aria-label="عرض الطلبات">
	<span class="pill" bind:this={pill} aria-hidden="true"></span>
	{#each ITEMS as it (it.key)}
		<button
			type="button"
			class="sb"
			aria-pressed={assignFilter.value === it.key}
			title={it.key === 'branch' ? `طلبات ${team.branchShort(assignFilter.myBranch)}` : undefined}
			bind:this={btns[it.key]}
			onclick={() => pick(it.key)}
		>
			{#if it.key === 'mine'}
				<img class="mface" src={faceOf(team.me ?? auth.user)} alt="" />
			{/if}
			{it.label}
			{#if counts}
				<span class="cnt tabular-nums">{counts[it.key]}</span>
			{/if}
		</button>
	{/each}
</div>

<style>
	.seg {
		position: relative;
		display: inline-flex;
		gap: 2px;
		height: 34px;
		padding: 3px;
		border-radius: 12px;
		background: rgb(255 255 255 / 0.7);
		border: 1px solid rgb(0 0 0 / 0.06);
		-webkit-backdrop-filter: blur(14px) saturate(180%);
		backdrop-filter: blur(14px) saturate(180%);
	}
	:global(.dark) .seg {
		background: rgb(255 255 255 / 0.05);
		border-color: rgb(255 255 255 / 0.08);
	}
	.pill {
		position: absolute;
		top: 3px;
		left: 0;
		height: calc(100% - 6px);
		width: 0;
		border-radius: 9px;
		background: #fff;
		box-shadow:
			0 1px 2px 0 rgb(0 0 0 / 0.05),
			inset 0 0 0 1px rgb(0 0 0 / 0.05);
		transition:
			transform 250ms cubic-bezier(0.22, 1, 0.36, 1),
			width 250ms cubic-bezier(0.22, 1, 0.36, 1);
		pointer-events: none;
	}
	:global(.dark) .pill {
		background: rgb(255 255 255 / 0.15);
		box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.1);
	}
	.sb {
		position: relative;
		z-index: 1;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 0 12px;
		border-radius: 9px;
		font-size: 13px;
		font-weight: 700;
		color: var(--muted-foreground);
		transition: color 200ms ease;
	}
	.sb:hover,
	.sb[aria-pressed='true'] {
		color: var(--foreground);
	}
	.cnt {
		font-size: 12px;
		font-weight: 600;
		opacity: 0.7;
	}
	.mface {
		width: 18px;
		height: 18px;
		border-radius: 9999px;
		object-fit: cover;
	}
	@media (prefers-reduced-motion: reduce) {
		.pill {
			transition: none;
		}
	}
</style>
