<script lang="ts">
	/**
	 * The handover popover — order assignment (docs/ORDER_ASSIGNMENT_PLAN.md).
	 * One for the whole app, mounted in the layout; `handover.open(order, anchor)`
	 * shows it at an order's face. Sizes, springs and words come from the
	 * prototype the owner settled on (docs/prototypes/order-assignment.html).
	 *
	 * «خذه لي» on top (absent when it is mine), then a row per branch with mine
	 * first: the label sends the order to that branch's turn, a face to that
	 * person. Hovering a face floats its name up and fills the line underneath
	 * with where they are and what they hold. A click picks and the line underneath
	 * asks «تحويل إلى …؟»; «تأكيد» commits — the face flies to the order — and the
	 * reason is offered for a moment afterwards. Nothing moves on one click.
	 */
	import { Pause } from '@lucide/svelte';
	import { handover, anchorBox } from '$lib/stores/handover.svelte';
	import { team } from '$lib/stores/team.svelte';
	import { auth } from '$lib/stores/auth.svelte';
	import { profile } from '$lib/stores/profile.svelte';
	import { faceOf } from '$lib/utils/avatar.svelte';
	import { assignAge, holdsText, REASONS } from '$lib/utils/assign';
	import type { TeamMember } from '$lib/api';

	const cur = $derived(handover.current);
	const pending = $derived(handover.pending);
	const me = $derived(auth.user);
	const holderId = $derived(cur?.order.assignment?.to?.id ?? null);
	const myBranch = $derived(team.me?.branch ?? me?.alwaseetAccount ?? 'main');

	/** A row per branch that has someone in it, mine first. */
	const rows = $derived.by(() => {
		const keys = [...new Set(team.people.map((p) => p.branch))];
		keys.sort((a, b) => (a === myBranch ? -1 : b === myBranch ? 1 : 0));
		let i = 0;
		return keys.map((key) => ({
			key,
			short: team.branchShort(key),
			people: team.inBranch(key).map((p) => ({ p, i: i++ }))
		}));
	});

	let el = $state<HTMLDivElement | null>(null);
	let pos = $state({ left: -9999, top: -9999, ox: 0, oy: 0 });
	let hovered = $state<TeamMember | null>(null);
	let otherOpen = $state(false);
	let otherText = $state('');
	let bar = $state<HTMLDivElement | null>(null);
	let drain: Animation | null = null;

	// Fresh state for every opening.
	$effect(() => {
		void cur?.order.id;
		hovered = null;
		otherOpen = false;
		otherText = '';
	});

	/** Below the face, reaching back into the card; above it when there is no room. */
	function place() {
		if (!cur || !el) return;
		const r = anchorBox(cur.anchor);
		const w = el.offsetWidth;
		const h = el.offsetHeight;
		const rtl = getComputedStyle(el).direction === 'rtl';
		let left = rtl ? r.left + r.width / 2 - w + 40 : r.left + r.width / 2 - 40;
		left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
		let top = r.top + r.height + 10;
		if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 10);
		pos = { left, top, ox: r.left + r.width / 2 - left, oy: r.top + r.height / 2 - top };
	}

	$effect(() => {
		if (!cur || !el) return;
		void rows.length;
		void cur.phase;
		place();
	});

	// Anything that changes its size (the info line wrapping, the reason step,
	// the team arriving) places it again, so it never outgrows the screen.
	$effect(() => {
		if (!cur || !el) return;
		const ro = new ResizeObserver(() => place());
		ro.observe(el);
		return () => ro.disconnect();
	});

	// Focus moves in once per opening — the holder, else «خذه لي», else the first
	// face, for the keyboard — and not again when the reason step begins.
	let focusedFor: string | null = null;
	$effect(() => {
		const id = cur?.order.id ?? null;
		if (!id) {
			focusedFor = null;
			return;
		}
		if (!el || !rows.length || focusedFor === id) return;
		focusedFor = id;
		const first =
			el.querySelector<HTMLElement>('.pf.now') ?? el.querySelector<HTMLElement>('.take') ?? el.querySelector<HTMLElement>('.pf');
		first?.focus({ preventScroll: true });
	});

	// Away from it, Escape, scrolling or resizing closes it.
	$effect(() => {
		if (!cur) return;
		const anchor = cur.anchor;
		const down = (e: PointerEvent) => {
			const t = e.target as Node;
			if (el?.contains(t) || anchor.contains(t)) return;
			handover.close();
		};
		const key = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			// A pending pick is undone first; a second Escape closes.
			if (handover.pending) handover.cancel();
			else handover.close();
		};
		const away = (e: Event) => {
			if (el && e.target instanceof Node && el.contains(e.target)) return;
			handover.close();
		};
		document.addEventListener('pointerdown', down, true);
		window.addEventListener('keydown', key);
		window.addEventListener('scroll', away, true);
		window.addEventListener('resize', away);
		return () => {
			document.removeEventListener('pointerdown', down, true);
			window.removeEventListener('keydown', key);
			window.removeEventListener('scroll', away, true);
			window.removeEventListener('resize', away);
		};
	});

	// The reason is offered for 3.2s over a draining hairline; a pointer on the
	// popover holds it, and «أخرى…» keeps it open until Enter or Escape.
	$effect(() => {
		if (cur?.phase !== 'reason' || otherOpen || !bar) return;
		drain = bar.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], {
			duration: 3200,
			easing: 'linear',
			fill: 'forwards'
		});
		drain.onfinish = () => handover.close();
		return () => {
			drain?.cancel();
			drain = null;
		};
	});

	function give(p: TeamMember, e: MouseEvent) {
		const btn = e.currentTarget as HTMLElement;
		if (p.id === holderId) {
			btn.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(3px)' }, { transform: 'none' }], { duration: 240 });
			return;
		}
		handover.arm({ person: p }, btn.querySelector('img'));
	}

	function take(e: MouseEvent) {
		handover.arm({ take: true }, (e.currentTarget as HTMLElement).querySelector('img'));
	}

	function toBranch(key: string) {
		handover.arm({ branch: key }, null);
	}

	// The question takes the focus, so Enter confirms and Escape cancels.
	let confirmBtn = $state<HTMLButtonElement | null>(null);
	$effect(() => {
		if (pending && confirmBtn) confirmBtn.focus({ preventScroll: true });
	});

	function openOther() {
		otherOpen = true;
		drain?.cancel();
		queueMicrotask(() => el?.querySelector<HTMLInputElement>('#hp-reason')?.focus());
	}

	/** Arrows walk the faces: along a row, and between rows at the same place. */
	function onKey(e: KeyboardEvent) {
		const f = (e.target as HTMLElement).closest<HTMLElement>('.pf');
		if (!f || !el || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
		e.preventDefault();
		const grid = [...el.querySelectorAll<HTMLElement>('.faces')].map((r) => [...r.querySelectorAll<HTMLElement>('.pf')]);
		const ri = grid.findIndex((r) => r.includes(f));
		const ci = grid[ri].indexOf(f);
		const rtl = getComputedStyle(el).direction === 'rtl';
		const step = (e.key === 'ArrowLeft') === rtl ? 1 : -1;
		let next: HTMLElement | undefined;
		if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') next = grid[ri][Math.max(0, Math.min(ci + step, grid[ri].length - 1))];
		else {
			const r = grid[Math.max(0, Math.min(ri + (e.key === 'ArrowDown' ? 1 : -1), grid.length - 1))];
			next = r[Math.min(ci, r.length - 1)];
		}
		next?.focus();
	}

	function status(p: TeamMember): string {
		if (p.paused) return 'موقوف عن التوزيع';
		if (p.on) return 'متصل الآن';
		return p.lastActiveAt ? `آخر نشاط ${assignAge(p.lastActiveAt)}` : 'غير متصل';
	}
</script>

{#if cur}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		bind:this={el}
		class="hp"
		role="dialog"
		aria-label="تحويل الطلب"
		tabindex="-1"
		style="left:{pos.left}px; top:{pos.top}px; --ox:{pos.ox}px; --oy:{pos.oy}px"
		onpointerenter={() => drain?.pause()}
		onpointerleave={() => drain?.playState === 'paused' && drain.play()}
		onkeydown={onKey}
	>
		{#if holderId !== me?.id}
			<button type="button" class="take" class:armed={pending?.key === 'take'} onclick={take}>
				<img src={faceOf(team.me ?? me)} alt="" class="face" />
				<span>خذه لي</span>
				<span class="hint">{team.branchShort(myBranch)}</span>
			</button>
			<div class="sep"></div>
		{/if}

		{#each rows as row (row.key)}
			<div class="row">
				<button type="button" class="label" class:armed={pending?.key === `b:${row.key}`} title="إلى {row.short}، والدور يختار الشخص" onclick={() => toBranch(row.key)}>{row.short}</button>
				<div class="faces">
					{#each row.people as { p, i } (p.id)}
						<button
							type="button"
							class="pf"
							class:now={p.id === holderId}
							class:paused={p.paused}
							class:armed={pending?.key === `p:${p.id}`}
							data-hp-face={p.id}
							style="--i:{i}"
							aria-label="{p.name}{p.id === holderId ? ' (الحالي)' : ''}"
							onpointerenter={() => (hovered = p)}
							onfocus={() => (hovered = p)}
							onclick={(e) => give(p, e)}
						>
							<img src={faceOf(p)} alt="" class="face" />
							<span class="name" aria-hidden="true">{p.id === me?.id ? `${p.name} · أنت` : p.name}</span>
							{#if p.paused}
								<span class="pz"><Pause class="size-2" strokeWidth={3} /></span>
							{:else if p.on}
								<span class="on"></span>
							{/if}
						</button>
					{/each}
				</div>
			</div>
		{:else}
			<p class="loading">جاري تحميل الفريق…</p>
		{/each}

		<div class="info" aria-live="polite">
			{#if pending}
				<div class="ask">
					<b>{pending.label}</b>
					<div class="ask-btns">
						<button type="button" class="ask-yes glass" bind:this={confirmBtn} onclick={() => handover.confirm()}>تأكيد</button>
						<button type="button" class="ask-no" onclick={() => handover.cancel()}>إلغاء</button>
					</div>
				</div>
			{:else if cur.phase === 'reason'}
				<div class="reason">
					<div class="rhead"><b>السبب؟</b><span>اختياري</span></div>
					{#if otherOpen}
						<input
							id="hp-reason"
							class="rinput"
							maxlength="80"
							placeholder="اكتب السبب ثم Enter"
							bind:value={otherText}
							onkeydown={(e) => {
								if (e.key === 'Enter') void handover.reason(otherText);
							}}
						/>
					{:else}
						<div class="chips">
							{#each REASONS as r (r)}
								<button type="button" class="chip glass" onclick={() => void handover.reason(r)}>{r}</button>
							{/each}
							<button type="button" class="chip glass" onclick={openOther}>أخرى…</button>
						</div>
						<div class="drain" bind:this={bar}></div>
					{/if}
				</div>
			{:else if hovered}
				<span class="who"><b>{hovered.id === me?.id ? 'أنت' : hovered.name}</b></span>
				<span>·</span>
				{#if hovered.on && !hovered.paused}<span class="dot"></span>{/if}
				<span>{status(hovered)}</span>
				<span>·</span>
				<span>{holdsText(hovered.open, hovered.id === me?.id)}</span>
				{#if !hovered.rotation}<span>· خارج التوزيع</span>{/if}
				<button
					type="button"
					class="profile"
					onclick={() => {
						const p = hovered;
						handover.close();
						if (p) profile.show(p.id, p.name);
					}}>الملف</button
				>
			{:else if cur.order.assignment?.to}
				<span>عند <b>{cur.order.assignment.to.name}</b> · {assignAge(cur.order.assignment.at)}</span>
			{:else}
				<span>اختر شخصاً، أو فرعاً ليختار الدور</span>
			{/if}
		</div>
	</div>
{/if}

<style>
	.hp {
		position: fixed;
		z-index: 70;
		width: max-content;
		min-width: 268px;
		max-width: min(360px, calc(100vw - 16px));
		padding: 6px;
		border-radius: 20px;
		/* Glass, but not so clear that the card underneath reads through it. */
		background: rgb(255 255 255 / 0.9);
		border: 1px solid rgb(0 0 0 / 0.08);
		box-shadow:
			0 1px 3px rgb(0 0 0 / 0.04),
			0 8px 24px -4px rgb(0 0 0 / 0.06),
			inset 0 1px 0 0 rgb(255 255 255 / 0.95),
			0 18px 44px -14px rgb(0 0 0 / 0.3);
		-webkit-backdrop-filter: blur(24px) saturate(190%);
		backdrop-filter: blur(24px) saturate(190%);
		transform-origin: var(--ox) var(--oy);
		animation: hp-open 300ms cubic-bezier(0.34, 1.36, 0.64, 1) both;
		outline: none;
	}
	:global(.dark) .hp {
		background: rgb(24 24 28 / 0.9);
		border-color: rgb(255 255 255 / 0.12);
		box-shadow:
			0 2px 10px rgb(0 0 0 / 0.5),
			0 14px 36px -8px rgb(0 0 0 / 0.65),
			inset 0 1px 0 0 rgb(255 255 255 / 0.12);
	}
	@keyframes hp-open {
		from {
			opacity: 0;
			transform: scale(0.82);
			filter: blur(5px);
		}
	}

	.take {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		padding: 7px 10px;
		border-radius: 14px;
		font-size: 14px;
		font-weight: 700;
		text-align: start;
		transition: background-color 150ms ease;
	}
	.take:hover,
	.take:focus-visible {
		background: color-mix(in oklch, var(--foreground) 5%, transparent);
	}
	.take .face {
		width: 26px;
		height: 26px;
	}
	.take .hint {
		margin-inline-start: auto;
		font-size: 12px;
		font-weight: 500;
		color: var(--muted-foreground);
	}
	.sep {
		height: 1px;
		margin: 4px 10px;
		background: color-mix(in oklch, var(--foreground) 7%, transparent);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 5px 8px;
	}
	.label {
		flex: none;
		width: 54px;
		padding: 4px 2px;
		border-radius: 8px;
		text-align: start;
		font-size: 12.5px;
		font-weight: 600;
		color: var(--muted-foreground);
		transition: color 150ms ease;
	}
	.label:hover,
	.label:focus-visible {
		color: var(--foreground);
	}
	.faces {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.pf {
		position: relative;
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		border-radius: 9999px;
		transition: transform 240ms cubic-bezier(0.34, 1.36, 0.64, 1);
		animation: hp-face 360ms cubic-bezier(0.34, 1.36, 0.64, 1) backwards;
		animation-delay: calc(var(--i, 0) * 28ms + 40ms);
	}
	@keyframes hp-face {
		from {
			opacity: 0;
			transform: scale(0.55);
		}
	}
	.pf:hover,
	.pf:focus-visible {
		transform: translateY(-3px) scale(1.07);
	}
	.face {
		display: block;
		width: 34px;
		height: 34px;
		border-radius: 9999px;
		object-fit: cover;
		transition:
			opacity 200ms ease,
			filter 200ms ease,
			box-shadow 250ms ease;
	}
	.pf.now .face {
		box-shadow:
			0 0 0 2px var(--card),
			0 0 0 3.5px var(--foreground);
	}
	.pf.paused .face {
		filter: grayscale(1);
		opacity: 0.45;
	}
	.on {
		position: absolute;
		inset-inline-end: 3px;
		bottom: 3px;
		width: 9px;
		height: 9px;
		border-radius: 9999px;
		background: #10b981;
		box-shadow: 0 0 0 2px var(--card);
	}
	.pz {
		position: absolute;
		inset-inline-end: 2px;
		bottom: 2px;
		display: grid;
		place-items: center;
		width: 15px;
		height: 15px;
		border-radius: 9999px;
		background: var(--foreground);
		color: var(--card);
		box-shadow: 0 0 0 2px var(--card);
	}
	/* the name floats up out of its face, the way the Dock labels an icon */
	.name {
		position: absolute;
		bottom: calc(100% + 5px);
		left: 50%;
		z-index: 3;
		padding: 3px 9px;
		border-radius: 9px;
		white-space: nowrap;
		pointer-events: none;
		font-size: 12px;
		font-weight: 700;
		color: var(--foreground);
		background: var(--popover);
		border: 1px solid color-mix(in oklch, var(--foreground) 9%, transparent);
		box-shadow: 0 6px 16px -8px rgb(0 0 0 / 0.3);
		opacity: 0;
		transform: translate(-50%, 5px) scale(0.88);
		transform-origin: 50% 100%;
		transition:
			opacity 140ms ease,
			transform 240ms cubic-bezier(0.34, 1.36, 0.64, 1);
	}
	.pf:hover .name,
	.pf:focus-visible .name {
		opacity: 1;
		transform: translate(-50%, 0) scale(1);
	}
	.loading {
		padding: 14px 10px;
		font-size: 12.5px;
		color: var(--muted-foreground);
	}
	.info {
		/* The faces set the popover's width; this line wraps inside it. A hovered
		   face's status is long, and letting it widen the popover after place()
		   ran pushed the popover off the screen's edge. */
		width: 0;
		min-width: 100%;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 5px;
		min-height: 36px;
		margin-top: 2px;
		padding: 6px 10px 4px;
		border-top: 1px solid color-mix(in oklch, var(--foreground) 7%, transparent);
		font-size: 12.5px;
		color: var(--muted-foreground);
	}
	.info b {
		color: var(--foreground);
		font-weight: 700;
	}
	.dot {
		width: 7px;
		height: 7px;
		border-radius: 9999px;
		background: #10b981;
	}
	.profile {
		margin-inline-start: auto;
		padding: 2px 6px;
		border-radius: 6px;
		font-size: 12px;
		font-weight: 600;
		color: var(--foreground);
		opacity: 0.75;
	}
	.profile:hover {
		opacity: 1;
		background: color-mix(in oklch, var(--foreground) 5%, transparent);
	}
	/* The picked target, waiting for «تأكيد». */
	.take.armed,
	.label.armed {
		background: color-mix(in oklch, var(--foreground) 8%, transparent);
		color: var(--foreground);
	}
	.pf.armed .face {
		box-shadow:
			0 0 0 2px var(--card),
			0 0 0 3.5px #10b981;
	}
	.pf.armed {
		transform: translateY(-3px) scale(1.07);
	}
	.ask {
		display: flex;
		flex-direction: column;
		gap: 8px;
		width: 100%;
		animation: hp-up 220ms cubic-bezier(0.22, 1, 0.36, 1) both;
	}
	.ask-btns {
		display: flex;
		gap: 6px;
	}
	.ask-yes {
		height: 30px;
		padding: 0 16px;
		border-radius: 9999px;
		font-size: 13px;
		font-weight: 700;
		color: #fff;
		background-color: #10b981;
	}
	.ask-no {
		height: 30px;
		padding: 0 12px;
		border-radius: 9999px;
		font-size: 13px;
		font-weight: 600;
		color: var(--muted-foreground);
	}
	.ask-no:hover {
		color: var(--foreground);
		background: color-mix(in oklch, var(--foreground) 5%, transparent);
	}
	.reason {
		display: flex;
		flex-direction: column;
		gap: 8px;
		width: 100%;
		animation: hp-up 220ms cubic-bezier(0.22, 1, 0.36, 1) both;
	}
	@keyframes hp-up {
		from {
			opacity: 0;
			transform: translateY(4px);
		}
	}
	.rhead {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chip {
		height: 28px;
		padding: 0 11px;
		border-radius: 9999px;
		font-size: 12.5px;
		font-weight: 600;
		color: var(--foreground);
	}
	.rinput {
		height: 30px;
		width: 100%;
		padding: 0 10px;
		border-radius: 10px;
		border: 1px solid color-mix(in oklch, var(--foreground) 12%, transparent);
		background: var(--card);
		font-size: 13px;
	}
	.drain {
		height: 2px;
		border-radius: 2px;
		background: color-mix(in oklch, var(--foreground) 22%, transparent);
		transform-origin: right;
	}
	@media (prefers-reduced-motion: reduce) {
		.hp,
		.pf,
		.ask,
		.reason {
			animation: none;
		}
	}
</style>
