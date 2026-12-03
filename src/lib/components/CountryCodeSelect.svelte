<script lang="ts">
	import { Check, ChevronDown, Search } from '@lucide/svelte';
	import { Sheet, SheetContent, SheetTitle } from '$lib/components/ui/sheet';
	import CountryFlag from '$lib/components/CountryFlag.svelte';
	import { cn } from '$lib/utils';
	import { haptic } from '$lib/utils/haptic';
	import { PHONE_COUNTRIES } from '$lib/utils/phone';
	import { exampleNational } from '$lib/utils/phoneCountry';

	type Props = { value: string; id: string; class?: string };
	let { value = $bindable(), id, class: className }: Props = $props();

	let open = $state(false);
	let query = $state('');

	const current = $derived(PHONE_COUNTRIES.find((c) => c.dial === value) ?? PHONE_COUNTRIES[0]);

	// Matches the Arabic name, or the code with or without its +
	const shown = $derived.by(() => {
		const q = query.trim().replace(/^\+/, '');
		if (!q) return PHONE_COUNTRIES;
		return PHONE_COUNTRIES.filter((c) => c.name.includes(q) || c.dial.startsWith(q));
	});

	function pick(dial: string) {
		haptic();
		value = dial;
		open = false;
		// Back to the number: picking a country is never the last step
		setTimeout(() => document.getElementById(id.replace(/-cc$/, ''))?.focus(), 250);
	}

	$effect(() => {
		if (!open) query = '';
	});

	/*
	 * Sit on top of the keyboard, not under it. The sheet is fixed to the bottom
	 * of the LAYOUT viewport, which the phone keyboard covers without shrinking —
	 * so typing a search (one result, a short sheet) left the answer hidden
	 * behind the keys. visualViewport is what is actually on screen: lift the
	 * sheet by whatever the keyboard takes, and cap its height to what is left.
	 * Same approach as ChatChip's drawer.
	 */
	let lift = $state(0);
	let room = $state<number | null>(null);
	$effect(() => {
		if (!open || typeof window === 'undefined') return;
		const vv = window.visualViewport;
		if (!vv) return; // older browsers keep the plain bottom sheet
		const sync = () => {
			lift = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
			room = vv.height;
		};
		sync();
		vv.addEventListener('resize', sync);
		vv.addEventListener('scroll', sync);
		return () => {
			vv.removeEventListener('resize', sync);
			vv.removeEventListener('scroll', sync);
			lift = 0;
			room = null;
		};
	});
</script>

<button
	{id}
	type="button"
	class={cn(
		'apple-press flex h-11 shrink-0 items-center gap-1.5 rounded-md border border-input bg-background px-2.5 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
		className
	)}
	dir="ltr"
	aria-label="رمز الدولة: {current.name}"
	onclick={() => (open = true)}
>
	<CountryFlag iso={current.iso} class="w-[22px]" />
	<span class="tabular-nums">+{current.dial}</span>
	<ChevronDown class="size-3.5 text-muted-foreground" />
</button>

<Sheet bind:open>
	<SheetContent
		side="bottom"
		class="max-h-[80dvh] gap-0 rounded-t-3xl p-0 sm:mx-auto sm:max-w-md"
		style="bottom: {lift}px;{room ? ` max-height: ${Math.round(room * 0.85)}px;` : ''}"
	>
		<div class="space-y-3 border-b border-border/60 p-4 pb-3">
			<div class="mx-auto h-1 w-10 rounded-full bg-muted-foreground/25"></div>
			<SheetTitle class="text-center text-base">رمز الدولة</SheetTitle>
			<div class="relative">
				<Search class="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
				<input
					type="search"
					bind:value={query}
					placeholder="ابحث بالاسم أو الرمز"
					class="h-10 w-full rounded-xl border border-input bg-background pr-9 pl-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
				/>
			</div>
		</div>
		<ul class="min-h-0 overflow-y-auto overscroll-contain p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
			{#each shown as c (c.dial)}
				<li>
					<button
						type="button"
						class={cn(
							'apple-press flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start text-[15px] transition-colors hover:bg-muted/70',
							c.dial === value && 'bg-primary/8 font-semibold'
						)}
						onclick={() => pick(c.dial)}
					>
						<CountryFlag iso={c.iso} class="w-7" />
						<span class="flex min-w-0 flex-1 flex-col">
							<span>{c.name}</span>
							<span class="text-xs text-muted-foreground tabular-nums" dir="ltr" style="text-align: end">{exampleNational(c.iso)}</span>
						</span>
						<span class="text-muted-foreground tabular-nums" dir="ltr">+{c.dial}</span>
						<Check class={cn('size-4 text-primary', c.dial !== value && 'invisible')} />
					</button>
				</li>
			{:else}
				<li class="px-3 py-6 text-center text-sm text-muted-foreground">
					لا توجد نتيجة — اكتب الرقم مع ‎+‎ ورمز دولته مباشرةً
				</li>
			{/each}
		</ul>
	</SheetContent>
</Sheet>
