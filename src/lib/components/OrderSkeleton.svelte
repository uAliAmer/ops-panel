<script lang="ts">
	// Placeholder rows shown while an order list loads, in place of a spinner.
	// The bars pulse (transitions-dev 14 — skeleton loader and reveal, whose CSS
	// lives in app.css); the real list then mounts with `.t-skel-reveal`, which
	// plays the content half of that transition's cross-fade.
	//
	// Sized to the real OrderCard so the swap does not jump the scroll position:
	// the slim card (2026-11-20) is a mark, a name/price line and a details line.
	import { Card } from '$lib/components/ui/card';

	type Props = { count?: number };
	let { count = 5 }: Props = $props();
</script>

<div class="t-skel-skeleton space-y-2" aria-hidden="true">
	{#each Array(count) as _, i (i)}
		<Card class="gap-0 overflow-hidden rounded-2xl px-2.5 py-2">
			<div class="flex items-center gap-2.5">
				<div class="bg-muted size-9 shrink-0 rounded-[7.5px]"></div>
				<div class="flex-1 space-y-1.5">
					<div class="flex items-center justify-between gap-3">
						<div class="bg-muted h-3.5 w-2/5 rounded-full"></div>
						<div class="bg-muted h-3.5 w-16 rounded-full"></div>
					</div>
					<div class="bg-muted/70 h-3 w-3/5 rounded-full"></div>
				</div>
			</div>
		</Card>
	{/each}
</div>

<span class="sr-only">جاري التحميل…</span>
