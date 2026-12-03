<script lang="ts">
	/**
	 * Where the order is, at a glance: وصل → موافقة → تجهيز → الشحن → تسليم.
	 *
	 * Done steps are filled, the current one glows, and a step that ended the
	 * order early (rejected, cancelled, failed at the carrier) is drawn as a red
	 * stop at the point it happened. While the parcel is out, the carrier's own
	 * words sit at the end of the line — «حالة المندوب الآن» said again at the
	 * top, since "is it still in shipping" is the first thing anyone opens an
	 * order to ask.
	 *
	 * One thin line since 2026-11-17 (it was a 75px band of stacked dots, labels
	 * and times): label and time sit beside each dot, and on a narrow panel only
	 * the current step keeps its time.
	 */
	import { Check, X } from '@lucide/svelte';
	import { cn } from '$lib/utils';
	import { formatCardDate } from '$lib/utils/format';
	import type { Order } from '$lib/api';
	import type { Snippet } from 'svelte';

	/** `children`: chips that belong on the same line — the customer's
	 *  WhatsApp confirmation, the dropship no-contact rule. */
	let { order, children }: { order: Order; children?: Snippet } = $props();

	const isLocal = $derived(order.shipment?.carrierMethod === 'LOCAL');
	const carrierNow = $derived(order.shipment?.alwaseetStatusName ?? null);
	const carrierClass = $derived(order.shipment?.carrierClass ?? null);

	const steps = $derived([
		{ label: 'وصل', at: order.createdAt },
		{ label: 'موافقة', at: order.approvedAt },
		{ label: 'تجهيز', at: order.packedAt },
		{ label: isLocal ? 'مع المندوب' : 'الشحن', at: order.sentAt },
		{ label: 'تسليم', at: carrierClass === 'DELIVERED' ? order.shipment?.alwaseetStatusAt : null }
	]);

	// Index of the step the order is on, and whether it stopped there.
	const position = $derived.by((): { at: number; stopped: boolean; done: boolean; note?: string } => {
		switch (order.status) {
			case 'PENDING_REVIEW':
				return { at: 0, stopped: false, done: false };
			case 'APPROVED':
				return { at: 1, stopped: false, done: false };
			case 'PACKED':
				return { at: 2, stopped: false, done: false };
			case 'SENT_TO_CARRIER':
				return carrierClass === 'DELIVERED'
					? { at: 4, stopped: false, done: true }
					: { at: 3, stopped: false, done: false };
			case 'SUCCESS':
				return { at: 4, stopped: false, done: true };
			case 'COMPLETED_MANUAL':
				return { at: 4, stopped: false, done: true, note: 'أُنجز يدوياً' };
			case 'FAILED':
				return { at: 3, stopped: true, done: false, note: 'فشل الإرسال' };
			case 'REJECTED':
				return { at: order.approvedAt ? 1 : 0, stopped: true, done: false, note: 'مرفوض' };
			case 'CANCELLED':
				return {
					at: order.sentAt ? 3 : order.packedAt ? 2 : order.approvedAt ? 1 : 0,
					stopped: true,
					done: false,
					note: 'ملغي'
				};
			default:
				return { at: 0, stopped: false, done: false };
		}
	});

	const carrierText = $derived(
		carrierClass === 'ATTENTION'
			? 'text-red-600 dark:text-red-400'
			: carrierClass === 'DELIVERED'
				? 'text-emerald-700 dark:text-emerald-400'
				: carrierClass === 'RETURNING'
					? 'text-orange-600 dark:text-orange-400'
					: 'text-sky-700 dark:text-sky-400'
	);
	const carrierDot = $derived(
		carrierClass === 'ATTENTION'
			? 'bg-red-500'
			: carrierClass === 'DELIVERED'
				? 'bg-emerald-500'
				: carrierClass === 'RETURNING'
					? 'bg-orange-500'
					: 'bg-sky-500'
	);
	const showCarrier = $derived(!!carrierNow && (order.status === 'SENT_TO_CARRIER' || order.status === 'SUCCESS'));
</script>

<div
	class="@container mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl border border-black/[0.06] bg-white/60 px-3 py-1.5 dark:border-white/[0.08] dark:bg-white/[0.03]"
>
	<ol class="flex min-w-max flex-1 items-center">
		{#each steps as step, i (i)}
			{@const reached = i < position.at || (i === position.at && position.done)}
			{@const current = i === position.at && !position.done && !position.stopped}
			{@const stop = i === position.at && position.stopped}
			{#if i > 0}
				<!-- The segment leading INTO this step. -->
				<li
					aria-hidden="true"
					class={cn(
						'mx-1.5 h-0.5 min-w-2 flex-1 rounded-full transition-colors duration-500',
						i <= position.at ? (stop ? 'bg-red-500/60' : 'bg-primary') : 'bg-border'
					)}
				></li>
			{/if}
			<li class="flex shrink-0 items-center gap-1">
				<span
					class={cn(
						'relative flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px] transition-all duration-500',
						stop
							? 'border-red-500 bg-red-500 text-white'
							: reached
								? 'border-primary bg-primary text-primary-foreground'
								: current
									? 'border-primary bg-background text-primary'
									: 'border-border bg-background'
					)}
				>
					{#if stop}
						<X class="size-2.5" strokeWidth={3.5} />
					{:else if reached}
						<Check class="size-2.5" strokeWidth={3.5} />
					{:else if current}
						<span class="bg-primary absolute inset-0 animate-ping rounded-full opacity-20"></span>
						<span class="bg-primary size-1.5 rounded-full"></span>
					{/if}
				</span>
				<!-- On a narrow panel only the step the order is AT keeps its word;
				     the rest are dots, ticked or not. All five labels and the chip
				     did not fit a phone's width, and the chip ran over «تسليم». -->
				<span
					class={cn(
						'text-[11px] leading-none whitespace-nowrap @lg:text-xs',
						!current && !stop && 'hidden @md:inline',
						stop ? 'font-extrabold text-red-600 dark:text-red-400' : current ? 'text-foreground font-extrabold' : reached ? 'text-foreground/80 font-semibold' : 'text-muted-foreground'
					)}
				>
					{stop && position.note ? position.note : step.label}
				</span>
				{#if step.at && (reached || current || stop)}
					<span
						class={cn('text-muted-foreground text-[10px] leading-none tabular-nums', !current && !stop && 'hidden @2xl:inline')}
						dir="ltr">{formatCardDate(step.at).time}</span
					>
				{/if}
			</li>
		{/each}
	</ol>

	{#if showCarrier}
		<!-- Alwaseet's own words. The dot blinks while the parcel is moving and
		     settles once it is delivered. -->
		<span
			class={cn('flex max-w-56 min-w-0 items-center gap-1 text-[11px] font-bold', carrierText)}
			title={carrierNow ?? ''}
		>
			<span class={cn('size-1.5 shrink-0 rounded-full', carrierDot, carrierClass !== 'DELIVERED' && 'animate-blink')}></span>
			<span class="truncate">{carrierNow}</span>
		</span>
	{/if}

	{#if position.note && position.done}
		<span class="text-muted-foreground text-[11px] font-semibold">{position.note}</span>
	{/if}

	{@render children?.()}
</div>
