<script lang="ts" module>
	export type ReviewChange = { label: string; old: string; new: string };
	export type ReviewItem = { kind: 'add' | 'remove' | 'change'; text: string };
	export type ReviewEffect = {
		icon: 'erp' | 'carrier' | 'driver' | 'handover' | 'print' | 'account';
		title: string;
		detail: string;
		/** A figure that moves, drawn old → new at the row's end. */
		figure?: { old: string; new: string } | null;
		/** Something the save will NOT do that the operator may expect. */
		warn?: boolean;
	};
	export type ReviewReseller = {
		name: string;
		phone?: string | null;
		profitDelta: number;
	};
</script>

<script lang="ts">
	/**
	 * «مراجعة قبل الحفظ» — what one save of the edit panel is about to do, read
	 * before it is done (2026-11-22).
	 *
	 * A save is no longer just the order: it can walk back and rewrite the ERP
	 * invoice, edit the parcel at Alwaseet (and print its new receipt), message
	 * the driver who holds it, print a new label for it, or move it to another
	 * driver. The panel opens this before saving edits. Three plain parts:
	 * what changes on the order, what changes with it, and — on a wholesaler's
	 * order — their agreement.
	 *
	 * The wholesaler block is ResellerEditConfirm's (packing still uses that
	 * one), kept word for word.
	 * What ops changes on a dropship order is the wholesaler's money: Genelog
	 * mirrors it onto their balance the moment this saves. ORD-2026-000640's
	 * collection was cut to 7,000 without anyone telling them or the ledger, and
	 * the delivery credited 47,500 to a wholesaler who owed us 106,500. So the
	 * operator says, twice, that the wholesaler agreed and was told — and the
	 * server refuses the save without it (resellerAck). The ticks start empty
	 * every time: an agreement on one edit is not one on the next.
	 */
	import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '$lib/components/ui/dialog';
	import { Button } from '$lib/components/ui/button';
	import { AlertTriangle, Bike, MessageCircle, Printer, ReceiptText, Truck, Wallet } from '@lucide/svelte';

	type Props = {
		open: boolean;
		orderLabel: string;
		changes: ReviewChange[];
		items: ReviewItem[];
		effects: ReviewEffect[];
		reseller?: ReviewReseller | null;
		saving?: boolean;
		onConfirm: () => void;
	};
	let {
		open = $bindable(),
		orderLabel,
		changes,
		items,
		effects,
		reseller = null,
		saving = false,
		onConfirm
	}: Props = $props();

	let agreed = $state(false);
	let informed = $state(false);
	let saveButton = $state<HTMLButtonElement | null>(null);

	$effect(() => {
		if (open) {
			agreed = false;
			informed = false;
		}
	});

	const ready = $derived(!saving && (!reseller || (agreed && informed)));
	const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
	const ICONS = { erp: ReceiptText, carrier: Truck, driver: MessageCircle, handover: Bike, print: Printer, account: Wallet };
	const SIGN = { add: '+', remove: '−', change: '~' };
</script>

<Dialog bind:open>
	<DialogContent
		class="max-h-[90dvh] gap-0 overflow-y-auto p-0 sm:max-w-lg"
		onOpenAutoFocus={(e) => {
			// Enter saves: the hand is on the keyboard, and the review is read.
			// A wholesaler's order keeps the focus off it until both are ticked.
			if (reseller) return;
			e.preventDefault();
			saveButton?.focus();
		}}
	>
		<DialogHeader class="border-b border-border/60 px-5 pt-5 pb-3.5 text-right">
			<DialogTitle class="flex items-baseline justify-between gap-3 pe-6 text-base font-extrabold">
				مراجعة قبل الحفظ
				<span class="text-muted-foreground text-xs font-semibold tabular-nums" dir="ltr">{orderLabel}</span>
			</DialogTitle>
		</DialogHeader>

		<div class="space-y-5 px-5 py-4">
			{#if changes.length || items.length}
				<section>
					<h4 class="text-muted-foreground mb-1.5 text-[11px] font-bold tracking-wide">على الطلب</h4>
					<dl class="divide-y divide-border/60 text-sm">
						{#each changes as c (c.label)}
							<div class="flex items-baseline justify-between gap-4 py-1.5">
								<dt class="text-muted-foreground shrink-0 text-[13px] font-medium">{c.label}</dt>
								<dd class="min-w-0 text-end">
									<span class="text-muted-foreground/80 line-through decoration-1">{c.old}</span>
									<span class="text-muted-foreground mx-1.5">←</span>
									<span class="font-bold">{c.new}</span>
								</dd>
							</div>
						{/each}
						{#if items.length}
							<div class="py-1.5">
								<dt class="text-muted-foreground mb-1 text-[13px] font-medium">المنتجات</dt>
								<dd>
									<ul class="space-y-0.5">
										{#each items as it, i (i)}
											<li class="flex items-baseline gap-2 text-[13px]">
												<span
													class="w-3 shrink-0 text-center font-black {it.kind === 'remove'
														? 'text-muted-foreground'
														: 'text-foreground'}">{SIGN[it.kind]}</span
												>
												<span class={it.kind === 'remove' ? 'text-muted-foreground line-through decoration-1' : 'font-semibold'}
													>{it.text}</span
												>
											</li>
										{/each}
									</ul>
								</dd>
							</div>
						{/if}
					</dl>
				</section>
			{/if}

			{#if effects.length}
				<section>
					<h4 class="text-muted-foreground mb-2 text-[11px] font-bold tracking-wide">ويتغيّر معه</h4>
					<ul class="space-y-2">
						{#each effects as e (e.title)}
							{@const Icon = ICONS[e.icon]}
							<li class="flex items-start gap-3 rounded-xl border border-border/60 px-3 py-2.5">
								<span
									class="grid size-8 shrink-0 place-items-center rounded-lg {e.warn
										? 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
										: 'bg-muted text-foreground/80'}"
								>
									<Icon class="size-4" />
								</span>
								<span class="min-w-0 flex-1">
									<span class="flex items-baseline justify-between gap-3">
										<span class="truncate text-sm font-bold">{e.title}</span>
										{#if e.figure}
											<span class="shrink-0 text-[13px] tabular-nums">
												<span class="text-muted-foreground/80 line-through decoration-1">{e.figure.old}</span>
												<span class="text-muted-foreground mx-1">←</span>
												<span class="font-bold">{e.figure.new}</span>
											</span>
										{/if}
									</span>
									<span class="text-muted-foreground mt-0.5 block text-xs leading-relaxed">{e.detail}</span>
								</span>
							</li>
						{/each}
					</ul>
				</section>
			{/if}

			{#if reseller}
				<section class="space-y-2.5 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-3">
					<p class="flex items-start gap-2 text-xs leading-relaxed">
						<AlertTriangle class="mt-0.5 size-4 shrink-0 text-amber-600" />
						<span>
							هذا الطلب لزبون الموزع
							<span class="font-bold">{reseller.name}</span>{#if reseller.phone}
								<span class="font-bold tabular-nums" dir="ltr"> {reseller.phone}</span>{/if}.
							أي تعديل هنا يغيّر حسابه في منصة إلك الصافي ويظهر له في الطلب. عدّل بمسؤولية، وبعد الاتفاق معه فقط.
						</span>
					</p>
					{#if reseller.profitDelta !== 0}
						<p
							class="rounded-lg px-3 py-2 text-xs font-bold {reseller.profitDelta < 0
								? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
								: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'}"
						>
							ربح الموزع من هذا الطلب {reseller.profitDelta < 0 ? 'ينقص' : 'يزيد'}
							<span class="tabular-nums" dir="ltr">{fmt(Math.abs(reseller.profitDelta))}</span> د.ع
						</p>
					{/if}
					<label class="bg-background/70 flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/60 p-2.5 text-sm font-semibold">
						<input type="checkbox" class="accent-primary mt-0.5 size-4.5 shrink-0" bind:checked={agreed} />
						اتفقت مع الموزع {reseller.name} على هذا التعديل
					</label>
					<label class="bg-background/70 flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/60 p-2.5 text-sm font-semibold">
						<input type="checkbox" class="accent-primary mt-0.5 size-4.5 shrink-0" bind:checked={informed} />
						أبلغت الموزع بالتعديل وبأثره على حسابه
					</label>
				</section>
			{/if}
		</div>

		<DialogFooter class="grid grid-cols-2 gap-2 border-t border-border/60 px-5 py-3.5">
			<Button variant="outline" class="h-11 font-bold" onclick={() => (open = false)}>رجوع للتعديل</Button>
			<Button bind:ref={saveButton} class="h-11 font-bold" disabled={!ready} onclick={onConfirm}>
				{saving ? '…' : 'حفظ'}
			</Button>
		</DialogFooter>
	</DialogContent>
</Dialog>
