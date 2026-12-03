<script lang="ts">
	import { CircleHelp, Loader2, MapPin, Search, Sparkles, X } from '@lucide/svelte';
	import SmartPasteHelp, { type HelpReason } from '$lib/components/SmartPasteHelp.svelte';
	import { api, type CustomerHit } from '$lib/api';
	import { cn } from '$lib/utils';
	import { haptic } from '$lib/utils/haptic';
	import { formatStockRelative } from '$lib/utils/format';
	import { looksLikeOrderMessage } from '$lib/utils/smartPaste';

	/*
	 * «ابحث عن زبون» — one box for whatever the operator has: part of a name,
	 * the last digits of a number, a district, an old order or sticker number.
	 * Pasting a whole WhatsApp message into it fills the form instead of
	 * searching (smart paste); so does the paste button beside it.
	 */
	type Props = {
		onPick: (contactId: string) => void | Promise<void>;
		/** Returns whether anything was filled */
		onSmartPaste: (text: string) => Promise<boolean>;
	};
	let { onPick, onSmartPaste }: Props = $props();

	let q = $state('');
	let hits = $state<CustomerHit[]>([]);
	let loading = $state(false);
	let open = $state(false);
	let searched = $state('');
	let timer: ReturnType<typeof setTimeout> | null = null;
	// The how-to, opened by hand or whenever a smart paste came to nothing
	let helpOpen = $state(false);
	let helpReason = $state<HelpReason>(null);
	function showHelp(reason: HelpReason) {
		helpReason = reason;
		helpOpen = true;
	}
	// A slow answer to an old query must not replace a newer one
	let seq = 0;

	$effect(() => {
		const term = q.trim();
		if (timer) clearTimeout(timer);
		if (term.length < 2) {
			hits = [];
			loading = false;
			searched = '';
			return;
		}
		loading = true;
		timer = setTimeout(async () => {
			const mine = ++seq;
			try {
				const res = await api.searchCustomers(term);
				if (mine !== seq) return;
				hits = res.success ? (res.data ?? []) : [];
				searched = term;
				open = true;
			} catch {
				if (mine === seq) hits = [];
			} finally {
				if (mine === seq) loading = false;
			}
		}, 300);
	});

	async function pick(hit: CustomerHit) {
		haptic(8);
		open = false;
		q = '';
		hits = [];
		await onPick(hit.id);
	}

	async function smart(text: string) {
		haptic(12);
		open = false;
		q = '';
		if (!(await onSmartPaste(text))) showHelp('nothing');
	}

	function onpaste(e: ClipboardEvent) {
		const text = e.clipboardData?.getData('text') ?? '';
		// A message with a phone in it fills the form; anything else is a search
		if (looksLikeOrderMessage(text)) {
			e.preventDefault();
			void smart(text);
		}
	}

	async function pasteFromClipboard() {
		try {
			const text = await navigator.clipboard.readText();
			if (!text.trim()) {
				showHelp('empty');
				return;
			}
			await smart(text);
		} catch {
			// iOS / a denied permission: the help's own text box still takes a
			// long-press paste, so the operator finishes there
			showHelp('blocked');
		}
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && hits.length) {
			e.preventDefault();
			void pick(hits[0]);
		} else if (e.key === 'Escape') {
			open = false;
		}
	}

	const place = (h: CustomerHit) =>
		h.address ? [h.address.cityName, h.address.regionName].filter(Boolean).join(' — ') : '';
</script>

<div class="relative">
	<div class="flex items-center gap-2">
		<!-- RGB ring: a conic gradient spun by transform (compositor-only), seen
		     through a 1.5px gap; the soft glow under it comes up on focus -->
		<div class="rgb-field relative flex-1 rounded-xl">
			<div class="rgb-glow" aria-hidden="true"></div>
			<div class="rgb-ring" aria-hidden="true"><span></span></div>
			<div class="relative m-[1.5px]">
			<Search class="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
			<input
				id="magic-search"
				type="search"
				bind:value={q}
				{onpaste}
				{onkeydown}
				onfocus={() => (open = hits.length > 0 || searched !== '')}
				onblur={() => setTimeout(() => (open = false), 150)}
				autocomplete="off"
				enterkeyhint="search"
				placeholder="ابحث أو الصق رسالة…"
				class="h-[41px] w-full rounded-[10.5px] border-0 bg-background pr-9 pl-9 text-[15px] outline-none placeholder:text-[13px] placeholder:text-muted-foreground/80"
			/>
			{#if loading}
				<Loader2 class="absolute top-1/2 left-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
			{:else if q}
				<button
					type="button"
					class="absolute top-1/2 left-2 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-muted"
					onclick={() => {
						q = '';
						document.getElementById('magic-search')?.focus();
					}}
					aria-label="مسح البحث"
				>
					<X class="size-4" />
				</button>
			{/if}
		</div>
		</div>
		<button
			type="button"
			class="apple-press flex h-11 shrink-0 items-center gap-1 rounded-xl border border-primary/25 bg-primary/10 px-2.5 text-[13px] font-bold text-primary hover:bg-primary/15"
			onclick={pasteFromClipboard}
			aria-label="لصق ذكي لرسالة الزبون"
		>
			<Sparkles class="size-4" />
			<span>لصق ذكي</span>
		</button>
		<button
			type="button"
			class="apple-press -mx-1 flex h-11 w-8 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground"
			onclick={() => showHelp(null)}
			aria-label="كيف يعمل اللصق الذكي؟"
		>
			<CircleHelp class="size-5" />
		</button>
	</div>

	<SmartPasteHelp bind:open={helpOpen} bind:reason={helpReason} onFill={onSmartPaste} />

	{#if open && searched}
		<div
			class="absolute inset-x-0 top-[calc(100%+6px)] z-50 max-h-[60dvh] overflow-y-auto overscroll-contain rounded-2xl border border-black/10 bg-popover p-1.5 shadow-[0_12px_40px_rgba(0,0,0,0.18)] dark:border-white/12"
		>
			{#each hits as h (h.id)}
				<button
					type="button"
					class="apple-press flex w-full flex-col gap-0.5 rounded-xl px-3 py-2.5 text-start transition-colors hover:bg-muted/70"
					onmousedown={(e) => e.preventDefault()}
					onclick={() => pick(h)}
				>
					<span class="flex items-center justify-between gap-2">
						<span class="truncate text-[15px] font-extrabold text-foreground">{h.name}</span>
						<span class="shrink-0 text-xs text-muted-foreground tabular-nums" dir="ltr">{h.phones.join(' · ')}</span>
					</span>
					{#if place(h) || h.address?.fullAddress}
						<span class="flex items-start gap-1 text-xs text-muted-foreground">
							<MapPin class="mt-0.5 size-3 shrink-0" />
							<span class="line-clamp-1">
								<span class="font-semibold text-foreground/80">{place(h)}</span>{#if h.address?.fullAddress}{place(h) ? ' · ' : ''}{h.address.fullAddress}{/if}
							</span>
						</span>
					{/if}
					<span class={cn('text-[11px] font-semibold', h.orderCount ? 'text-primary' : 'text-muted-foreground')}>
						{h.orderCount ? `${h.orderCount} طلب · آخر طلب ${formatStockRelative(h.lastOrderAt)}` : 'لا طلبات سابقة'}
					</span>
				</button>
			{:else}
				<p class="px-3 py-4 text-center text-sm text-muted-foreground">
					لا يوجد زبون يطابق «{searched}»
				</p>
			{/each}
		</div>
	{/if}
</div>

<style>
	.rgb-ring,
	.rgb-glow {
		position: absolute;
		inset: 0;
		border-radius: inherit;
		pointer-events: none;
	}
	.rgb-ring {
		overflow: hidden;
	}
	.rgb-ring > span {
		position: absolute;
		top: 50%;
		left: 50%;
		width: max(300%, 900px);
		aspect-ratio: 1;
		translate: -50% -50%;
		background: conic-gradient(#ff3b6b, #ff9f1c, #ffe14d, #3ddc84, #22d3ee, #6366f1, #d946ef, #ff3b6b);
		animation: rgb-spin 4s linear infinite;
		will-change: transform;
	}
	.rgb-glow {
		inset: -2px;
		background: linear-gradient(90deg, #ff3b6b, #ffe14d, #3ddc84, #22d3ee, #6366f1, #d946ef);
		filter: blur(10px);
		opacity: 0;
		transition: opacity 0.3s ease;
	}
	/* Glow only while the field is in use: a blur is the costly part */
	.rgb-field:focus-within .rgb-glow {
		opacity: 0.55;
		animation: rgb-hue 4s linear infinite;
	}
	.rgb-field:focus-within .rgb-ring > span {
		animation-duration: 2s;
	}
	:global(.dark) .rgb-field:focus-within .rgb-glow {
		opacity: 0.7;
	}
	@keyframes rgb-spin {
		to {
			rotate: 360deg;
		}
	}
	@keyframes rgb-hue {
		to {
			filter: blur(10px) hue-rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.rgb-ring > span,
		.rgb-field:focus-within .rgb-glow {
			animation: none;
		}
	}
</style>
