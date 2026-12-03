<script lang="ts">
	/**
	 * حسابات الموزعين — each reseller's ERP credit against their Genelog ledger.
	 *
	 * What we owe a reseller lives in two books on purpose. The ERP customer
	 * account says how much: every dropship parcel's reseller share is received
	 * onto it and stays there as credit until it is paid out. Genelog's reseller
	 * ledger says why: margin, commission, deposit, payout, order by order. This
	 * page lays one against the other and says, per order, where the gap is.
	 *
	 * Read-only and finance-only, like the rest of settlement; the arithmetic
	 * (credit, expected, diff) is the backend's, see settlement.js.
	 */
	import { onMount } from 'svelte';
	import { fly } from 'svelte/transition';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { Toaster } from '$lib/components/ui/sonner';
	import { toast } from 'svelte-sonner';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { ArrowRight, RefreshCw, Loader2, Lock, Copy, Check, ChevronDown, Link2Off } from '@lucide/svelte';
	import AnimatedNumber from '$lib/components/AnimatedNumber.svelte';
	import { auth } from '$lib/stores/auth.svelte';
	import { api, HttpError, type ResellerRecon, type ResellerOrderState } from '$lib/api';
	import { formatPrice } from '$lib/utils/format';
	import { haptic } from '$lib/utils/haptic';

	let resellers = $state<ResellerRecon[]>([]);
	let totals = $state<{ owedGenelog: number; creditErp: number; mismatched: number; unlinkedOwed: number } | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let open = $state<Record<number, boolean>>({});
	let copied = $state<string | null>(null);

	const denied = $derived(auth.user ? auth.user.finance !== true : false);

	const STATES: Record<ResellerOrderState, { label: string; tone: string }> = {
		SETTLED: {
			label: 'مسدّدة',
			tone: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
		},
		IN_TRANSIT: {
			label: 'بانتظار الوسيط',
			tone: 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300'
		},
		BILLED_ELSEWHERE: {
			label: 'فاتورة على حساب آخر',
			tone: 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
		},
		NO_INVOICE: {
			label: 'بلا فاتورة API',
			tone: 'border-slate-500/35 bg-slate-500/10 text-slate-700 dark:text-slate-300'
		}
	};

	/** Ledger entry types, as an operator reads them. */
	const TYPES: Record<string, string> = {
		margin_earned: 'هامش',
		commission: 'عمولتنا',
		dropship_charge: 'مستحق علينا',
		goods_charge: 'بضاعة من الرصيد',
		goods_refund: 'إرجاع بضاعة',
		deposit: 'إيداعات',
		payout: 'مدفوعات له',
		adjustment: 'تسويات يدوية'
	};

	/** ERP reports what the customer owes as negative. Say it in words. */
	function erpSide(amount: number): string {
		if (amount === 0) return '0';
		return amount < 0 ? `عليه ${formatPrice(-amount)}` : `له ${formatPrice(amount)}`;
	}

	const isOff = (r: ResellerRecon) => r.diff !== null && Math.abs(r.diff) >= 1;

	async function load({ fresh = false } = {}) {
		loading = true;
		error = null;
		try {
			const res = await api.settlementResellers({ fresh });
			if (res.success && res.data) {
				resellers = res.data.resellers;
				totals = res.data.totals;
			} else {
				error = res.error ?? 'تعذّر جلب حسابات الموزعين';
			}
		} catch (e) {
			error = e instanceof HttpError ? e.message : 'تعذّر الاتصال بالخادم';
		} finally {
			loading = false;
		}
	}

	async function copy(text: string) {
		haptic(8);
		try {
			await navigator.clipboard.writeText(text);
			copied = text;
			setTimeout(() => (copied = copied === text ? null : copied), 1200);
		} catch {
			toast.error('تعذّر النسخ');
		}
	}

	onMount(() => {
		void load();
		// Coming back from recording a receipt in the ERP is when the numbers move.
		const onVisible = () => {
			if (document.visibilityState === 'visible' && !loading) void load();
		};
		document.addEventListener('visibilitychange', onVisible);
		return () => document.removeEventListener('visibilitychange', onVisible);
	});
</script>

<svelte:head><title>حسابات الموزعين</title></svelte:head>

<Toaster position="top-center" richColors />

<div class="mx-auto min-h-dvh w-full max-w-3xl px-3 pb-24 pt-[max(0.75rem,env(safe-area-inset-top))]">
	<div class="mb-3 flex items-center gap-2">
		<button
			type="button"
			class="apple-press border-border/50 bg-card/70 flex size-10 shrink-0 items-center justify-center rounded-full border backdrop-blur-xl transition active:scale-95"
			aria-label="رجوع"
			onclick={() => goto(`${base}/settlement/`)}
		>
			<ArrowRight class="size-5" />
		</button>
		<div class="min-w-0 flex-1">
			<h1 class="truncate text-base font-black tracking-tight">حسابات الموزعين</h1>
			<p class="text-muted-foreground truncate text-[11px] font-semibold">
				رصيد الـERP مقابل دفتر الموزع في Genelog
			</p>
		</div>
		<button
			type="button"
			class="apple-press border-border/50 bg-card/70 flex size-10 shrink-0 items-center justify-center rounded-full border backdrop-blur-xl transition active:scale-95"
			aria-label="تحديث"
			onclick={() => {
				haptic(12);
				void load({ fresh: true });
			}}
		>
			<RefreshCw class="size-5 {loading ? 'animate-spin' : ''}" />
		</button>
	</div>

	{#if denied}
		<div class="border-border/50 bg-card/60 mt-10 flex flex-col items-center gap-3 rounded-3xl border p-8 text-center backdrop-blur-xl">
			<Lock class="text-muted-foreground size-8" />
			<p class="text-sm font-bold">هذه الصفحة خاصة بالحساب المالي.</p>
			<Button variant="outline" onclick={() => goto(`${base}/`)}>رجوع للطلبات</Button>
		</div>
	{:else if loading && !totals}
		<div class="text-muted-foreground flex items-center justify-center gap-2 py-16 text-sm font-semibold">
			<Loader2 class="size-4 animate-spin" /> جاري مطابقة حسابات الموزعين…
		</div>
	{:else if error}
		<div class="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm font-bold text-rose-700 dark:text-rose-300">
			{error}
		</div>
	{:else if totals}
		<div in:fly={{ y: 8, duration: 160 }}>
			<div class="mb-3 grid grid-cols-2 gap-2">
				<div class="border-border/50 bg-card/60 rounded-2xl border p-3 backdrop-blur-xl">
					<div class="text-muted-foreground text-[11px] font-bold">ما ندين به للموزعين (Genelog)</div>
					<div class="text-base font-black tabular-nums">
						<AnimatedNumber value={totals.owedGenelog} format={formatPrice} /> د.ع
					</div>
				</div>
				<div
					class="rounded-2xl border p-3 backdrop-blur-xl {totals.mismatched
						? 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
						: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'}"
				>
					<div class="text-[11px] font-bold">
						{totals.mismatched ? `${totals.mismatched} حساب لا يطابق` : 'كل الحسابات مطابقة'}
					</div>
					<div class="text-base font-black tabular-nums">
						<AnimatedNumber value={totals.creditErp} format={formatPrice} /> د.ع
						<span class="text-[11px] font-bold">رصيد الـERP</span>
					</div>
				</div>
			</div>

			<p class="text-muted-foreground mb-3 text-[11px] font-semibold leading-relaxed">
				«المتوقع» هو رصيد Genelog بعد طرح الطلبات التي لم يصل مالها من الوسيط بعد. «رصيده في الـERP» هو
				رصيد حسابه بعد طرح فواتيره غير المسددة. يجب أن يتساويا.
			</p>

			<div class="flex flex-col gap-2">
				{#each resellers as r (r.customerId)}
					<div
						class="bg-card/60 rounded-2xl border p-3 backdrop-blur-xl {isOff(r)
							? 'border-rose-500/40'
							: 'border-border/50'}"
					>
						<div class="flex items-start justify-between gap-2">
							<div class="min-w-0">
								<div class="truncate text-sm font-black">{r.name}</div>
								<div class="text-muted-foreground truncate text-[11px] font-semibold">
									{r.personName}{r.erpCustomerName ? ` • ERP: ${r.erpCustomerName}` : ''}
								</div>
							</div>
							{#if !r.linked}
								<Badge variant="outline" class="shrink-0 gap-1 border-slate-500/35 bg-slate-500/10 px-1.5 py-0 text-[10px] font-bold text-slate-700 dark:text-slate-300">
									<Link2Off class="size-3" /> غير مربوط بالـERP
								</Badge>
							{:else if r.diff === null}
								<Badge variant="outline" class="shrink-0 border-rose-500/35 bg-rose-500/10 px-1.5 py-0 text-[10px] font-bold text-rose-700 dark:text-rose-300">
									تعذّرت قراءة الـERP
								</Badge>
							{:else if isOff(r)}
								<Badge variant="outline" class="shrink-0 border-rose-500/35 bg-rose-500/10 px-1.5 py-0 text-[10px] font-bold text-rose-700 dark:text-rose-300">
									فرق {formatPrice(Math.abs(r.diff))}
								</Badge>
							{:else}
								<Badge variant="outline" class="shrink-0 border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
									مطابق
								</Badge>
							{/if}
						</div>

						<div class="mt-2 grid grid-cols-2 gap-2 text-[11px] font-semibold tabular-nums">
							<div class="border-border/40 rounded-xl border p-2">
								<div class="text-muted-foreground mb-1 text-[10px] font-bold">Genelog</div>
								<div class="flex justify-between"><span>ندين له</span><span>{formatPrice(r.genelogBalance)}</span></div>
								{#if r.linked}
									<div class="flex justify-between">
										<span>بانتظار الوسيط</span><span>− {formatPrice(r.inTransit ?? 0)}</span>
									</div>
									<div class="text-foreground mt-0.5 flex justify-between border-t border-dashed pt-0.5 font-black">
										<span>المتوقع في الـERP</span><span>{formatPrice(r.expected ?? 0)}</span>
									</div>
								{/if}
							</div>
							<div class="border-border/40 rounded-xl border p-2">
								<div class="text-muted-foreground mb-1 text-[10px] font-bold">الـERP</div>
								{#if r.erp}
									<div class="flex justify-between"><span>رصيد الحساب</span><span>{erpSide(r.erp.balance)}</span></div>
									<div class="flex justify-between">
										<span>فواتير غير مسددة ({r.erp.openCount})</span><span>+ {formatPrice(r.erp.openDue)}</span>
									</div>
									<div class="text-foreground mt-0.5 flex justify-between border-t border-dashed pt-0.5 font-black">
										<span>رصيده في الـERP</span><span>{formatPrice(r.erp.credit)}</span>
									</div>
								{:else if r.erpError}
									<div class="text-muted-foreground truncate text-[10px]">{r.erpError}</div>
								{:else}
									<div class="text-muted-foreground py-2 text-center">—</div>
								{/if}
							</div>
						</div>

						{#if isOff(r) && r.diff !== null}
							<div class="mt-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-bold leading-relaxed text-rose-700 dark:text-rose-300">
								{#if r.diff < 0}
									الـERP يحمل له أقل بـ{formatPrice(-r.diff)} د.ع — حصص لم تُستلم على حسابه بعد (الطلبات
									المسددة أدناه)، أو فاتورة أُدخلت يدوياً في الـERP.
								{:else}
									الـERP يحمل له أكثر بـ{formatPrice(r.diff)} د.ع — دفعة على حسابه لا يعرفها دفتر Genelog
									(تُسجَّل هناك كتسوية يدوية مع ملاحظة)، أو حصة سُجّلت مرتين.
								{/if}
								{#if r.billedElsewhere}
									<div class="mt-0.5 font-semibold">
										منها {formatPrice(r.billedElsewhere)} د.ع لطلبات فاتورتها على حساب الفرع — تُنقل لحسابه يدوياً.
									</div>
								{/if}
							</div>
						{/if}

						{#if Object.keys(r.unlinkedByType).length}
							<div class="text-muted-foreground mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] font-semibold tabular-nums">
								{#each Object.entries(r.unlinkedByType) as [type, amount] (type)}
									<span>{TYPES[type] ?? type}: {formatPrice(amount)}</span>
								{/each}
							</div>
						{/if}

						{#if r.orders.length}
							<button
								type="button"
								class="apple-press text-muted-foreground mt-2 inline-flex items-center gap-1 text-[11px] font-bold"
								onclick={() => {
									haptic(8);
									open = { ...open, [r.customerId]: !open[r.customerId] };
								}}
							>
								<ChevronDown class="size-3.5 transition-transform {open[r.customerId] ? 'rotate-180' : ''}" />
								{r.orders.length} {r.orders.length === 1 ? 'طلب' : 'طلبات'} في الدفتر
							</button>
							{#if open[r.customerId]}
								<div class="mt-1.5 flex flex-col gap-1.5">
									{#each r.orders as o (o.orderNumber)}
										<div class="border-border/40 rounded-xl border p-2 text-[11px] font-semibold tabular-nums">
											<div class="flex items-center justify-between gap-2">
												<span class="font-mono font-black">{o.orderNumber}</span>
												{#if o.state}
													<Badge variant="outline" class="px-1.5 py-0 text-[10px] font-bold {STATES[o.state].tone}">
														{STATES[o.state].label}
													</Badge>
												{/if}
											</div>
											<div class="text-muted-foreground mt-0.5 flex flex-wrap gap-x-3">
												{#each Object.entries(o.byType) as [type, amount] (type)}
													<span>{TYPES[type] ?? type} {formatPrice(amount)}</span>
												{/each}
												<span class="text-foreground font-bold">الصافي {formatPrice(o.net)}</span>
											</div>
											{#if o.invoice}
												<div class="text-muted-foreground mt-0.5">
													{o.invoice.serial ?? o.invoice.id} — {formatPrice(o.invoice.total)}
													{o.invoice.due > 0 ? ` • متبقٍ ${formatPrice(o.invoice.due)}` : ' • مسدّدة'}
												</div>
											{/if}
											{#if o.receiptNote && o.state !== 'IN_TRANSIT'}
												<button
													type="button"
													class="apple-press mt-1 inline-flex items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/10 px-2 py-0.5 font-mono text-[11px] font-bold text-violet-700 dark:text-violet-300"
													onclick={() => copy(o.receiptNote!)}
													title="نسخ ملاحظة السند"
												>
													{o.receiptNote}
													{#if copied === o.receiptNote}
														<Check class="size-3.5 text-emerald-600" />
													{:else}
														<Copy class="size-3.5 opacity-70" />
													{/if}
												</button>
											{/if}
										</div>
									{/each}
								</div>
							{/if}
						{/if}
					</div>
				{/each}

				{#if resellers.length === 0}
					<div class="text-muted-foreground py-10 text-center text-sm font-semibold">لا يوجد موزعون</div>
				{/if}
			</div>
		</div>
	{/if}
</div>
