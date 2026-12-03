<script lang="ts">
	// «ابحث في زبائن الـERP»: find a customer's own ERP account by name, customer
	// code or phone, for when the new-order form's suggestion did not find it.
	// The new-order page and the order page both open this; picking only hands
	// the row back — whoever opened it decides what to do with it.
	import { Dialog, DialogContent, DialogHeader, DialogTitle } from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Loader2, Search, Receipt } from '@lucide/svelte';
	import { api, type ErpCustomerMatch } from '$lib/api';
	import { haptic } from '$lib/utils/haptic';

	type Props = {
		open: boolean;
		/** What the box starts with: usually the customer's name on the order. */
		initialQuery?: string;
		/** The account already chosen, marked in the list. */
		currentId?: string | null;
		onPick: (m: ErpCustomerMatch) => void;
	};
	let { open = $bindable(), initialQuery = '', currentId = null, onPick }: Props = $props();

	let q = $state('');
	let rows = $state<ErpCustomerMatch[]>([]);
	let searching = $state(false);
	let error = $state<string | null>(null);
	let searched = $state('');
	let timer: ReturnType<typeof setTimeout> | null = null;
	let seq = 0;

	// Each opening starts from the order's name, already searched.
	let wasOpen = false;
	$effect(() => {
		if (open && !wasOpen) {
			q = initialQuery === 'عميل عام' ? '' : initialQuery.trim();
			rows = [];
			error = null;
			searched = '';
			if (q.length >= 2) run(q);
		}
		wasOpen = open;
	});

	function onInput() {
		if (timer) clearTimeout(timer);
		const term = q.trim();
		if (term.length < 2) {
			seq++;
			rows = [];
			error = null;
			searched = '';
			searching = false;
			return;
		}
		timer = setTimeout(() => run(term), 400);
	}

	async function run(term: string) {
		const mine = ++seq;
		searching = true;
		error = null;
		try {
			const res = await api.searchErpCustomers(term);
			if (mine !== seq) return;
			rows = res.data ?? [];
			searched = term;
		} catch (err) {
			if (mine !== seq) return;
			rows = [];
			error = (err as Error).message || 'تعذّر البحث في زبائن الـERP';
		} finally {
			if (mine === seq) searching = false;
		}
	}

	function pick(m: ErpCustomerMatch) {
		haptic(10);
		open = false;
		onPick(m);
	}
</script>

<Dialog bind:open>
	<DialogContent class="max-w-lg gap-3 p-4.5" dir="rtl">
		<DialogHeader>
			<DialogTitle class="flex items-center gap-2 text-base font-extrabold">
				<Receipt class="size-4.5 text-violet-600" /> حساب الزبون في الـERP
			</DialogTitle>
			<p class="text-right text-xs text-muted-foreground">ابحث بالاسم أو رمز الزبون (C/002488) أو رقم الهاتف</p>
		</DialogHeader>

		<div class="relative">
			<Search class="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
			<!-- svelte-ignore a11y_autofocus -->
			<Input
				bind:value={q}
				oninput={onInput}
				placeholder="اسم الزبون أو رمزه أو هاتفه"
				class="h-11 pr-9 text-sm"
				autofocus
			/>
			{#if searching}
				<Loader2 class="absolute top-1/2 left-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
			{/if}
		</div>

		<div class="max-h-[55vh] min-h-24 space-y-1.5 overflow-y-auto">
			{#if error}
				<p class="rounded-xl bg-red-500/10 px-3 py-2.5 text-center text-sm font-semibold text-red-700 dark:text-red-300">{error}</p>
			{:else if rows.length}
				{#each rows as m (m.id)}
					<button
						type="button"
						onclick={() => pick(m)}
						class="apple-press flex w-full items-center gap-2.5 rounded-xl border p-2.5 text-right text-sm transition-all {m.id === currentId
							? 'border-violet-500 bg-violet-500/10 ring-1 ring-violet-500'
							: 'border-border/60 bg-card/70 hover:bg-card'}"
					>
						<span class="min-w-0 flex-1">
							<span class="block truncate font-bold text-foreground">{m.name}</span>
							<span class="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
								{#if m.code}<span dir="ltr">{m.code}</span>{/if}
								{#if m.phone}<span dir="ltr">{m.phone}</span>{/if}
								{#if m.match.includes('code')}<span class="rounded-md bg-violet-500/15 px-1.5 font-bold text-violet-700 dark:text-violet-300">نفس الرمز</span>{/if}
								{#if m.match.includes('phone')}<span class="rounded-md bg-emerald-500/15 px-1.5 font-bold text-emerald-700 dark:text-emerald-300">نفس الرقم</span>{/if}
								{#if m.reseller}<span class="rounded-md bg-amber-500/15 px-1.5 font-bold text-amber-800 dark:text-amber-300">موزع: {m.reseller}</span>{/if}
								{#if m.sharedCode}<span class="rounded-md bg-red-500/12 px-1.5 font-bold text-red-700 dark:text-red-300">رمز مكرر</span>{/if}
							</span>
						</span>
						<span class="shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-bold {m.id === currentId ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300' : 'bg-violet-600 text-white'}">
							{m.id === currentId ? 'المختار' : 'اختيار'}
						</span>
					</button>
				{/each}
			{:else if searched && !searching}
				<p class="py-6 text-center text-sm text-muted-foreground">لا يوجد زبون في الـERP يطابق «{searched}»</p>
			{:else if !searching}
				<p class="py-6 text-center text-sm text-muted-foreground">اكتب حرفين على الأقل</p>
			{/if}
		</div>
	</DialogContent>
</Dialog>
