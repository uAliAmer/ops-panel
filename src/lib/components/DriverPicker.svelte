<script lang="ts">
	// Choose one of our own drivers — the same picker wherever an order is handed
	// to one: at packing, in the edit panel, and when an Alwaseet order is moved
	// to a driver. A driver missing from it is never a dead end: it adds one, and
	// edits any.
	//
	// Two views of one directory. The honeycomb (MagneticSelect, Bencho's magnetic
	// select) seats the seven drivers with the most orders in the last 30 days —
	// they took 21 of 23 own-driver orders when it was built — each disc carrying
	// a name, the chosen one swelling into the driver's face and shoving the rest
	// aside. «كل المندوبين» opens the cards: everyone, with phone and the cash they
	// hold, an edit pencil on each and the card that adds one. A pick there is a
	// find, so it drops back to the honeycomb, where the driver just found takes a
	// seat and swells into it.
	//
	// The host loads `drivers` (it knows which ones belong); the picker keeps the
	// list current as drivers are added, edited or retired from inside it.
	import { fade, fly } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { ArrowRight, Check, Pencil, Plus, Users } from '@lucide/svelte';
	import type { LocalDriver } from '$lib/api';
	import { cn } from '$lib/utils';
	import { haptic } from '$lib/utils/haptic';
	import { driverAvatar } from '$lib/utils/driverAvatar';
	import { lowSpecDevice } from '$lib/utils/device';
	import { MediaQuery } from 'svelte/reactivity';
	import DriverFormDialog from './DriverFormDialog.svelte';
	import MagneticSelect from './MagneticSelect.svelte';

	type Props = {
		drivers: LocalDriver[];
		selected: string | null;
		/** Card-grid container classes — columns and scroll height suit the host. */
		class?: string;
	};
	let { drivers = $bindable(), selected = $bindable(), class: klass = '' }: Props = $props();

	const SEATS = 7;
	// Below three the honeycomb has nothing to arrange; the cards say it better.
	const honey = $derived(drivers.length >= 3);
	let cardsOpen = $state(false);
	// Set when the cards close on a pick, so the honeycomb springs into the
	// answer instead of being drawn with it already made.
	let arrive = $state(false);
	const quiet =
		lowSpecDevice ||
		(typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
	const viewIn = { duration: quiet ? 0 : 160 };
	// A disc big enough for «عبدالرحمن» at a desk, and a little smaller on a
	// phone, where the honeycomb and the money tiles share one column.
	const wide = new MediaQuery('(min-width: 1024px)');

	let formOpen = $state(false);
	let editing = $state<LocalDriver | null>(null);
	// Third-party images on a shop's network — fall back to a badge if one fails.
	let brokenAvatars = $state(new Set<string>());

	function openAdd() {
		editing = null;
		formOpen = true;
	}

	function openEdit(d: LocalDriver) {
		editing = d;
		formOpen = true;
	}

	function pick(id: string) {
		selected = id;
		haptic(8);
		if (cardsOpen && honey) {
			arrive = true;
			cardsOpen = false;
		}
	}

	function onSaved(d: LocalDriver) {
		if (drivers.some((x) => x.id === d.id)) {
			drivers = drivers.map((x) => (x.id === d.id ? { ...x, ...d } : x));
		} else {
			// Newest last, as the directory orders them.
			drivers = [...drivers, d];
			// Added from a picker means "this one" — select it.
			selected = d.id;
			if (cardsOpen && honey) {
				arrive = true;
				cardsOpen = false;
			}
		}
	}

	function onRetired(id: string) {
		drivers = drivers.filter((x) => x.id !== id);
		if (selected === id) selected = null;
	}

	// Who sits: the seven with the most orders in 30 days, the latest last use
	// breaking a tie. Where they sit: the directory's own order, oldest first, so
	// a seat changes hands only when the seven do. Ranked seats would reshuffle
	// the honeycomb whenever a count moved, and a hand that had learned where
	// قاسم is would be wrong the next morning.
	const ranked = $derived(
		drivers
			.map((d, i) => ({ d, i }))
			.sort(
				(a, b) =>
					(b.d.recent ?? 0) - (a.d.recent ?? 0) ||
					(Date.parse(b.d.lastUsedAt ?? '') || 0) - (Date.parse(a.d.lastUsedAt ?? '') || 0) ||
					a.i - b.i
			)
			.map((x) => x.d)
	);
	// A driver chosen from outside the seven — in the cards, or the one an
	// order already has — takes the seventh-ranked seat, and keeps it while the
	// picker is open: a disc whose name changed under the cursor would be worse
	// than a seven that is, for a minute, not quite the busiest seven.
	let guest: string | null = null;
	const seats = $derived.by(() => {
		const top = ranked.slice(0, SEATS);
		const order = new Map(drivers.map((d, i) => [d.id, i]));
		const seated = [...top].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
		const outside = (id: string | null) =>
			!!id && !top.some((d) => d.id === id) && order.has(id);
		if (outside(selected)) guest = selected;
		const out = top[top.length - 1];
		// The one the guest stood up, chosen in the cards, gets the seat back.
		if (top.length >= SEATS && selected === out.id) guest = null;
		const g = outside(guest) ? drivers.find((d) => d.id === guest) : null;
		if (!g || top.length < SEATS) return seated;
		return seated.map((d) => (d.id === out.id ? g : d));
	});

	// What a disc says: the first name, unless another driver shares it — then
	// the rest of the name, which is what they are called by anyway
	// (مصطفى نينو → نينو, محمد ابو شجاع → ابو شجاع).
	const firstCount = $derived.by(() => {
		const m = new Map<string, number>();
		for (const d of drivers) {
			const f = d.name.trim().split(/\s+/)[0] ?? '';
			m.set(f, (m.get(f) ?? 0) + 1);
		}
		return m;
	});
	function shortName(name: string): string {
		const w = name.trim().split(/\s+/).filter(Boolean);
		if (w.length > 1 && (firstCount.get(w[0]) ?? 0) > 1) return w.slice(1).join(' ');
		return w[0] ?? name;
	}

	const options = $derived(
		seats.map((d) => ({
			id: d.id,
			label: shortName(d.name),
			name: d.name,
			image: driverAvatar(d.name, d.id)
		}))
	);
	const chosen = $derived(drivers.find((d) => d.id === selected) ?? null);
</script>

{#if honey && !cardsOpen}
	<div class="flex flex-wrap items-center justify-center gap-x-8 gap-y-1" in:fade={viewIn}>
		<MagneticSelect {options} bind:selected chip={wide.current ? 62 : 54} {arrive} label="المندوب" onPick={() => haptic(8)} />

		<div class="flex min-w-48 flex-1 flex-col items-center gap-3 text-center lg:max-w-64 lg:items-start lg:text-start">
			<!-- Who it is: one line that follows the honeycomb, so a pick is read
			     back in full — the whole name, the number, the cash they hold. -->
			<div class="grid min-h-16 w-full items-center">
				{#key chosen?.id ?? ''}
					<div class="col-start-1 row-start-1 min-w-0" in:fly={{ y: quiet ? 0 : 8, duration: quiet ? 0 : 220, easing: cubicOut }}>
						{#if chosen}
							<div class="flex items-center justify-center gap-1.5 lg:justify-start">
								<span class="truncate text-base font-extrabold lg:text-lg">{chosen.name}</span>
								<button
									type="button"
									onclick={() => openEdit(chosen)}
									aria-label="تعديل {chosen.name}"
									title="تعديل المندوب"
									class="text-muted-foreground hover:text-foreground hover:bg-muted flex size-7 shrink-0 items-center justify-center rounded-full transition-colors"
								>
									<Pencil class="size-3.5" />
								</button>
							</div>
							<div class="mt-0.5 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 lg:justify-start">
								{#if chosen.phone}
									<span class="text-muted-foreground text-xs tabular-nums" dir="ltr">{chosen.phone}</span>
								{/if}
								{#if chosen.outstanding}
									<span class="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 tabular-nums dark:text-amber-400">
										بذمته {chosen.outstanding.toLocaleString('en-US')}
									</span>
								{/if}
							</div>
						{:else}
							<p class="text-sm font-bold">اضغط على اسم المندوب</p>
							<p class="text-muted-foreground mt-0.5 text-[11px]">هنا الأكثر توصيلاً آخر 30 يوماً</p>
						{/if}
					</div>
				{/key}
			</div>

			<div class="flex flex-wrap items-center justify-center gap-1.5 lg:justify-start">
				<button
					type="button"
					onclick={() => (cardsOpen = true)}
					class="bg-card hover:bg-muted flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors"
				>
					<Users class="size-3.5" />
					كل المندوبين
					<span class="text-muted-foreground tabular-nums">{drivers.length}</span>
				</button>
				<button
					type="button"
					onclick={openAdd}
					class="border-primary/40 text-primary hover:bg-primary/10 flex h-8 items-center gap-1 rounded-full border border-dashed px-3 text-xs font-bold transition-colors"
				>
					<Plus class="size-3.5" />
					مندوب جديد
				</button>
			</div>
		</div>
	</div>
{:else}
	<div in:fade={viewIn}>
		{#if honey}
			<button
				type="button"
				onclick={() => {
					arrive = !!selected;
					cardsOpen = false;
				}}
				class="text-muted-foreground hover:text-foreground mb-2 flex items-center gap-1 text-xs font-bold transition-colors"
			>
				<ArrowRight class="size-3.5" />
				الأكثر توصيلاً
			</button>
		{/if}
		<div class={cn('grid grid-cols-3 gap-2 overflow-y-auto pe-0.5', klass)}>
			{#each drivers as d (d.id)}
				{@const active = selected === d.id}
				<div class="group relative">
					<button
						type="button"
						onclick={() => pick(d.id)}
						aria-pressed={active}
						class={cn(
							'flex w-full flex-col items-center gap-1.5 rounded-2xl border-2 p-2.5 text-center transition-all active:scale-[0.97] lg:p-3',
							active ? 'border-primary bg-primary/10' : 'border-border bg-card hover:bg-muted'
						)}
					>
						{#if active}
							<div class="bg-primary absolute end-1.5 top-1.5 flex size-5 items-center justify-center rounded-full text-white shadow-sm lg:size-6">
								<Check class="size-3 lg:size-3.5" />
							</div>
						{/if}
						{#if brokenAvatars.has(d.id)}
							<span
								class={cn(
									'flex size-12 items-center justify-center rounded-full bg-cyan-600 text-xl text-white ring-2 lg:size-16 dark:bg-cyan-500',
									active ? 'ring-primary' : 'ring-border'
								)}>🏍️</span
							>
						{:else}
							<img
								src={driverAvatar(d.name, d.id)}
								alt=""
								loading="lazy"
								onerror={() => (brokenAvatars = new Set([...brokenAvatars, d.id]))}
								class={cn('bg-muted size-12 rounded-full ring-2 lg:size-16', active ? 'ring-primary' : 'ring-border')}
							/>
						{/if}
						<div class="w-full min-w-0">
							<div class="truncate text-xs font-bold lg:text-sm">{d.name}</div>
							{#if d.phone}
								<div class="text-muted-foreground truncate text-[10px] tabular-nums lg:text-xs" dir="ltr">{d.phone}</div>
							{/if}
						</div>
						{#if d.outstanding}
							<span class="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-700 tabular-nums lg:text-[10px] dark:text-amber-400">
								بذمته {d.outstanding.toLocaleString('en-US')}
							</span>
						{/if}
					</button>
					<!-- Edit: always visible on touch, on hover for pointer devices. -->
					<button
						type="button"
						onclick={() => openEdit(d)}
						aria-label="تعديل {d.name}"
						title="تعديل المندوب"
						class="bg-card text-muted-foreground hover:text-foreground absolute start-1.5 top-1.5 flex size-6 items-center justify-center rounded-full border shadow-sm transition-opacity lg:size-7 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100"
					>
						<Pencil class="size-3 lg:size-3.5" />
					</button>
				</div>
			{/each}
			<button
				type="button"
				onclick={openAdd}
				class="border-primary/40 text-primary hover:bg-primary/10 flex min-h-28 flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed p-2.5 text-center transition-colors lg:p-3"
			>
				<div class="border-primary/40 flex size-12 items-center justify-center rounded-full border-2 border-dashed lg:size-16">
					<Plus class="size-6 lg:size-7" />
				</div>
				<span class="text-xs font-bold lg:text-sm">مندوب جديد</span>
			</button>
		</div>
	</div>
{/if}

<DriverFormDialog bind:open={formOpen} driver={editing} addLabel="حفظ واختيار" {onSaved} {onRetired} />
