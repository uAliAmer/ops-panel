<script lang="ts" module>
	/* Bencho's Action node (bencho.dev, MIT — bencho.dev/licence),
	   ported from React to Svelte. The notes are Bencho's and say why
	   each number is what it is; the ones marked «ops:» are this
	   panel's, where the port had to differ.

	   ops: what came across is the FAN, not the card. Bencho's block
	   is a node card with its controls folded into the corner, and its
	   own note says the controls are the component and the card is
	   only what they fold into. Here the card is an order
	   (OrderCard.svelte), passed in as children; this component wraps
	   it, watches the pointer, and opens the fan from its corner. */

	import type { Component } from 'svelte';

	export type FanAction = {
		id: string;
		/** Arabic, shown as the button's label on hover and read by screen readers */
		label: string;
		icon: Component<any>;
		onSelect: () => void;
		/** ops: a class for the glyph's colour — WhatsApp is green everywhere else
		 *  in the panel, and a grey one here would be the odd one out */
		tone?: string;
	};

	/* ── inlined from lab/spring ──────────────────────── */
	/* ── one spring, for everything that settles ───────────────
	   Frames, not milliseconds. `dt` is expressed in sixtieths of
	   a second and the damping is RAISED to it rather than
	   multiplied by it, so a dropped frame decays the same amount
	   of energy as the two frames it replaced. Multiplying is the
	   version that makes a spring behave differently on a busy
	   page, which is the hardest kind of bug to see.

	   The loop parks itself the moment the value has settled.
	   CLAUDE.md is not complimentary about the one permanent
	   requestAnimationFrame already on this bench and there is no
	   case for five more.

	   ops: Bencho runs four useSpring hooks, one loop each. A hook
	   has to be constructed whether it is drawn or not; Svelte has no
	   such rule, so the four values share ONE loop here, which parks
	   when all four rest. A list of forty orders is forty of these,
	   and only the one under the pointer ever runs. */

	/* The pair is chosen by DAMPING RATIO and then written back
	   as stiffness and decay, because the ratio is the thing a
	   person is actually setting and the two numbers on their own
	   do not say what they add up to.

	     zeta = -ln(d) / (2 * sqrt(k))

	     0   → zeta ~0.85, heavy, arrives without a ring
	     50  → zeta ~0.41, near where Humidity and Brightness sit
	     100 → zeta ~0.20, lively, two visible rebounds

	   Both ends shippable, which is the constraint that fixed the
	   numbers rather than taste. */
	const springOf = (tune: number) => ({
		/* stiffness: how hard it is pulled toward the target */
		k: 0.08 + (tune / 100) * 0.16,
		/* decay, per frame: how much of the velocity survives */
		d: 0.62 + (tune / 100) * 0.2
	});

	/* Read once, the way the wheel and the pill nav do. A
	   preference, not a live input. */
	const stillness = () =>
		typeof window !== 'undefined' &&
		!!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

	const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

	/* the button and half of it. Everything else that has a size
	   is measured off this one — the spacing, the hiding place,
	   the air the block keeps — so the buttons grow by changing
	   this number and nothing else. */
	const DOT = 36;
	const R = DOT / 2;

	/* centre to centre along the path. A real distance rather
	   than an angle, which is the point of laying these out by
	   arc length: twelve pixels of air between two buttons is
	   twelve pixels whatever the corner is doing. */
	const SPACING = DOT + 12;

	/* ── they ride the card's OWN corner, offset ───────────────
	   The path is the card's outline pushed out by a constant
	   distance: straight along the top edge, round the corner on
	   an arc concentric with it, straight down the right edge.
	   Buttons are placed by how far along that path they are.

	   An offset path is the card's own shape: every point on it is
	   exactly `gap` from the nearest card surface, corner or edge,
	   at every radius. A circle struck from one point only looked
	   right at the one corner radius it was tuned against, and a
	   wide fan put its end buttons THROUGH the card's top edge.

	   `s` is arc length measured from where the corner arc meets
	   the top edge, so the corner occupies 0..len and anything
	   outside that has run onto a straight. Returns the point and
	   the direction out of the card there.

	   ops: these are Bencho's coordinates — +x is OUT of the card
	   sideways — and the component mirrors them onto the screen at
	   the end. The panel is RTL, so the corner a card's actions
	   belong to is its top-LEFT: the far end from the name, where
	   Bencho's top-right is in a left-to-right page. */
	function ride(s: number, corner: number, off: number) {
		/* the offset arc is concentric with the card's, so its
		   radius is the card's plus the offset — and floored just
		   above zero for a square card */
		const arc = Math.max(0.001, corner + off);
		const len = (arc * Math.PI) / 2;
		if (s <= 0) {
			/* along the top edge, going inward */
			return { x: -corner + s, y: -off, nx: 0, ny: -1 };
		}
		if (s >= len) {
			/* down the outer edge */
			return { x: off, y: corner + (s - len), nx: 1, ny: 0 };
		}
		const th = Math.PI / 2 - s / arc;
		return {
			x: -corner + arc * Math.cos(th),
			y: corner - arc * Math.sin(th),
			nx: Math.cos(th),
			ny: -Math.sin(th)
		};
	}

	/* ── where they hide, and it has to be PROVABLY inside ─────
	   A point on the card's diagonal, far enough in that a whole
	   button fits behind the card with nothing showing past the
	   corner.

	     · corner >= R + 2, and the corner's own centre is the
	       answer. It is `corner` from both edges and `corner`
	       from the arc, so a button there is at least R inside
	       everything, with two pixels to spare. At exactly R the
	       button is tangent to the boundary, which draws a
	       hairline of it.

	     · below that, and there is no room near the corner at
	       all — the arc has eaten it. So go past the corner's
	       disc entirely and stop where both edges are clear.

	   Nobody ever sees the position; what they see is that
	   nothing shows when the fan is shut. */
	const hideAt = (corner: number) =>
		corner >= R + 2
			? corner * Math.SQRT2
			: Math.max(R * Math.SQRT2 + 2, corner * Math.SQRT2 + corner + 2);

	/* ── Reach is the air between the card and the fan ─────────
	   20 to 40 on Bencho's scale, which is 11px of gap to 16 —
	   tighter and the buttons foul the corner, wider and they stop
	   reading as attached to the card. NOT a pixel count: the scale
	   a value was judged on is part of the value. */
	const gapPx = (reach: number) => 6 + (clamp(reach, 20, 40) / 100) * 24;

	/* the beat between one button and the next, at the top of the
	   range. 90ms is about as long as a cascade can be before the
	   last one reads as late rather than as following. */
	const BEAT = 90;

	/* ops: the fan does not open on the card. Bencho's card stands alone
	   and opens on contact; ours is one of forty in a column, and opening on
	   contact rippled a fan out of every card the mouse crossed on its way
	   down the list. It opens from a TRIGGER inside the card — an element
	   marked `data-fan-trigger` (the order card's approve button, or its «⋯»)
	   — after the pointer rests on it this long. Once out, the whole card and
	   the fan hold it open; leaving both closes it after LEAVE_GRACE. An
	   element marked `data-fan-toggle` also opens it on a click, and on a
	   touch screen closes it again — a finger has no hover. */
	const HOVER_INTENT = 110;
	const LEAVE_GRACE = 160;
	/* ops: a phone has no hover, so a long press opens the fan, and the
	   tap that ends it does not also open the order. 10px of drift is a
	   scroll, not a press. */
	const LONG_PRESS = 420;
	const DRIFT = 10;

	/* ops: the fan is drawn in a layer of its own, fixed to the page,
	   because the order list is an overflow-y scroller with 12px of
	   padding and the fan stands ~50px off the card: inside the list it
	   was cut off at the column's edge. This is the half-size of that
	   layer's box, comfortably past the furthest button and its label. */
	const BOX = 150;

	/** ops: Bencho's card sat over the fan (z-index), which is what hid the
	 *  folded buttons. A layer above the page has no card to hide behind,
	 *  so it is CLIPPED to everything outside the card's corner instead —
	 *  above the top edge and past the outer edge, with the rounded corner
	 *  cut out — and a button travelling out of the corner appears exactly
	 *  where it would have come out from under the card. Bencho coords. */
	function outsideCard(corner: number) {
		const pts: Array<[number, number]> = [
			[-BOX, -BOX],
			[BOX, -BOX],
			[BOX, BOX],
			[0, BOX],
			[0, corner]
		];
		const steps = 10;
		for (let i = 1; i < steps; i++) {
			const th = (i / steps) * (Math.PI / 2);
			pts.push([-corner + corner * Math.cos(th), corner - corner * Math.sin(th)]);
		}
		pts.push([-corner, 0], [-BOX, 0]);
		return pts;
	}
</script>

<script lang="ts">
	import { onDestroy, type Snippet } from 'svelte';
	import { haptic } from '$lib/utils/haptic';

	type Props = {
		/** 2..4 are drawn; more are ignored, fewer than 2 draws nothing */
		actions: FanAction[];
		/** the card's own corner, in px. The buttons keep theirs. */
		corner?: number;
		/** the air between the card and the buttons, 20..40 */
		reach?: number;
		/** the spring, 0..100 — see springOf */
		bounce?: number;
		/** how far apart the buttons open, 0..100 */
		stagger?: number;
		class?: string;
		children: Snippet;
	};
	let {
		actions,
		corner = 16,
		reach = 25,
		bounce = 20,
		stagger = 55,
		class: klass = '',
		children
	}: Props = $props();

	const still = stillness();
	const shown = $derived(actions.slice(0, 4));
	const n = $derived(shown.length);
	const c = $derived(clamp(corner, 0, 32));
	const off = $derived(gapPx(reach) + R);

	let wrap = $state<HTMLDivElement | null>(null);
	let fanEl = $state<HTMLDivElement | null>(null);

	/* ── open, and then open PER BUTTON ─────────────────────
	   `on` is the pointer. `lit` is what each spring is aiming
	   at, which is the same thing a moment later — and the
	   moment is the stagger. Kept as four flags rather than as
	   a count, so the reverse fold is the same mechanism read
	   backwards rather than a second one. */
	let on = $state(false);
	const lit = [false, false, false, false];
	let at = $state([0, 0, 0, 0]);
	const vel = [0, 0, 0, 0];
	let timers: ReturnType<typeof setTimeout>[] = [];

	/* the layer exists only while something of it can be seen */
	const alive = $derived(on || at.some((v) => v !== 0));

	let raf = 0;
	let prev = 0;
	function step(t: number) {
		const dt = prev ? clamp((t - prev) / 16.67, 0, 2.5) : 1;
		prev = t;
		const { k, d } = springOf(bounce);
		const next = at.slice();
		let moving = false;
		for (let i = 0; i < 4; i++) {
			const target = lit[i] ? 100 : 0;
			vel[i] += (target - next[i]) * k * dt;
			vel[i] *= Math.pow(d, dt);
			next[i] += vel[i] * dt;
			if (Math.abs(target - next[i]) < 0.02 && Math.abs(vel[i]) < 0.02) {
				next[i] = target;
				vel[i] = 0;
			} else moving = true;
		}
		at = next;
		raf = moving ? requestAnimationFrame(step) : 0;
	}
	function kick() {
		if (raf) return;
		prev = 0;
		raf = requestAnimationFrame(step);
	}

	function setOn(v: boolean) {
		if (v && n < 2) return;
		if (v) measure();
		on = v;
		timers.forEach(clearTimeout);
		timers = [];
		const gap = still ? 0 : (clamp(stagger, 0, 100) / 100) * BEAT;
		for (let i = 0; i < 4; i += 1) {
			/* opening runs first to last; closing runs last to
			   first, so the fan folds back into the corner in the
			   order it came out of it */
			const place = v ? i : n - 1 - i;
			const wait = gap * place;
			const set = () => {
				if (lit[i] === v) return;
				lit[i] = v;
				if (still) {
					at[i] = v ? 100 : 0;
					vel[i] = 0;
				} else kick();
			};
			if (wait <= 0) set();
			else timers.push(setTimeout(set, wait));
		}
	}

	/* ── where the corner is on the page ──────────────────────
	   ops: the fan's layer is fixed, so it is told where the card's
	   corner is now, and again on every scroll while it is out — it
	   rides along with the card rather than closing under the wheel. */
	let ax = $state(0);
	let ay = $state(0);
	let sx = $state(-1);
	/* ops: Bencho's fan goes round the corner and down the outer edge.
	   On a phone the card's outer edge is 12px from the glass, and a
	   button out there is half off the screen, so when there is no room
	   beside the card the whole fan lines up along its top edge instead. */
	let edge = $state(false);
	/* ops: and on a phone the card under the header has no room ABOVE it
	   either — the fixed header sits there, over the fan. So a fan lined up
	   on an edge takes whichever of the card's top or bottom edge faces more
	   of the screen: `sy` is -1 when it hangs off the bottom corner, which
	   mirrors every y below exactly as `sx` mirrors every x. */
	let sy = $state(1);
	function measure() {
		if (!wrap) return;
		const r = wrap.getBoundingClientRect();
		const rtl = getComputedStyle(wrap).direction === 'rtl';
		sx = rtl ? -1 : 1;
		ax = rtl ? r.left : r.right;
		const room = rtl ? r.left : window.innerWidth - r.right;
		edge = room < off + R + 6;
		sy = edge && r.top + r.height / 2 < window.innerHeight / 2 ? -1 : 1;
		ay = sy > 0 ? r.top : r.bottom;
	}

	$effect(() => {
		if (!alive) return;
		let frame = 0;
		const follow = () => {
			if (frame) return;
			frame = requestAnimationFrame(() => {
				frame = 0;
				measure();
			});
		};
		window.addEventListener('scroll', follow, { capture: true, passive: true });
		window.addEventListener('resize', follow);
		return () => {
			window.removeEventListener('scroll', follow, { capture: true });
			window.removeEventListener('resize', follow);
			if (frame) cancelAnimationFrame(frame);
		};
	});

	/* ── where each button ends up ──────────────────────────
	   The path is offset from the card by the gap PLUS a
	   button's own half, so the gap is measured from the card
	   to the button's edge rather than to its middle.

	   Centred on the corner's midpoint and spread by arc
	   length, so the fan is symmetrical about the diagonal
	   however many are on it and however square the card is.
	   Laid out from the top edge down, so the cascade opens
	   over the card's top and comes round. */
	const spots = $derived.by(() => {
		if (edge) {
			/* ops: the top edge only, the last button nearest the corner */
			return Array.from({ length: n }, (_, i) => ride(-(n - 1 - i) * SPACING, c, off));
		}
		const mid = ((c + off) * Math.PI) / 4;
		return Array.from({ length: n }, (_, i) => ride(mid + (i - (n - 1) / 2) * SPACING, c, off));
	});

	/* the one place they all fold back to */
	const deep = $derived(hideAt(c) / Math.SQRT2);

	/* ── the air between the card and the fan is a HOLE ─────
	   Move the pointer from the card toward a button and it
	   leaves the card on the way across — the fan folds itself
	   away from under the cursor that was reaching for it. So the
	   fan carries a hit area: the box its own buttons occupy, bled
	   a little, hung off the same corner anchor they are. Live only
	   while the fan is open — an always-on pad would mean empty
	   space beside the card opened it.

	   ops: Bencho cut a bite out of the pad where it lies over the
	   card. The layer here is already clipped to outside the card, so
	   the pad loses that piece for free. */
	const BLEED = 6;
	const pad = $derived.by(() => {
		const b = spots.reduce(
			(b, s) => ({
				l: Math.min(b.l, s.x - R - BLEED),
				r: Math.max(b.r, s.x + R + BLEED),
				t: Math.min(b.t, s.y - R - BLEED),
				d: Math.max(b.d, s.y + R + BLEED)
			}),
			/* seeded on the anchor, so the pad reaches back to the
			   corner however far out the fan has been sent */
			{ l: 0, r: 0, t: 0, d: 0 }
		);
		return {
			left: sx > 0 ? b.l : -b.r,
			top: sy > 0 ? b.t : -b.d,
			width: b.r - b.l,
			height: b.d - b.t
		};
	});

	const clip = $derived(
		'polygon(' +
			outsideCard(c)
				.map(([x, y]) => `${(BOX + sx * x).toFixed(2)}px ${(BOX + sy * y).toFixed(2)}px`)
				.join(', ') +
			')'
	);

	/* ── pointer ─────────────────────────────────────────────── */
	let openTimer: ReturnType<typeof setTimeout> | null = null;
	let closeTimer: ReturnType<typeof setTimeout> | null = null;
	const clearHover = () => {
		if (openTimer) clearTimeout(openTimer);
		if (closeTimer) clearTimeout(closeTimer);
		openTimer = closeTimer = null;
	};
	const onTrigger = (t: EventTarget | null) =>
		t instanceof Element && !!t.closest('[data-fan-trigger]') && !!wrap?.contains(t);
	/** The card: holds an open fan; opens one only from a trigger. */
	function hoverOver(e: PointerEvent) {
		if (e.pointerType === 'touch') return;
		if (closeTimer) clearTimeout(closeTimer);
		closeTimer = null;
		if (on) return;
		if (onTrigger(e.target)) {
			if (!openTimer) openTimer = setTimeout(() => {
				openTimer = null;
				setOn(true);
			}, HOVER_INTENT);
		} else if (openTimer) {
			/* left the trigger before the fan came out */
			clearTimeout(openTimer);
			openTimer = null;
		}
	}
	/** The fan itself: being on it keeps it out. */
	function hoverIn(e: PointerEvent) {
		if (e.pointerType === 'touch') return;
		clearHover();
	}
	function hoverOut(e: PointerEvent) {
		if (e.pointerType === 'touch') return;
		const to = e.relatedTarget as Node | null;
		/* crossing between the card and its own fan is not leaving */
		if (to && (wrap?.contains(to) || fanEl?.contains(to))) return;
		clearHover();
		closeTimer = setTimeout(() => setOn(false), LEAVE_GRACE);
	}

	let press: ReturnType<typeof setTimeout> | null = null;
	let pressAt = { x: 0, y: 0 };
	let pressed = false; // a long press opened the fan; swallow the click that ends it
	let touchDown = false;
	const endPress = () => {
		if (press) clearTimeout(press);
		press = null;
	};
	function down(e: PointerEvent) {
		if (e.pointerType !== 'touch') return;
		touchDown = true;
		pressed = false;
		pressAt = { x: e.clientX, y: e.clientY };
		endPress();
		press = setTimeout(() => {
			press = null;
			pressed = true;
			haptic(12);
			setOn(true);
		}, LONG_PRESS);
	}
	function move(e: PointerEvent) {
		if (press && Math.hypot(e.clientX - pressAt.x, e.clientY - pressAt.y) > DRIFT) endPress();
	}
	function up() {
		endPress();
		setTimeout(() => (touchDown = false), 600);
	}
	function swallowClick(e: MouseEvent) {
		if (e.target instanceof Element && e.target.closest('[data-fan-toggle]')) {
			/* the «⋯» never opens the order under it. A mouse has already
			   opened the fan by hovering, so its click only makes sure it is
			   out — a toggle would shut what the hover just opened. A finger
			   has no hover: there it opens and closes. */
			e.preventDefault();
			e.stopPropagation();
			clearHover();
			pressed = false;
			const touch = (e as PointerEvent).pointerType === 'touch' || touchDown;
			setOn(touch ? !on : true);
			return;
		}
		if (!pressed) return;
		pressed = false;
		e.preventDefault();
		e.stopPropagation();
	}
	/* Android fires contextmenu on the same long press; on a touch it is
	   the fan's, not the card's right-click menu. A mouse right-click is
	   untouched and still reaches the card. */
	function swallowMenu(e: MouseEvent) {
		if (!touchDown) return;
		e.preventDefault();
		e.stopPropagation();
		if (!on) {
			endPress();
			pressed = true;
			setOn(true);
		}
	}

	/* opened by touch, closed by touching anywhere else */
	$effect(() => {
		if (!on) return;
		const away = (e: PointerEvent) => {
			const t = e.target as Node;
			if (wrap?.contains(t) || fanEl?.contains(t)) return;
			setOn(false);
		};
		document.addEventListener('pointerdown', away, true);
		return () => document.removeEventListener('pointerdown', away, true);
	});

	let hovered = $state<string | null>(null);
	function pick(a: FanAction) {
		haptic(8);
		clearHover();
		setOn(false);
		hovered = null;
		a.onSelect();
	}

	/* moved to <body>: the list column clips anything past its padding */
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

	onDestroy(() => {
		timers.forEach(clearTimeout);
		clearHover();
		endPress();
		if (raf) cancelAnimationFrame(raf);
	});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	bind:this={wrap}
	class="nod {klass}"
	data-on={on || undefined}
	onpointerover={hoverOver}
	onpointerleave={hoverOut}
	onpointerdown={down}
	onpointermove={move}
	onpointerup={up}
	onpointercancel={() => {
		endPress();
		touchDown = false;
	}}
	onclickcapture={swallowClick}
	oncontextmenucapture={swallowMenu}
>
	{@render children()}
</div>

{#if alive}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		use:portal
		bind:this={fanEl}
		class="nod-fan"
		style="left: {ax}px; top: {ay}px"
		onpointerenter={hoverIn}
		onpointerleave={hoverOut}
	>
		<div
			class="nod-clip"
			style="left: {-BOX}px; top: {-BOX}px; width: {BOX * 2}px; height: {BOX * 2}px; clip-path: {clip}"
		>
			<div class="nod-origin" style="left: {BOX}px; top: {BOX}px">
				<i
					class="nod-reach"
					aria-hidden="true"
					data-on={on || undefined}
					style="left: {pad.left}px; top: {pad.top}px; width: {pad.width}px; height: {pad.height}px"
				></i>
				{#each shown as a, i (a.id)}
					{@const u = clamp(at[i] / 100, 0, 1.4)}
					{@const spot = spots[i]}
					{@const put = (from: number, to: number) => from + (to - from) * u}
					{@const Icon = a.icon}
					<!-- ── out of the corner, in a straight line ───────
					     From the hidden point to its place on the path,
					     so the fan opens OUT of the corner rather than
					     each button dropping off its own edge. `u` is not
					     clamped at 1, so the spring's overshoot carries
					     each button a little past its place and back. -->
					<button
						class="nod-act glass"
						type="button"
						aria-label={a.label}
						tabindex={on ? 0 : -1}
						style="width: {DOT}px; height: {DOT}px; margin-top: {-R}px; margin-left: {-R}px; translate: {sx *
							put(-deep, spot.x)}px {sy * put(deep, spot.y)}px; --pop: {0.82 + 0.18 * Math.min(u, 1)}"
						onpointerenter={() => (hovered = a.id)}
						onpointerleave={() => hovered === a.id && (hovered = null)}
						onfocus={() => (hovered = a.id)}
						onblur={() => hovered === a.id && (hovered = null)}
						onclick={() => pick(a)}
					>
						<!-- 16 in a 36 disc. A glyph that stayed put while the
						     disc grew would read as the button getting emptier
						     rather than bigger. -->
						<Icon class="size-4 {a.tone ?? ''}" strokeWidth={2} />
					</button>
				{/each}
			</div>
		</div>
		<!-- ops: the labels sit OUTSIDE the clipped box. They appear only once a
		     button is fully out, so they need no hiding, and a long one
		     («فتح في نافذة جديدة») ran past BOX and was cut off. -->
		<div class="nod-origin">
			{#each shown as a, i (a.id)}
				{@const u = clamp(at[i] / 100, 0, 1.4)}
				{@const spot = spots[i]}
				{#if hovered === a.id && u > 0.9}
					<!-- ops: Bencho's buttons are labelled by `title`, which a
					     browser shows after a second, and these are icons an
					     operator meets for the first time. The label stands
					     off the button along the same outward line it
					     travelled, so it never sits on a neighbour. -->
					{@const nx = sx * spot.nx}
					{@const ny = sy * spot.ny}
					<span
						class="nod-label"
						style="translate: calc({sx * spot.x + nx * (R + 6)}px + {-50 + nx * 50}%) calc({sy * spot.y +
							ny * (R + 6)}px + {-50 + ny * 50}%)">{a.label}</span
					>
				{/if}
			{/each}
		</div>
	</div>
{/if}

<style>
	/* ── tokens ────────────────────────────────────────────────
	   ops: Bencho's tokens, mapped onto the panel's own:

	     --card       the panel's own --card: the same job
	     --fill-slab  left unset, so a button falls back to --card
	     --fill-on    --foreground
	     --ink        --foreground
	     --ink-3/-4   --muted-foreground
	     --pane-edge  --border
	     --font-ui    --font-sans: Rubik, the panel's UI face

	   --ink-rgb and --wash fed the card's mark, which lives in
	   OrderCard now. */
	.nod,
	.nod-fan {
		--ink: var(--foreground);
		--fill-on: var(--foreground);
		--pane-edge: var(--border);
		--font-ui: var(--font-sans);
	}

	.nod {
		position: relative;
	}

	/* ops: a phone's long press would also select the card's text and
	   raise iOS's callout over the fan. A mouse keeps selecting text —
	   CLAUDE.md promises selected text its browser menu. */
	@media (pointer: coarse) {
		.nod {
			-webkit-touch-callout: none;
			-webkit-user-select: none;
			user-select: none;
		}
	}

	/* ── it lifts a hair while the fan is out ──────────────
	   The card is the thing the buttons came out of, and a card
	   that answers at the same moment they do reads as one object
	   doing one thing. */
	.nod > :global(*) {
		transition: translate 220ms cubic-bezier(0.24, 1.34, 0.38, 1);
	}
	.nod[data-on] > :global(*) {
		translate: 0 -1px;
	}

	/* ── the fan ───────────────────────────────────────────────
	   A zero-sized box pinned to the card's corner. Every button
	   is absolutely placed against it and carries its own
	   translate, so they all share one origin and the arc is the
	   only thing that separates them.

	   ops: fixed to the page rather than to the card — see BOX. Over
	   the list, under the sheets and the alert tray (z-40). */
	.nod-fan {
		position: fixed;
		z-index: 35;
		width: 0;
		height: 0;
		font-family: var(--font-ui);
	}

	.nod-clip,
	.nod-origin {
		position: absolute;
		pointer-events: none;
	}
	.nod-origin {
		width: 0;
		height: 0;
	}

	/* ── the pad that makes the fan reachable ───────────────
	   Invisible. Inert until the fan is out. */
	.nod-reach {
		position: absolute;
		pointer-events: none;
	}
	.nod-reach[data-on] {
		pointer-events: auto;
	}

	@property --zoom {
		syntax: '<number>';
		inherits: false;
		initial-value: 1;
	}

	.nod-act {
		position: absolute;
		top: 0;
		left: 0;
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: 999px;
		color: var(--fill-on, var(--ink));
		pointer-events: auto;
		/* ops: Bencho's buttons are a flat disc of card with no shadow — "a
		   filled disc on flat ground". Ours open over the card above, which is
		   the same --card, and a disc of card on a card is invisible. They are
		   the panel's liquid glass instead (app.css .glass), which carries its
		   own rim and contact shadow — the background and shadow come from
		   there, so none are set here. */
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
		/* ── two writers, one scale ────────────────────────────
		   The spring owns how far out of the corner a button is and
		   the hover owns whether it is being pointed at, and both
		   want to scale it. The component writes --pop and the two
		   are multiplied here.

		   ONLY --zoom IS TRANSITIONED. A transition on `scale`
		   itself would smooth the spring's own frames — two
		   animations arguing over one property. --zoom changes twice
		   per hover and can be eased; --pop changes every frame and
		   must not be. */
		scale: calc(var(--pop, 1) * var(--zoom, 1));
		transition: --zoom 160ms cubic-bezier(0.24, 1.34, 0.38, 1);
	}

	/* ── the hover is the size, and nothing else ───────────────
	   One cue. The button grows and stays the colour it was. */
	.nod-act:hover,
	.nod-act:focus-visible {
		--zoom: 1.12;
	}
	.nod-act:focus-visible {
		outline: 2px solid var(--ring);
		outline-offset: 2px;
	}
	.nod-act:active {
		--zoom: 0.94;
	}

	.nod-label {
		position: absolute;
		top: 0;
		left: 0;
		white-space: nowrap;
		pointer-events: none;
		padding: 3px 8px;
		border-radius: 999px;
		background: var(--foreground);
		color: var(--background);
		font-size: 11px;
		font-weight: 700;
		line-height: 1.4;
		box-shadow: 0 4px 14px rgb(0 0 0 / 0.18);
		animation: nod-label-in 120ms ease-out;
	}
	@keyframes nod-label-in {
		from {
			opacity: 0;
		}
	}
</style>
