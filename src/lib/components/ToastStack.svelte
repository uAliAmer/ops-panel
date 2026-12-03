<!--
  Toast stack — Bencho's block (bencho.dev, MIT per bencho.dev/licence),
  ported from React to Svelte 5. It is the tray for alerts that wait for a
  person (AlertTray mounts it; stores/alerts holds what is in it), not a
  replacement for svelte-sonner, which keeps every passing toast.

  What changed on the way, so the comments below still tell the truth:
  · The toasts are the caller's. Bencho's never ran out — a pool refilled the
    front — and here an empty tray is an empty tray: the stack draws what it
    is given, up to three, and nothing at all when there is nothing.
  · Framer Motion's spring is written out (see SPRING): the same stiffness,
    damping and mass, integrated in small steps on one rAF loop that parks
    itself when every toast is still. No new dependency for one block.
  · It is anchored at its BOTTOM edge, because it lives at the foot of the
    screen: the front toast stays where it is when the stack fans out, and
    the list opens upward. See place().
  · A toast that leaves keeps its place until it has gone, whoever removed
    it — the × here, or the caller (a success that clears itself).
-->
<script lang="ts" module>
	export type ToastKind = 'success' | 'info' | 'error' | 'warning';
	export type StackToast = {
		id: string;
		kind: ToastKind;
		title: string;
		body: string;
		/** The button's label; pressing it calls onAction. */
		action?: string;
		/** ops: the words open this, when there is somewhere to go. */
		href?: string;
	};
</script>

<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { CircleCheck, CircleX, Info, TriangleAlert, X } from '@lucide/svelte';

	/* ══ Toast stack ══════════════════════════════════════════
	   Three toasts, always: the newest in front, the two before it
	   tucked behind with a sliver of each showing above it, a step
	   smaller each and a barely-there grey (the reference's tones). Point at the stack and it
	   fans out into a list; move away and it gathers back up.

	   ── ONE SPRING, THREE PLACES ────────────────────────────
	   A toast's place is worked out from how far back it is and
	   whether the stack is open, and Framer springs it there. Opening,
	   closing, a toast leaving and the next arriving are all the same
	   move — every toast heading for its new place on the same spring,
	   a touch under critical so it settles with a hint of give.

	   ── HOVER IS THE WHOLE FRAME ────────────────────────────
	   The stack opens about its middle, so the front toast moves when
	   it opens. Hovering the toasts themselves would let the list slide
	   out from under the pointer and close again; the frame is the
	   list's own size, so hovering it is hovering the list. Pointer
	   over/out with a containment test rather than enter/leave, so the
	   wall's demonstration — which dispatches its own pointer events,
	   and leaves with no relatedTarget — opens and closes it too (the
	   tilt card's note has the long version).

	   ops: anchored at the bottom it no longer opens about its middle
	   — the front toast stays put and the rest rise — but the frame is
	   still the open list's size. Shut, it lets the page under its
	   empty part be clicked (pointer-events, below): a tray that sits
	   on a working screen all day cannot swallow the clicks above it.

	   ── IT NEVER RUNS OUT ───────────────────────────────────
	   Dismiss one and it slides away; a new one rises in at the front
	   from the pool, so there are always three. Retry on the failed
	   payment turns that toast into the payment going through, in
	   place.

	   ops: it runs out here — see the note at the top. Retry still
	   turns a toast into what happened next, in place: the caller
	   rewrites the same id. */

	type Props = {
		/** Front first. Past three, the rest wait their turn. */
		toasts: StackToast[];
		onDismiss: (id: string) => void;
		onAction?: (id: string) => void;
		peek?: number;
		gap?: number;
		corner?: number;
		width?: number;
	};
	let { toasts, onDismiss, onAction, peek = 14, gap = 10, corner = 20, width = 300 }: Props = $props();

	const ICON: Record<ToastKind, typeof CircleCheck> = {
		success: CircleCheck,
		info: Info,
		error: CircleX,
		warning: TriangleAlert
	};

	const H = 64;
	const SHOWN = 3;
	/* a touch under critical: it settles with a hint of give, no wobble */
	const SPRING = { type: 'spring', stiffness: 380, damping: 34, mass: 1 } as const;
	/* ops: the leave, as Framer had it — 0.22s on [0.4, 0, 1, 1] */
	const LEAVE_MS = 220;

	const reduce =
		typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

	let open = $state(false);
	let root = $state<HTMLDivElement | null>(null);

	/* ── who is on screen ─────────────────────────────────────
	   ops: the first three the caller has, plus any that were
	   removed and are still leaving, in the slot they left from —
	   so the ones behind wait for it to go before they move up, as
	   Bencho's did by holding the removal for the length of the
	   leave. */
	type Shown = { t: StackToast; out: boolean };
	let leaving = $state.raw<{ t: StackToast; k: number; at: number }[]>([]);
	let lastShown: StackToast[] = [];

	const shown = $derived.by<Shown[]>(() => {
		const live = toasts.slice(0, SHOWN).filter((t) => !leaving.some((l) => l.t.id === t.id));
		const list: Shown[] = live.map((t) => ({ t, out: false }));
		for (const l of [...leaving].sort((a, b) => a.k - b.k)) {
			list.splice(Math.min(l.k, list.length), 0, { t: l.t, out: true });
		}
		return list.slice(0, SHOWN + leaving.length);
	});

	/* a toast the caller dropped without the × (it cleared itself)
	   leaves the same way the × would have sent it */
	$effect(() => {
		const now = toasts.slice(0, SHOWN);
		untrack(() => {
			const gone = lastShown.filter(
				(t) => !toasts.some((x) => x.id === t.id) && !leaving.some((l) => l.t.id === t.id)
			);
			const before = lastShown;
			lastShown = now;
			for (const t of gone) startLeave(t, before.indexOf(t));
		});
	});

	function startLeave(t: StackToast, k: number) {
		leaving = [...leaving.filter((l) => l.t.id !== t.id), { t, k: Math.max(0, k), at: performance.now() }];
		kick();
		window.setTimeout(() => {
			leaving = leaving.filter((l) => l.t.id !== t.id);
			delete anim[t.id];
			kick();
		}, reduce ? 0 : LEAVE_MS);
	}

	/* the frame is the open list's size; both states sit in its middle
	   (ops: at its foot — see place()) */
	const count = $derived(Math.max(1, Math.min(SHOWN, shown.length)));
	const listH = $derived(count * H + (count - 1) * gap);
	const FH = $derived(listH);

	/* ops: `up` is how far a toast's bottom edge stands above the
	   frame's, where Bencho measured y down from the frame's top: a
	   tray at the foot of the screen grows upward, and counting from
	   the foot keeps a toast still when the frame changes height
	   under it (a second alert arriving, the last one leaving). */
	function place(k: number) {
		if (open) {
			/* the list: front at the bottom, the rest above it */
			return { up: k * (H + gap), scale: 1 };
		}
		/* the stack: front at the bottom, each one behind a peek higher
		   and a step smaller, hanging from its top edge */
		const d = Math.min(k, SHOWN - 1);
		return { up: d * peek, scale: 1 - d * 0.05 };
	}

	/* ── the spring, written out ───────────────────────────────
	   ops: Framer's, by its own numbers — F = −k·x − c·v on a mass
	   of 1 — stepped at 240Hz however the frames fall, so a busy
	   page slows the clock rather than changing the motion. */
	type Anim = { up: number; s: number; o: number; x: number; vu: number; vs: number; vo: number; vx: number };
	let anim: Record<string, Anim> = {};
	let view = $state.raw<Record<string, { up: number; s: number; o: number; x: number }>>({});
	let raf = 0;

	/* the leave's curve, [0.4, 0, 1, 1], solved for t */
	function easeIn(p: number) {
		const x1 = 0.4, x2 = 1;
		let t = p;
		for (let i = 0; i < 6; i++) {
			const x = 3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t - p;
			const dx = 3 * (1 - t) * (1 - t) * x1 + 6 * (1 - t) * t * (x2 - x1) + 3 * t * t * (1 - x2);
			if (Math.abs(dx) < 1e-6) break;
			t -= x / dx;
		}
		t = Math.min(1, Math.max(0, t));
		/* y1 = 0, y2 = 1 */
		return 3 * (1 - t) * t * t + t * t * t;
	}

	function targets() {
		const out: Record<string, { up: number; s: number; o: number; x: number; leave?: number }> = {};
		shown.forEach(({ t, out: isOut }, k) => {
			const p = place(k);
			const l = isOut ? leaving.find((x) => x.t.id === t.id) : undefined;
			out[t.id] = { up: p.up, s: p.scale, o: isOut ? 0 : 1, x: isOut ? -60 : 0, leave: l?.at };
		});
		return out;
	}

	function kick() {
		if (reduce) {
			const tg = targets();
			anim = {};
			for (const [id, v] of Object.entries(tg)) anim[id] = { up: v.up, s: v.s, o: v.o, x: v.x, vu: 0, vs: 0, vo: 0, vx: 0 };
			publish();
			return;
		}
		if (!raf) {
			let prev = 0;
			const tick = (now: number) => {
				const dt = prev ? Math.min((now - prev) / 1000, 1 / 20) : 1 / 60;
				prev = now;
				const tg = targets();
				let moving = false;
				for (const [id, g] of Object.entries(tg)) {
					let a = anim[id];
					if (!a) {
						/* a new one rises in from below the front (ops: or,
						   further back, fades up where it stands) */
						const k = shown.findIndex((s) => s.t.id === id);
						a = anim[id] =
							k === 0
								? { up: place(0).up - 24, s: 1, o: 0, x: 0, vu: 0, vs: 0, vo: 0, vx: 0 }
								: { up: g.up, s: g.s, o: 0, x: 0, vu: 0, vs: 0, vo: 0, vx: 0 };
					}
					const { stiffness: K, damping: C, mass: M } = SPRING;
					let left = dt;
					while (left > 0) {
						const h = Math.min(left, 1 / 240);
						left -= h;
						a.vu += ((-K * (a.up - g.up) - C * a.vu) / M) * h;
						a.up += a.vu * h;
						a.vs += ((-K * (a.s - g.s) - C * a.vs) / M) * h;
						a.s += a.vs * h;
						if (g.leave === undefined) {
							a.vo += ((-K * (a.o - g.o) - C * a.vo) / M) * h;
							a.o += a.vo * h;
							a.vx += ((-K * (a.x - g.x) - C * a.vx) / M) * h;
							a.x += a.vx * h;
						}
					}
					if (g.leave !== undefined) {
						const p = Math.min(1, (now - g.leave) / LEAVE_MS);
						const e = easeIn(p);
						a.o = 1 - e;
						a.x = g.x * e;
						if (p < 1) moving = true;
					}
					if (
						Math.abs(a.up - g.up) > 0.1 || Math.abs(a.vu) > 0.5 ||
						Math.abs(a.s - g.s) > 0.001 || Math.abs(a.vs) > 0.01 ||
						Math.abs(a.o - g.o) > 0.005 || Math.abs(a.x - g.x) > 0.1
					) {
						moving = true;
					} else if (g.leave === undefined) {
						Object.assign(a, { up: g.up, s: g.s, o: g.o, x: g.x, vu: 0, vs: 0, vo: 0, vx: 0 });
					}
				}
				for (const id of Object.keys(anim)) if (!tg[id]) delete anim[id];
				publish();
				raf = moving ? requestAnimationFrame(tick) : 0;
			};
			raf = requestAnimationFrame(tick);
		}
	}

	function publish() {
		const v: Record<string, { up: number; s: number; o: number; x: number }> = {};
		for (const [id, a] of Object.entries(anim)) v[id] = { up: a.up, s: a.s, o: a.o, x: a.x };
		view = v;
	}

	/* every change of place — open, shut, one in, one out — is a
	   kick of the same loop */
	$effect(() => {
		void open;
		void shown;
		kick();
	});

	onDestroy(() => cancelAnimationFrame(raf));

	function dismiss(t: StackToast) {
		if (leaving.some((l) => l.t.id === t.id)) return;
		startLeave(t, shown.findIndex((s) => s.t.id === t.id));
		onDismiss(t.id);
	}

	/* shut again once the last one has gone, or an empty frame
	   would stay open for the next alert to arrive into */
	$effect(() => {
		if (!shown.length) open = false;
	});

	const style = (id: string) => {
		const v = view[id];
		if (!v) return `height: ${H}px; opacity: 0`;
		return `height: ${H}px; transform: translate(${v.x.toFixed(2)}px, ${(-v.up).toFixed(2)}px) scale(${v.s.toFixed(4)}); opacity: ${v.o.toFixed(3)}`;
	};
</script>

{#if shown.length}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		bind:this={root}
		class="tst"
		role="region"
		aria-label="تنبيهات"
		aria-live="polite"
		data-stroke="on"
		data-open={open || undefined}
		style="width: {width}px; height: {FH}px; --tst-r: {corner}px"
		onpointerover={() => (open = true)}
		onpointerout={(e) => {
			const to = e.relatedTarget as Node | null;
			if (!to || !root?.contains(to)) open = false;
		}}
		onfocusin={() => (open = true)}
		onfocusout={(e) => {
			if (!root?.contains(e.relatedTarget as Node | null)) open = false;
		}}
	>
		{#each shown as { t, out: isOut }, k (t.id)}
			{@const Icon = ICON[t.kind]}
			{@const front = k === 0 && !isOut}
			<div
				class="tst-toast"
				data-kind={t.kind}
				data-front={front || undefined}
				style="{style(t.id)}; z-index: {SHOWN + 1 - k}"
				aria-hidden={!open && !front ? true : undefined}
			>
				<span class="tst-icon"><Icon size={18} strokeWidth={2} aria-hidden="true" /></span>
				{#if t.href}
					<a class="tst-text" href={t.href} tabindex={open || front ? 0 : -1}>
						<b>{t.title}</b>
						<span>{t.body}</span>
					</a>
				{:else}
					<span class="tst-text">
						<b>{t.title}</b>
						<span>{t.body}</span>
					</span>
				{/if}
				{#if t.action}
					<button
						type="button"
						class="tst-act"
						tabindex={open || front ? 0 : -1}
						onclick={() => onAction?.(t.id)}
					>
						{t.action}
					</button>
				{/if}
				<button
					type="button"
					class="tst-x"
					aria-label="إغلاق {t.title}"
					tabindex={open || front ? 0 : -1}
					onclick={() => dismiss(t)}
				>
					<X size={16} strokeWidth={2} aria-hidden="true" />
				</button>
			</div>
		{/each}
	</div>
{/if}

<style>
	/* ── Bencho's tokens, in this panel's words ─────────────────
	   Mapped on the block's own root, onto the tokens app.css
	   already uses for the same jobs — a toast here is drawn the
	   way svelte-sonner's are (components/ui/sonner):

	     --fill-slab  --popover: the surface a toast is drawn in
	     --fill-on    --popover-foreground: the words on it
	     --ink        --foreground
	     --font-ui    --font-sans: Rubik, the panel's UI face
	     --pane-edge  --border
	     --signal     --ring: the focus ring
	     --tst-r      the component's own, set from `corner` on
	                  the root (AlertTray passes the panel's 2xl
	                  radius) — not a theme token at all */
	.tst {
		--fill-slab: var(--popover);
		--fill-on: var(--popover-foreground);
		--ink: var(--foreground);
		--font-ui: var(--font-sans);
		--pane-edge: var(--border);
		--signal: var(--ring);
	}

	/* ══ Toast stack (lab/ToastStack.tsx) ══════════════════════════
	   Three toasts stacked, fanning into a list on hover. Tones are the
	   reference's: the front one white, the tucked ones a barely-there
	   2% grey — both the same, so they read as paper behind paper rather
	   than a darkening ramp. Where the reference separates them with a
	   soft shadow, this uses a faint hairline (no drop shadows on the
	   bench). Status icons are their own solid colours, never faded. */
	.tst {
		position: relative;
		font-family: var(--font-ui);
		color: var(--fill-on, var(--ink));
		--tst-mute: color-mix(in srgb, var(--fill-on, #17181a) 52%, var(--fill-slab, #ffffff));
		--tst-wash: color-mix(in srgb, var(--fill-on, #17181a) 6%, var(--fill-slab, #ffffff));
	}

	/* ops: shut, only the toasts take the pointer; open, the whole
	   frame does, so the list stays open across the gaps in it */
	.tst {
		pointer-events: none;
	}
	.tst[data-open],
	.tst-toast {
		pointer-events: auto;
	}

	.tst-toast {
		position: absolute;
		left: 0;
		/* ops: hung from the frame's foot — see place() */
		bottom: 0;
		width: 100%;
		box-sizing: border-box;
		display: flex;
		align-items: center;
		gap: 12px;
		/* ops: logical, because the words are Arabic — the status icon
		   leads on the right, and the × closes the row on the left */
		padding-block: 0;
		padding-inline: 16px 12px;
		border-radius: var(--tst-r);
		background: var(--fill-slab, #ffffff);
		transform-origin: 50% 0;
		transition: background-color 220ms ease, box-shadow 220ms ease;
		will-change: transform, opacity;
	}

	/* tucked: the same near-white for both, and a faint edge so each
	   sliver has a line to read by */
	.tst:not([data-open]) .tst-toast:not([data-front]) {
		background: color-mix(in srgb, var(--fill-on, #17181a) 6%, var(--fill-slab, #ffffff));
		box-shadow: 0 0 0 1px color-mix(in srgb, var(--fill-on, #17181a) 6%, transparent);
	}

	[data-stroke='on'] .tst-toast {
		box-shadow: 0 0 0 1px var(--pane-edge);
	}

	/* ops: the bench is a grey card with nothing moving behind it;
	   this tray floats over a working screen, so the front toast
	   wears the lift every other floating surface in the panel has
	   (sonner's toasts, the popovers) as well as its hairline */
	[data-stroke='on'] .tst-toast[data-front],
	.tst[data-open] .tst-toast {
		box-shadow:
			0 0 0 1px var(--pane-edge),
			0 10px 28px -12px rgb(0 0 0 / 0.35);
	}

	/* only the front one is read while stacked; the rest are slivers */
	.tst-toast > * {
		transition: opacity 220ms ease;
	}

	.tst:not([data-open]) .tst-toast:not([data-front]) > * {
		opacity: 0;
	}

	.tst-icon {
		flex: none;
		display: grid;
		place-items: center;
	}

	.tst-toast[data-kind='success'] .tst-icon {
		color: #1f9d55;
	}

	.tst-toast[data-kind='error'] .tst-icon {
		color: #e5484d;
	}

	.tst-toast[data-kind='warning'] .tst-icon {
		color: #e09a12;
	}

	.tst-toast[data-kind='info'] .tst-icon {
		color: var(--tst-mute);
	}

	.tst-text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.tst-text b {
		font-size: 14px;
		font-weight: 500;
		line-height: 18px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		letter-spacing: -0.01em;
	}

	.tst-text span {
		font-size: 13px;
		line-height: 17px;
		color: var(--tst-mute);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		letter-spacing: 0em;
	}

	/* ops: Rubik at Bencho's 500 is thin for Arabic on a phone —
	   the panel sets its whole scale one step heavier (app-fonts) —
	   so the title takes the panel's semibold */
	.tst-text b {
		font-weight: var(--font-weight-semibold, 700);
	}

	/* ops: a toast that opens its order is a link that does not
	   look like one — the words are the same words */
	a.tst-text {
		color: inherit;
		text-decoration: none;
		border-radius: 6px;
	}
	a.tst-text:hover b {
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.tst-act {
		flex: none;
		height: 28px;
		padding: 0 12px;
		border: 0;
		border-radius: 999px;
		background: var(--tst-wash);
		color: inherit;
		font: inherit;
		font-size: 13px;
		font-weight: 500;
		cursor: pointer;
		transition: scale 160ms cubic-bezier(0.22, 1, 0.36, 1);
		letter-spacing: 0em;
	}

	.tst-act:active {
		scale: 0.96;
	}

	.tst-x {
		flex: none;
		width: 28px;
		height: 28px;
		display: grid;
		place-items: center;
		border: 0;
		border-radius: 999px;
		background: none;
		color: var(--tst-mute);
		cursor: pointer;
		transition: background-color 160ms ease, color 160ms ease;
	}

	.tst-x:hover {
		background: var(--tst-wash);
		color: var(--fill-on, var(--ink));
	}

	.tst-act:focus-visible,
	.tst-x:focus-visible,
	a.tst-text:focus-visible {
		outline: none;
		box-shadow: 0 0 0 2px var(--signal, #2231dd);
	}
</style>
