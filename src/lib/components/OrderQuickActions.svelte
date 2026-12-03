<script lang="ts">
	import { uiSound } from '$lib/utils/uiSound.svelte';
	import { onDestroy } from 'svelte';
	import { Check, Bike } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { api, type Order } from '$lib/api';
	import { haptic } from '$lib/utils/haptic';
	import { cn } from '$lib/utils';

	type Props = {
		order: Order;
		/** movedTo names the tab the order ends up in after the action; the order
		 *  rides along so the parent can follow it there and open it. */
		onDone: (movedTo?: 'approved' | 'history', moved?: Order) => void;
		/** The approve landed — the card shows it before the list moves on. */
		onApproved?: () => void;
	};
	let { order, onDone, onApproved }: Props = $props();

	let submitting = $state(false);

	// Quick approve requires double-tap confirmation to prevent mis-taps
	let approveArmed = $state(false);
	let armTimer: ReturnType<typeof setTimeout> | null = null;

	// An own-driver order sitting at "assigned" has exactly one next move, and it
	// is made at the counter as the driver walks out — worth the same one-tap
	// treatment the review actions get, from the list, without opening the order.
	const ASSIGNED = 'تم الاستلام من قبل المندوب';
	const isLocalAssigned = $derived(
		order.shipment?.carrierMethod === 'LOCAL' &&
			order.status === 'SENT_TO_CARRIER' &&
			order.shipment?.alwaseetStatusName === ASSIGNED
	);
	let outArmed = $state(false);
	let outTimer: ReturnType<typeof setTimeout> | null = null;

	async function quickOut(e: MouseEvent) {
		e.stopPropagation();
		if (!outArmed) {
			outArmed = true;
			haptic(15);
			if (outTimer) clearTimeout(outTimer);
			outTimer = setTimeout(() => (outArmed = false), 3000);
			return;
		}
		if (outTimer) clearTimeout(outTimer);
		outArmed = false;
		haptic([30, 50, 30]);
		submitting = true;
		const t = toast.loading('جاري التحديث…');
		try {
			const res = await api.localStatus(order.id, 'OUT');
			if (res.success) {
				toast.success(res.message || 'خرج للتوصيل', { id: t });
				onDone();
			} else {
				toast.error(res.error ?? 'تعذّر التحديث', { id: t });
			}
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			submitting = false;
		}
	}

	function armApprove() {
		approveArmed = true;
		haptic(15);
		if (armTimer) clearTimeout(armTimer);
		armTimer = setTimeout(() => {
			approveArmed = false;
		}, 3000);
	}

	function disarm() {
		if (armTimer) clearTimeout(armTimer);
		approveArmed = false;
	}

	onDestroy(() => {
		if (armTimer) clearTimeout(armTimer);
		if (outTimer) clearTimeout(outTimer);
	});

	async function quickApprove(e: MouseEvent) {
		e.stopPropagation();
		if (!approveArmed) {
			armApprove();
			return;
		}
		disarm();
		haptic([30, 50, 30]);
		submitting = true;
		const t = toast.loading('جاري الموافقة…');
		try {
			await api.approve(order.id);
			uiSound.cue('success');
			// No «عرض» action any more: the list follows the order to «للتجهيز»
			// and opens it, so the toast would be pointing at where we already are.
			toast.success('تمت الموافقة — التالي: التجهيز', { id: t });
			// A beat for the card to confirm itself before the list moves on and
			// opens the order. The approve is instant, and a card that simply
			// vanishes under the finger reads as a mis-tap, not a success.
			onApproved?.();
			setTimeout(() => onDone('approved', order), 460);
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			submitting = false;
		}
	}

</script>

<!-- Quick action buttons on the card. Approve only (and «خرج للتوصيل» for an
     own-driver order): reject asks for a reason and lives on the order page
     since the slim card (2026-11-20) — CLAUDE.md keeps what rejects off a row
     that appears under the cursor. -->
<div
	class="flex items-center gap-1.5"
	role="group"
	aria-label="إجراءات سريعة"
	onclick={(e) => e.stopPropagation()}
	onkeydown={() => {}}
>
	{#if isLocalAssigned}
		<button
			type="button"
			aria-label={outArmed ? 'تأكيد الخروج للتوصيل' : 'خرج للتوصيل'}
			class={cn(
				'glass inline-flex h-9 items-center justify-center gap-1 rounded-full px-3 text-xs font-semibold',
				outArmed
					? 'glass-tint bg-sky-600 text-white'
					: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
				submitting && 'opacity-50'
			)}
			onclick={quickOut}
			disabled={submitting}
		>
			<Bike class="size-4" />
			{outArmed ? 'تأكيد؟' : 'خرج للتوصيل'}
		</button>
	{:else}
	<button
		type="button"
		aria-label={approveArmed ? 'تأكيد الموافقة' : 'موافقة سريعة'}
		class={cn(
			'glass inline-flex h-9 items-center justify-center rounded-full',
			approveArmed
				? 'glass-tint gap-1 bg-emerald-600 px-3 text-xs font-semibold text-white'
				: 'w-9 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
			submitting && 'opacity-50'
		)}
		onclick={quickApprove}
		disabled={submitting}
	>
		<Check class="size-[18px]" strokeWidth={2.25} />
		{#if approveArmed}تأكيد؟{/if}
	</button>
	{/if}
</div>
