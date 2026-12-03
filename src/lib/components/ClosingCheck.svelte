<script lang="ts">
	/**
	 * The end-of-day check (2026-11-23). Own-driver orders sat «في الطريق» for
	 * days because nobody moved them on (#2a62f241, #34fe52e5: handed to the
	 * driver, never marked out or delivered). Near my branch's closing time —
	 * Katalog «إغلاق الفروع», from `lead_minutes` before it — this window holds
	 * the screen, with the chime, until each of the branch's orders still out is
	 * answered:
	 *
	 *   سُلّم              DELIVERED   it reached the customer
	 *   باقٍ مع المندوب    OUT         still out; an answer for today, back tomorrow
	 *   تعذّر              FAILED      the driver could not deliver it
	 *   راجع               RETURNED    on its way back to us
	 *
	 * Each goes through the ordinary POST /:id/local-status. The list is the
	 * server's (GET /local-drivers/closing-check): orders not updated since the
	 * window opened, so an answer from anyone at the branch clears it for all.
	 * «لاحقاً» hides it for 15 minutes; it comes back while anything is left.
	 *
	 * Mounted once in the root layout, like ReminderAlertHost. Server state held
	 * live, so: the socket, the tab coming back, a reconnect and a poll.
	 */
	import { onMount } from 'svelte';
	import { Dialog, DialogContent, DialogHeader, DialogTitle } from '$lib/components/ui/dialog';
	import { Truck, Check, Clock, AlertTriangle, Undo2 } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { api, type ClosingCheck } from '$lib/api';
	import { auth } from '$lib/stores/auth.svelte';
	import { socketStore } from '$lib/stores/socket.svelte';
	import { playReminderAlarm, stopReminderAlarm, blinkTabTitle } from '$lib/utils/notifier';
	import { openOrderBySlug } from '$lib/utils/openOrder';
	import { formatPrice } from '$lib/utils/format';
	import { haptic } from '$lib/utils/haptic';

	const POLL_MS = 3 * 60_000;
	const SNOOZE_MS = 15 * 60_000;
	const SNOOZE_KEY = 'closing_check_snooze';

	type Row = ClosingCheck['orders'][number];
	type Answer = 'DELIVERED' | 'OUT' | 'FAILED' | 'RETURNED';

	let check = $state<ClosingCheck | null>(null);
	let open = $state(false);
	let busy = $state<Record<string, boolean>>({});
	let snoozedUntil = $state(readSnooze());

	const rows = $derived(check?.due ? check.orders : []);
	const canAct = $derived(auth.user?.role === 'OPERATOR' || auth.user?.role === 'ADMIN');

	function readSnooze(): number {
		try {
			return Number(localStorage.getItem(SNOOZE_KEY)) || 0;
		} catch {
			return 0;
		}
	}
	function writeSnooze(until: number) {
		snoozedUntil = until;
		try {
			localStorage.setItem(SNOOZE_KEY, String(until));
		} catch {
			/* per-device convenience only */
		}
	}

	let loading = false;
	async function load() {
		if (!canAct || loading) return;
		loading = true;
		try {
			const res = await api.closingCheck();
			check = res.data;
			decide();
		} catch {
			// Only a reminder: a failed read waits for the next poll.
		} finally {
			loading = false;
		}
	}

	/** Open it (with the chime) when something is due and it is not snoozed. */
	function decide() {
		const want = rows.length > 0 && Date.now() >= snoozedUntil;
		if (want && !open) {
			open = true;
			haptic(30);
			playReminderAlarm();
			blinkTabTitle(rows.length, '🚚 طلبات المندوبين');
		} else if (!rows.length && open) {
			close();
			toast.success('تم — كل طلبات المندوبين محدّثة لليوم');
		}
	}

	function close() {
		stopReminderAlarm();
		open = false;
	}

	function later() {
		haptic(8);
		writeSnooze(Date.now() + SNOOZE_MS);
		close();
	}

	async function answer(row: Row, status: Answer) {
		if (busy[row.id]) return;
		stopReminderAlarm();
		busy = { ...busy, [row.id]: true };
		try {
			await api.localStatus(row.id, status);
			haptic(10);
			// Off the list at once; the next read agrees (it was updated now).
			if (check) check = { ...check, orders: check.orders.filter((o) => o.id !== row.id) };
			decide();
		} catch (err) {
			toast.error((err as Error).message);
		} finally {
			const { [row.id]: _, ...rest } = busy;
			busy = rest;
		}
	}

	function openRow(row: Row) {
		later();
		openOrderBySlug(slugOf(row));
	}

	const slugOf = (r: Row) => (r.idempotencyKey ? r.idempotencyKey.replace(/^ORD-/i, '') : r.submissionId.slice(0, 8));

	function ago(iso: string) {
		const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
		if (m < 60) return `منذ ${m} د`;
		const h = Math.round(m / 60);
		if (h < 24) return `منذ ${h} س`;
		const d = Math.round(h / 24);
		return d === 1 ? 'منذ أمس' : `منذ ${d} أيام`;
	}

	onMount(() => {
		void load();
		const t = setInterval(() => void load(), POLL_MS);
		// A snooze that runs out between polls should not wait for the next one.
		const s = setInterval(() => {
			if (!open && rows.length && Date.now() >= snoozedUntil) decide();
		}, 30_000);
		const vis = () => {
			if (document.visibilityState === 'visible') void load();
		};
		document.addEventListener('visibilitychange', vis);
		const offRe = socketStore.onReconnect(() => void load());
		// Someone at the branch answered one: the list shrinks on every screen.
		const offUp = socketStore.onSubmissionUpdated(() => {
			if (check?.due) void load();
		});
		return () => {
			clearInterval(t);
			clearInterval(s);
			document.removeEventListener('visibilitychange', vis);
			offRe();
			offUp();
			stopReminderAlarm();
		};
	});
</script>

{#if open && rows.length}
	<Dialog
		open={true}
		onOpenChange={(v) => {
			if (!v) later();
		}}
	>
		<DialogContent
			showCloseButton={false}
			class="z-[390] max-h-[85vh] max-w-xl gap-4 overflow-hidden rounded-3xl border border-amber-500/40 bg-background/95 p-5 shadow-2xl backdrop-blur-2xl sm:max-w-2xl"
			dir="rtl"
		>
			<DialogHeader>
				<DialogTitle class="flex items-center justify-center gap-2 text-lg font-black">
					<Truck class="size-5 text-amber-500" /> قبل الإغلاق — طلبات المندوبين
				</DialogTitle>
				<p class="text-center text-[13px] font-semibold text-muted-foreground">
					{rows.length === 1 ? 'طلب واحد' : `${rows.length} طلبات`} مع المندوبين لم تُحدَّث اليوم{check?.close ? ` · الإغلاق ${check.close}` : ''}. علّم كل طلب.
				</p>
			</DialogHeader>

			<ul class="-mx-1 flex max-h-[55vh] flex-col gap-2 overflow-y-auto px-1">
				{#each rows as row (row.id)}
					<li class="rounded-2xl border border-border/60 bg-card/70 p-3">
						<div class="flex items-start justify-between gap-3">
							<button type="button" class="min-w-0 text-start" onclick={() => openRow(row)} title="فتح الطلب">
								<span class="block truncate text-sm font-bold">{row.customer}</span>
								<span class="block truncate text-[12.5px] text-muted-foreground">
									{row.place || '—'} · المندوب <b class="text-foreground/80">{row.driverName ?? '—'}</b>
								</span>
								<span class="block truncate text-[12px] text-muted-foreground">{row.stage ?? 'عند المندوب'} · {ago(row.since)}</span>
							</button>
							<span class="shrink-0 text-sm font-bold tabular-nums">{formatPrice(row.price)}</span>
						</div>
						<div class="mt-2.5 grid grid-cols-4 gap-1.5" class:opacity-60={busy[row.id]}>
							<button type="button" class="glass act ok" disabled={busy[row.id]} onclick={() => answer(row, 'DELIVERED')}>
								<Check class="size-4" /> سُلّم
							</button>
							<button type="button" class="glass act" disabled={busy[row.id]} onclick={() => answer(row, 'OUT')}>
								<Truck class="size-4" /> باقٍ مع المندوب
							</button>
							<button type="button" class="glass act warn" disabled={busy[row.id]} onclick={() => answer(row, 'FAILED')}>
								<AlertTriangle class="size-4" /> تعذّر
							</button>
							<button type="button" class="glass act back" disabled={busy[row.id]} onclick={() => answer(row, 'RETURNED')}>
								<Undo2 class="size-4" /> راجع
							</button>
						</div>
					</li>
				{/each}
			</ul>

			<button type="button" class="glass later" onclick={later}>
				<Clock class="size-4" /> لاحقاً — بعد ربع ساعة
			</button>
		</DialogContent>
	</Dialog>
{/if}

<style>
	.act {
		display: flex;
		min-width: 0;
		height: 40px;
		align-items: center;
		justify-content: center;
		gap: 5px;
		border-radius: 12px;
		font-size: 12.5px;
		font-weight: 700;
		white-space: nowrap;
	}
	.act.ok {
		color: rgb(5 150 105);
	}
	.act.warn {
		color: rgb(217 119 6);
	}
	.act.back {
		color: rgb(225 29 72);
	}
	:global(.dark) .act.ok {
		color: rgb(52 211 153);
	}
	:global(.dark) .act.warn {
		color: rgb(251 191 36);
	}
	:global(.dark) .act.back {
		color: rgb(251 113 133);
	}
	.later {
		display: flex;
		height: 40px;
		align-items: center;
		justify-content: center;
		gap: 6px;
		border-radius: 9999px;
		font-size: 13px;
		font-weight: 700;
		color: var(--muted-foreground);
	}
	@media (max-width: 520px) {
		.act {
			height: 44px;
			font-size: 11.5px;
			flex-direction: column;
			gap: 1px;
		}
	}
</style>
