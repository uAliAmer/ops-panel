<script lang="ts">
	import { branchStyle } from '$lib/utils/branch';

	type Branch = { name: string; qty: number; rawQty?: number; unsellable?: number };
	let {
		branches = [],
		loading = false,
		open = false
	}: {
		branches?: Branch[];
		loading?: boolean;
		open?: boolean;
	} = $props();
</script>

{#if loading}
	<span aria-hidden="true" class="stock-track">
		{#each [0, 1, 2] as slot (slot)}
			<span class="stock-mark bg-muted-foreground/15"></span>
		{/each}
	</span>
{:else}
	<span class="stock-track">
		{#each branches as branch, i (branch.name)}
			{@const s = branchStyle(branch.name)}
			{@const colour = branch.qty > 0 ? s.dash : 'bg-muted-foreground/30'}
			<span
				class={open ? 'stock-pill inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-muted/60 px-1.5 py-0.5 text-[11px]' : `stock-mark ${colour}`}
				style="--i: {i}"
				title={branch.unsellable
					? `${s.label}: ${branch.qty} — ${branch.rawQty} في الـ ERP، ${branch.unsellable} غير قابل للبيع (عرض/تالف)`
					: `${s.label}: ${branch.qty}`}
			>
				{#if open}
					<span aria-hidden="true" class="h-1 w-2 rounded-sm {colour}"></span>
					<span class="text-muted-foreground">{s.label}</span>
					<b class="stock-number tabular-nums">{branch.qty}</b>
					{#if branch.unsellable}
						<span dir="ltr" class="text-muted-foreground tabular-nums">(−{branch.unsellable})</span>
					{/if}
				{/if}
			</span>
		{/each}
	</span>
{/if}

<style>
	.stock-track {
		display: inline-flex;
		min-height: 24px;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
	}
	.stock-mark {
		display: inline-block;
		width: 22px;
		height: 5px;
		border-radius: 2px;
	}

	/* Unfold and fold, cheaply. The layout swaps once, at once; only opacity
	   and transform move after that, which the compositor does on its own —
	   the earlier max-width/height transitions re-laid the row out on every
	   frame for every pill. Gated on OrderDetail's .reveal-numbers, so it
	   plays only after a real hover or click, never when the order loads.
	   Warehouses follow each other by 30ms: they read as one sweep. */
	@media (prefers-reduced-motion: no-preference) {
		:global(.reveal-numbers) .stock-pill {
			animation: stock-unfold 200ms var(--ease-smooth-out) both;
			animation-delay: calc(var(--i, 0) * 30ms);
		}
		:global(.reveal-numbers) .stock-mark {
			animation: stock-fold 160ms var(--ease-smooth-out) both;
			animation-delay: calc(var(--i, 0) * 20ms);
		}
	}
	@keyframes stock-unfold {
		from {
			opacity: 0;
			transform: translateY(3px) scale(0.92);
		}
	}
	@keyframes stock-fold {
		from {
			opacity: 0;
			transform: scaleX(2.2);
		}
	}
</style>
