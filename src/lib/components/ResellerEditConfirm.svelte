<script lang="ts">
	/**
	 * Asked on EVERY save of a wholesaler's dropship order.
	 *
	 * What ops changes here — what the driver collects, the products, what the
	 * customer paid the wholesaler online — is the wholesaler's money: Genelog
	 * mirrors it onto their balance in إلك الصافي the moment this saves.
	 * ORD-2026-000640's collection was cut to 7,000 without anyone telling them
	 * or the ledger, and the delivery credited 47,500 to a wholesaler who owed
	 * us 106,500. So the operator says, twice, that the wholesaler agreed and
	 * was told — and the server refuses the save without it (resellerAck).
	 *
	 * The ticks start empty every time: an agreement on one edit is not one
	 * on the next.
	 */
	import {
		Dialog,
		DialogContent,
		DialogHeader,
		DialogTitle,
		DialogFooter
	} from '$lib/components/ui/dialog';
	import { Button } from '$lib/components/ui/button';
	import { AlertTriangle } from '@lucide/svelte';

	type Line = { label: string; old: string; new: string };
	type Props = {
		open: boolean;
		resellerName: string;
		resellerPhone?: string | null;
		lines: Line[];
		/** How the wholesaler's profit moves, in IQD; 0 when it does not. */
		profitDelta: number;
		saving?: boolean;
		onConfirm: () => void;
	};
	let {
		open = $bindable(),
		resellerName,
		resellerPhone = null,
		lines,
		profitDelta,
		saving = false,
		onConfirm
	}: Props = $props();

	let agreed = $state(false);
	let informed = $state(false);

	$effect(() => {
		if (open) {
			agreed = false;
			informed = false;
		}
	});

	const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
</script>

<Dialog bind:open>
	<DialogContent class="max-w-md gap-4">
		<DialogHeader>
			<DialogTitle class="flex items-center gap-2 text-right font-bold">
				<AlertTriangle class="size-5 shrink-0 text-amber-600" />
				تعديل طلب موزّع
			</DialogTitle>
		</DialogHeader>

		<p class="text-xs leading-relaxed text-muted-foreground">
			هذا الطلب لزبون الموزع
			<span class="font-bold text-foreground">{resellerName}</span>{#if resellerPhone}
				<span class="font-bold tabular-nums text-foreground" dir="ltr"> {resellerPhone}</span>{/if}.
			أي تعديل هنا يغيّر حسابه في منصة إلك الصافي ويظهر له في الطلب. عدّل بمسؤولية، وبعد الاتفاق معه فقط.
		</p>

		{#if lines.length}
			<dl class="divide-y divide-dashed divide-border rounded-xl border border-border/60 px-3 text-xs font-semibold">
				{#each lines as l (l.label)}
					<div class="flex items-center justify-between gap-3 py-2">
						<dt class="text-muted-foreground">{l.label}</dt>
						<dd class="tabular-nums" dir="ltr">
							<span class="text-muted-foreground line-through">{l.old}</span>
							<span class="mx-1">→</span>
							<span class="font-bold">{l.new}</span>
						</dd>
					</div>
				{/each}
			</dl>
		{/if}

		{#if profitDelta !== 0}
			<p
				class="rounded-xl px-3 py-2 text-xs font-bold {profitDelta < 0
					? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
					: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'}"
			>
				ربح الموزع من هذا الطلب {profitDelta < 0 ? 'ينقص' : 'يزيد'}
				<span class="tabular-nums" dir="ltr">{fmt(Math.abs(profitDelta))}</span> د.ع
			</p>
		{/if}

		<div class="space-y-2">
			<label class="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border/60 p-3 text-sm font-semibold">
				<input type="checkbox" class="mt-0.5 size-4.5 shrink-0 accent-primary" bind:checked={agreed} />
				اتفقت مع الموزع {resellerName} على هذا التعديل
			</label>
			<label class="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border/60 p-3 text-sm font-semibold">
				<input type="checkbox" class="mt-0.5 size-4.5 shrink-0 accent-primary" bind:checked={informed} />
				أبلغت الموزع بالتعديل وبأثره على حسابه
			</label>
		</div>

		<DialogFooter class="grid grid-cols-2 gap-2">
			<Button variant="outline" class="h-11 font-bold" onclick={() => (open = false)}>رجوع</Button>
			<Button class="h-11 font-bold" disabled={!agreed || !informed || saving} onclick={onConfirm}>
				{saving ? '…' : 'تأكيد وحفظ'}
			</Button>
		</DialogFooter>
	</DialogContent>
</Dialog>
