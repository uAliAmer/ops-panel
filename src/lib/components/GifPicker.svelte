<script lang="ts">
	/**
	 * The chat's GIF picker: trending on open, search as you type, the operator's
	 * recent picks first. Picking ATTACHES the GIF to the composer rather than
	 * sending it — a GIF usually goes with a line of text, and the operator adds
	 * that (or just presses Enter) before anything leaves.
	 *
	 * Search goes through the backend (`/chat/gifs`), which holds the provider's
	 * key — Klipy, or GIPHY as the fallback.
	 * When the server has none, the picker says so instead of showing an empty
	 * grid that looks broken.
	 */
	import { api, type ChatGif } from '$lib/api';
	import { Loader2, Search, X } from '@lucide/svelte';
	import { cn } from '$lib/utils';
	import { floatPicker } from '$lib/utils/floatPicker';

	type Props = {
		onPick: (gif: ChatGif) => void;
		onClose: () => void;
		/** The composer it belongs to — the picker is placed against this box. */
		anchor: HTMLElement | null;
	};
	let { onPick, onClose, anchor }: Props = $props();

	let query = $state('');
	let gifs = $state<ChatGif[]>([]);
	let nextOffset = $state<number | null>(null);
	let loading = $state(false);
	let error = $state<string | null>(null);
	let enabled = $state(true);
	/** Named in the footer: each provider's terms ask for the attribution. */
	let provider = $state<'klipy' | 'giphy' | null>(null);
	let searchBox = $state<HTMLInputElement | null>(null);
	let root = $state<HTMLDivElement | null>(null);

	/**
	 * One-tap searches, in English meme-speak — the way the team actually looks
	 * for a reaction GIF, and what the GIF libraries are tagged in. Arabic still
	 * works typed into the box. Ordered roughly by how often a shop day needs
	 * them: thanks and ok first, the reactions after.
	 */
	const QUICK = [
		'thank you', 'ok', 'perfect', 'good morning', 'lol', 'breaking news',
		'yes', 'no', 'nope', 'omg', 'wait what', 'bruh', 'facepalm', 'shocked',
		'mind blown', 'this is fine', 'lets go', 'hurry up', 'waiting', 'on my way',
		'done', 'deal', 'money', 'boss', 'coffee', 'monday', 'tired', 'sleepy',
		'sorry', 'oops', 'confused', 'eye roll', 'sad', 'crying', 'angry',
		'clapping', 'dance', 'celebrate', 'thumbs up', 'high five', 'salute',
		'mic drop', 'same', 'hello', 'bye', 'good night'
	];

	/**
	 * A mouse wheel scrolls vertically, so on a desktop the chip row could not be
	 * reached past what fits. Turn the wheel sideways while over it.
	 */
	function wheelSideways(e: WheelEvent) {
		const el = e.currentTarget as HTMLElement;
		if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
		e.preventDefault();
		el.scrollBy({ left: e.deltaY });
	}

	// ── Recent picks, per browser. A convenience, so storage failing is fine. ──
	const RECENT_KEY = 'ops.chat.recentGifs';
	const RECENT_MAX = 12;
	function readRecent(): ChatGif[] {
		try {
			const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
			return Array.isArray(raw) ? raw.filter((g) => g && g.url && g.previewUrl).slice(0, RECENT_MAX) : [];
		} catch {
			return [];
		}
	}
	let recent = $state<ChatGif[]>(readRecent());
	function remember(g: ChatGif) {
		recent = [g, ...recent.filter((x) => x.id !== g.id)].slice(0, RECENT_MAX);
		try {
			localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
		} catch {
			/* private window or full storage — recents just do not stick */
		}
	}

	/** Bumped per load; an answer to an older query is dropped on arrival. */
	let seq = 0;
	async function load(q: string, offset = 0) {
		const mine = ++seq;
		loading = true;
		error = null;
		try {
			const res = await api.chatGifs(q, offset);
			if (mine !== seq) return;
			enabled = res.data?.enabled ?? false;
			provider = res.data?.provider ?? null;
			const page = res.data?.gifs ?? [];
			gifs = offset ? [...gifs, ...page.filter((g) => !gifs.some((x) => x.id === g.id))] : page;
			nextOffset = res.data?.nextOffset ?? null;
		} catch (err) {
			if (mine !== seq) return;
			error = (err as Error).message || 'تعذّر تحميل GIF';
		} finally {
			if (mine === seq) loading = false;
		}
	}

	// Debounced: a request per keystroke would burn the key's rate limit on
	// half-words nobody wanted results for.
	let timer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		const q = query.trim();
		clearTimeout(timer);
		timer = setTimeout(() => void load(q), q ? 350 : 0);
		return () => clearTimeout(timer);
	});

	function onScroll(e: Event) {
		const el = e.currentTarget as HTMLElement;
		if (loading || nextOffset === null) return;
		if (el.scrollHeight - el.scrollTop - el.clientHeight < 200) void load(query.trim(), nextOffset);
	}

	function pick(g: ChatGif) {
		remember(g);
		onPick(g);
	}

	// Focus the search once it is up; Escape and a click outside both close it.
	$effect(() => {
		requestAnimationFrame(() => searchBox?.focus());
		const onDown = (e: PointerEvent) => {
			const t = e.target as Element | null;
			if (root && t && !root.contains(t) && !t.closest('[data-gif-toggle]')) onClose();
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.stopPropagation();
				onClose();
			}
		};
		document.addEventListener('pointerdown', onDown, true);
		document.addEventListener('keydown', onKey, true);
		return () => {
			document.removeEventListener('pointerdown', onDown, true);
			document.removeEventListener('keydown', onKey, true);
		};
	});

	const showRecent = $derived(!query.trim() && recent.length > 0);
</script>

{#snippet tile(g: ChatGif)}
	<button
		type="button"
		class="bg-secondary/60 hover:ring-primary mb-1 block w-full break-inside-avoid overflow-hidden rounded-lg ring-2 ring-transparent transition-shadow focus-visible:ring-primary focus-visible:outline-none"
		style={g.width && g.height ? `aspect-ratio: ${g.width} / ${g.height}` : undefined}
		title={g.title}
		onclick={() => pick(g)}
	>
		<img src={g.previewUrl} alt={g.title || 'GIF'} loading="lazy" class="size-full object-cover" />
	</button>
{/snippet}

<div
	bind:this={root}
	use:floatPicker={anchor}
	dir="rtl"
	class="border-border/60 bg-popover text-popover-foreground pointer-events-auto fixed z-[300] flex flex-col overflow-hidden rounded-xl border shadow-[0_18px_50px_rgb(0_0_0/0.3)]"
	role="dialog"
	aria-label="اختيار GIF"
>
	<div class="border-border/50 flex items-center gap-2 border-b p-2">
		<div class="relative flex-1">
			<Search class="text-muted-foreground pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2" />
			<input
				bind:this={searchBox}
				bind:value={query}
				type="search"
				placeholder="ابحث عن GIF…"
				class="border-border/60 bg-background/60 h-8 w-full rounded-lg border pr-8 pl-2 text-xs font-semibold outline-none focus:ring-2 focus:ring-primary/30"
			/>
		</div>
		<button
			type="button"
			class="text-muted-foreground hover:text-foreground rounded-md p-1"
			aria-label="إغلاق"
			onclick={onClose}
		>
			<X class="size-4" />
		</button>
	</div>

	{#if enabled}
		<!-- LTR: the chips are English, and a sideways wheel then moves the way it
		     reads. Faded at both ends so the row says it goes on. -->
		<div
			dir="ltr"
			class="flex gap-1 overflow-x-auto overscroll-x-contain px-2 pt-2 pb-1 [mask-image:linear-gradient(to_right,transparent,black_12px,black_calc(100%-24px),transparent)] [scrollbar-width:none]"
			onwheel={wheelSideways}
		>
			{#each QUICK as w (w)}
				<button
					type="button"
					class={cn(
						'shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold transition-colors',
						query.trim() === w ? 'bg-primary text-primary-foreground' : 'bg-secondary/70 hover:bg-secondary'
					)}
					onclick={() => (query = query.trim() === w ? '' : w)}
				>
					{w}
				</button>
			{/each}
		</div>
	{/if}

	<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2" onscroll={onScroll}>
		{#if !enabled}
			<p class="text-muted-foreground px-4 py-10 text-center text-xs leading-relaxed font-semibold">
				GIF غير مفعّل بعد على الخادم.<br />يحتاج مفتاح KLIPY_API_KEY.
			</p>
		{:else if error && !gifs.length}
			<div class="text-muted-foreground flex flex-col items-center gap-2 py-10 text-xs font-semibold">
				<span>{error}</span>
				<button type="button" class="text-primary font-bold underline" onclick={() => load(query.trim())}>
					إعادة المحاولة
				</button>
			</div>
		{:else}
			{#if showRecent}
				<div class="text-muted-foreground mb-1 px-0.5 text-[10px] font-black">الأخيرة</div>
				<div class="mb-2 columns-3 gap-1">
					{#each recent.slice(0, 6) as g (g.id)}{@render tile(g)}{/each}
				</div>
				<div class="text-muted-foreground mb-1 px-0.5 text-[10px] font-black">الرائجة</div>
			{/if}
			{#if !gifs.length && !loading}
				<p class="text-muted-foreground py-10 text-center text-xs font-semibold">لا نتائج لـ «{query.trim()}»</p>
			{:else}
				<div class="columns-3 gap-1">
					{#each gifs as g (g.id)}{@render tile(g)}{/each}
				</div>
			{/if}
			{#if loading}
				<div class="text-muted-foreground flex justify-center py-3">
					<Loader2 class="size-4 animate-spin" />
				</div>
			{/if}
		{/if}
	</div>

	{#if provider}
		<!-- The provider's terms ask for the attribution wherever its results are shown. -->
		<div class="border-border/50 text-muted-foreground border-t px-2 py-1 text-left text-[9px] font-bold tracking-wide" dir="ltr">
			Powered by {provider === 'klipy' ? 'KLIPY' : 'GIPHY'}
		</div>
	{/if}
</div>
