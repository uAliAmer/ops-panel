<script lang="ts" module>
	/* Bencho's Magnetic select (bencho.dev, MIT — bencho.dev/licence),
	   ported from React + Framer to Svelte. The notes are Bencho's and
	   say why each number is what it is; the ones marked «ops:» are
	   this panel's, where the port had to differ — mostly because
	   Bencho's options were anonymous pictures and ours are people an
	   operator has to find by name. */

	/* ── inlined from lab/spring ──────────────────────── */
	/* ── one spring, for everything that settles ───────────────
	   The maths was already on this bench twice, copied by hand:
	   Humidity's wheel and Brightness's column both accumulate
	   velocity toward a target, damp it, and snap when both the
	   delta and the velocity fall under 0.02. Two copies is a
	   coincidence; five would be a policy, so it comes out here
	   before the elastic blocks are written against it.

	   The two shipped copies are deliberately NOT refactored onto
	   this. They work, they are tuned, and rewriting the innards
	   of two live components to prove a point about duplication
	   is how a good afternoon becomes a bad one. This is the one
	   new code uses.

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

	   ops: only `stillness` came across from lab/spring. The chips
	   themselves were sprung by Framer, and Framer does not come
	   into this panel, so its springs are written out below (`tick`)
	   and held to this note's two rules: the step is a fixed slice
	   of time, so a dropped frame costs what the frames it replaced
	   would have, and the loop parks itself the moment every value
	   rests. */

	/* Read once, the way the wheel and the pill nav do. A
	   preference, not a live input. */
	const stillness = () =>
		typeof window !== 'undefined' &&
		!!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

	/* MARKS was Bencho's own pictures, which is not licensed
	   to travel. Point this at yours.

	   ops: pointed, and no longer a list. Each option brings its own
	   `image`, and for a driver that is the critter every other
	   screen already draws them as (utils/driverAvatar) — so the
	   face that swells out of the honeycomb is the one on the
	   pickup sheet and on the order. */
	export type MagOption = {
		id: string;
		/** what the disc says until it is chosen: a word, two at most */
		label: string;
		/** the whole name, for a screen reader and the hover title */
		name: string;
		/** the face the chosen disc turns into */
		image?: string | null;
	};

	/* ══ Magnetic select ═══════════════════════════════════════
	   A cluster of options set close enough together to be in
	   each other's way, and a selection that behaves like a
	   magnet rather than a highlight: the one you press swells
	   and takes the ink, and the rest are shoved radially out of
	   its way — hardest next to it, barely at all at the edges.

	   THE POINT IS THE FIELD, NOT THE ITEM. A normal segmented
	   control moves an indicator and leaves the layout alone,
	   which is why selecting in one feels like bookkeeping. Here
	   the choice deforms its neighbourhood, so the answer to
	   "which one is selected" is legible from three feet away
	   with the shapes unreadable — it is the one everything else
	   is leaning away from.

	   ── AND IT IS A GROUP, NOT A ROW ─────────────────────────
	   It was a row first, and a row wastes the idea. In a line
	   there are two directions to be pushed and both of them are
	   the same direction, so the field can only ever read as
	   spacing; the falloff has to be inferred from how far along
	   the row you are. In a cluster the shove is a VECTOR — each
	   chip goes the way it actually lies from the magnet — and
	   the same arithmetic suddenly reads as a field, because you
	   can see it acting on every bearing at once.

	   Every number still falls out of ONE decision: how far the
	   selected chip grows. The room it needs is arithmetic from
	   that, the shove is that room plus an aura, the aura decays
	   with real distance, and the tilt is the aura's leftovers. */

	const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

	/* ── the options ───────────────────────────────────────────
	   Pictures, and deliberately not icons. They were nine lucide
	   shapes — a circle, a square, a triangle — chosen because a
	   set of tools or weather states invites you to read the row
	   instead of watching it, and this block has exactly one thing
	   to show.

	   Colour fields do that job better than outlines did. A shape
	   at 19px is a thin mark in the middle of a 44px disc and most
	   of the chip is empty; a picture IS the chip, so the cluster
	   reads as seven objects rather than as seven containers with
	   marks in them — and the field pushing them about has
	   something to push.

	   Inlined by scripts/marks.sh for the reason every picture on
	   this bench is: the artifact bundle is one file and a linked
	   image is a dead square the moment it leaves this machine.
	   The FILE ORDER is the cluster order, so renaming them
	   rearranges the component and nothing else has to know.

	   ops: here the options are the other way about. An operator
	   is looking for قاسم, not watching a field, so an unchosen
	   disc carries the driver's NAME and only the chosen one turns
	   into a picture — which keeps Bencho's rule below that the
	   picture belongs to the answer. NAMES are the options' own
	   `name`s, and the order is the caller's (DriverPicker seats
	   drivers so a seat changes hands only when the seven do). */
	const CHIP = 44;
	const H_PAD = 26;

	/* ── the packing ───────────────────────────────────────────
	   A hex lattice at a pitch of 48 against a 44 chip, so every
	   neighbour sits 4px off touching and the cluster is as tight
	   as it can be without the field having nowhere to push.

	   THE REGULARITY IS THE POINT, and it is a reversal. These
	   were hand-jittered before, on the reasoning that a lattice
	   reads as a grid — true when the arrangement is the thing you
	   are looking at, and wrong here, because the arrangement is
	   the thing being DEFORMED. A field distorting an irregular
	   scatter is hard to read as anything but a different
	   scatter; the same field opening a hole in a honeycomb is
	   unmistakable. You need the regular ground to see the
	   disturbance against.

	   ── AND THERE ARE TWO OF THEM, not a slider from four to
	   nine. Every count between them was a worse version of one of
	   these: five and six are a flower with a bite out of it,
	   eight and nine are a flower with something stuck to the
	   side. Three is a triangle and seven is the closed hexagon —
	   the only two arrangements at this pitch where every chip has
	   the same relationship to its neighbours, and the only two
	   worth offering. A slider across six stops invited a drag to
	   find the good one; there are two, so they are named.

	   Points are taken from the lattice in rings outward, so each
	   is the roundest blob available at that size, and the first
	   is the centre — pressing a chip with neighbours on
	   every side is the single best frame this component has, and
	   the one the card should be caught in. Six is the default
	   because it is a centre with a ring that is one short of
	   closing: the notch keeps it from reading as a logo. */
	const CLUSTER: Record<number, [number, number][]> = {
		3: [[0, -26], [22.5, 13], [-22.5, 13]],
		7: [[0, 0], [45, 0], [22.5, -39], [-22.5, -39], [-45, 0], [-22.5, 39], [22.5, 39]]
	};

	/* ops: Bencho only ever drew three or seven, because MARKS was
	   always long enough. A directory is not — drivers retire — so
	   between the two the points are the seven's own, taken in its
	   ring order: the hub and part of its ring. A flower with a bite
	   out of it, as the note says, and still every driver on the
	   lattice. */
	const lattice = (n: number): [number, number][] =>
		n === 3 ? CLUSTER[3] : CLUSTER[7].slice(0, Math.min(n, 7));

	/* the spacing the falloff is measured in. Distances divided by
	   this — the lattice pitch, so a chip one step away sits at
	   far = 1 and
	   the exponent below is reading a neighbourhood rather than a
	   pixel count that would mean something different at every
	   count. */
	const PITCH = 45;

	/* the two answers, and what the knob calls them */
	const SIZES: Record<string, number> = { Small: 3, Large: 7 };

	/* ── how fast the aura falls off, in those steps ───────────
	   1.4 for as long as the chips were far enough apart not to
	   care, and the tight packing is what set the real number.

	   THE TIGHTEST PAIR IS NEVER BESIDE THE MAGNET. It is two
	   chips on the same ray out of it — the near one shoved
	   harder than the one behind it, so the pair closes by the
	   difference between their pushes, and with 4px of slack
	   there is nothing to absorb that. Measured at full Pull with
	   1.4: every other pair in the cluster sat above 11px and
	   that one was at 0.8, which is not overlapping and is well
	   inside the margin where rounding could make it so.

	   1.8 fixed it at a pitch of 48. At 46 — chips two pixels off
	   touching — the same pair came back to exactly zero, because
	   there is now almost no rest gap for the closing to eat.
	   2.8 with a deeper cower is the answer: the field reaches a
	   little further, which if anything reads as more of a field,
	   and the chip the magnet is nearest gives up more of its own
	   size. Both leave the PACKING alone, which is the point —
	   the tightness is the resting picture and the clearance has
	   to come from somewhere else. At a pitch of 45 the same pair
	   came to 0.57px; these two take it to about two. */
	const SPREAD = 2.8;

	/* ops: Framer's half, written out. Each chip has five springs —
	   x, y, scaleX, scaleY, rotate — at the stiffness, mass and delay
	   the transitions further down give them. Below these a value
	   counts as at rest and is put exactly there: a fiftieth of a
	   pixel, a two-thousandth of a scale, a hundredth of a degree. */
	const KEYS = ['x', 'y', 'sx', 'sy', 'r'] as const;
	const REST = [0.02, 0.02, 0.0005, 0.0005, 0.01];
	const SLICE = 1 / 240;
</script>

<script lang="ts">
	import { cn } from '$lib/utils';

	type Props = {
		options: MagOption[];
		/** the chosen option's id — bindable, and null until someone chooses */
		selected?: string | null;
		size?: string;
		pull?: number;
		bounce?: number;
		give?: number;
		/** the disc's diameter in px — see `s` */
		chip?: number;
		/** spring in from rest on mount instead of being drawn settled */
		arrive?: boolean;
		/** what the group is called, for a screen reader */
		label?: string;
		onPick?: (id: string) => void;
		class?: string;
	};

	let {
		options,
		selected = $bindable(null),
		/* how many options, 4 to 9 */
		/* "small" is three, "large" is seven — see SIZES */
		size = 'Large',
		/* the strength of the whole field, 0-100 */
		pull = 55,
		/* how much it overshoots on the way to rest */
		bounce = 55,
		/* how far a chip leans toward the cursor near it, 0-100 */
		give = 50,
		chip = CHIP,
		arrive = false,
		label = 'اختيار',
		onPick,
		class: klass = ''
	}: Props = $props();

	/* ops: the disc's size is a prop, because a 44px disc holds a
	   picture and not «عبدالرحمن». Every length Bencho wrote in
	   chip-sized units — the lattice, the pitch, the pad, the aura,
	   the lean's fade — is multiplied by the same `s`, so this is
	   Bencho's packing at another size and every ratio the notes
	   argue for (4px of slack on 44, a pitch of 45) still holds.
	   The lean's ceiling is not scaled: it answers a hand, and a
	   hand is the same size whatever the disc is. */
	const s = $derived(chip / CHIP);

	const n = $derived(Math.min(SIZES[size] ?? 7, options.length));
	const p = $derived(clamp(pull, 0, 100) / 100);
	const pts = $derived(lattice(n).map(([x, y]) => [x * s, y * s] as [number, number]));

	/* ── it lands SELECTED, on the one in the middle ─────────
	   A magnetic select drawn with nothing chosen is a cluster
	   of chips: true of the component and a picture of the one
	   state where it has nothing to say. */
	/* ── IT OPENS ON THE MIDDLE ONE ─────────────────────────
	   Index 0 is the centre of the cluster by construction — the
	   lattice points are taken in rings outward, so the first is
	   always the hub. On Small there is no hub and it is simply
	   the first of the three.

	   The centre is also the only selection whose field is even:
	   every other chip is the same distance from it, so they all
	   move by the same amount and the spacing stays uniform all
	   round. That makes it the honest still image of what this
	   block does — and the one frame the card on the wall is
	   caught in.

	   null is still the type, because "nothing chosen" is a
	   state this can reach and an index that happens to be
	   invalid is not the same thing.

	   ops: here it lands EMPTY. The choice is the host's, and in
	   this panel a choice made by default is an order handed to
	   whoever sat in the middle while the operator looked away —
	   the driver's WhatsApp goes and the label prints. `selected`
	   arrives as the host has it: null at packing, the current
	   driver in the edit panel. */
	const at = $derived.by(() => {
		const i = options.findIndex((o) => o.id === selected);
		return i < 0 || i >= n ? null : i;
	});

	/* ── ONE decision, and the rest is arithmetic ────────────
	   GROW is the knob. ROOM is the space the swell physically
	   takes on every side — half the extra width, exactly — so
	   the neighbours are never merely *near* clear of it. AURA
	   is the part that is not arithmetic: the push beyond what
	   the geometry demands, which is the difference between a
	   cluster making room and a cluster being repelled. */
	const grow = $derived(1.16 + 0.22 * p);
	const room = $derived((chip * (grow - 1)) / 2);
	const aura = $derived((3 + 9 * p) * s);
	const tilt = $derived(5 * p);
	/* the neighbours give up a little size as well as ground —
	   the magnet takes the mass as well as the space, and the
	   size it gives up is also the clearance that keeps the
	   tightest pair from touching */
	const cower = $derived(0.04 + 0.09 * p);

	/* ── AND EACH ONE LEANS TOWARD THE CURSOR ───────────────
	   The field is what a chip does about the SELECTION. This is
	   what it does about your hand: come within reach of one and
	   it tips a few pixels your way, and lets go as you leave.

	   A few pixels is the whole specification. Past about seven
	   a chip stops acknowledging you and starts being something
	   you are dragging, which is a different component. Same
	   ceiling and the same curve the search field uses, because
	   it is the same gesture and they should feel identical.

	   AND IT IS THE GROUP THAT LEANS, not the chip. Tipping one
	   disc on its own opens a gap on the side it came from and
	   closes one on the side it went to — so a cluster packed a
	   pixel off touching came apart wherever your cursor was.
	   The spacing here is the whole picture; it has to survive
	   being touched. Every chip moves by one shared vector: the
	   group tips toward you as one body and the gaps are exactly
	   what they were.

	   ── AND THE VECTOR IS MEASURED FROM ONE POINT ───────────
	   It was measured from whichever chip the cursor was nearest,
	   which gave a group with seven possible origins. Crossing
	   from one chip's territory to the next swapped the origin
	   and the direction snapped with it, so moving over the
	   cluster made it jerk about — worst in the middle, where
	   the nearest chip changes every few pixels.

	   One origin, the cluster's own centre, and the whole thing
	   goes away: there is nothing to hand over to. It also means
	   nothing here knows where the individual chips ARE, which
	   is the honest shape for a behaviour that belongs to the
	   group — the spaces between them stop being a thing the
	   lean can notice.

	   The magnitude RAMPS UP from the centre rather than peaking
	   there, which is the other half of the same problem. Toward
	   a point, the direction is whatever it is; AT the point it
	   is nothing at all — so a lean that is strongest where its
	   own direction is undefined spins on the spot. Zero at the
	   centre, full at the cluster's edge, easing out past it.

	   Measured from the chips' own resting geometry rather than
	   from their rects. Reading a position off a thing this
	   displaces is a feedback loop — it settles, but it settles
	   by ringing, and on a 44px disc the ring is visible. The
	   numbers below are the layout, which never moves. */
	/* how far past the cluster's own edge the lean survives */
	const FADE = $derived(44 * s);
	let wrap = $state<HTMLDivElement | null>(null);
	const still = stillness();

	/* the box is the cluster's own bounds plus room for the
	   field to spend itself in. Derived, so moving a point in
	   the table above cannot push a chip off the block. */
	const xs = $derived(pts.length ? pts.map((q) => q[0]) : [0]);
	const ys = $derived(pts.length ? pts.map((q) => q[1]) : [0]);
	const minX = $derived(Math.min(...xs));
	const minY = $derived(Math.min(...ys));
	const pad = $derived(H_PAD * s);
	const W = $derived(Math.max(...xs) - minX + chip + pad * 2);
	const H = $derived(Math.max(...ys) - minY + chip + pad * 2);

	/* ── the springs ─────────────────────────────────────────
	   Bounce is a DAMPING RATIO, not a damping value: tie it to
	   a raw number and the same setting is bouncy on one chip
	   and dead on another, because each chip here springs at a
	   different stiffness. As a ratio it means the same thing
	   everywhere — 0.9 arrives and stops, 0.42 arrives and
	   rings — and stiffness is then free to vary. */
	const zeta = $derived(0.9 - 0.48 * (clamp(bounce, 0, 100) / 100));
	const swing = (k: number, mass: number) => ({
		k,
		c: 2 * Math.sqrt(k * mass) * zeta,
		m: mass
	});

	/* ── the field, worked out once ──────────────────────────
	   The chips need it to know where to go and the lean needs
	   it to know where they went. Computed here rather than
	   inside the map, because a copy of this arithmetic in two
	   places is two things to keep in agreement. */
	const field = $derived(
		pts.map(([px, py], i) => {
			/* with no magnet there is no field: every chip sits on its
			   own lattice point and the pushes are all zero */
			if (at === null) {
				return {
					far: 0,
					fall: 0,
					push: 0,
					ux: 0,
					uy: 0,
					cx: px - minX + pad + chip / 2,
					cy: py - minY + pad + chip / 2
				};
			}
			const [ax, ay] = pts[at];
			const dx = px - ax;
			const dy = py - ay;
			const gap = Math.hypot(dx, dy);
			const far = gap / (PITCH * s);
			/* the aura, spent. exp() rather than 1/d because an
			   inverse law is violent at the first neighbour and flat
			   everywhere after, so the cluster reads as one chip
			   barged aside and four standing still. */
			const fall = i === at ? 0 : Math.exp(-(far - 1) / SPREAD);
			/* ── THE PUSH DOES NOT DECAY, and that is the fix ──────
			   It was `room + aura * fall`, so a chip near the magnet
			   moved further than the one behind it — and two chips on
			   the same ray out of the magnet therefore CLOSED by the
			   difference, while every other pair opened. That was the
			   one pair in the cluster tighter than the rest, and it
			   was the only pair anywhere that got tighter at all.

			   Constant, it cannot happen: two chips on the same
			   bearing move by the same amount and their spacing is
			   exactly what it was. Nothing in the cluster ever
			   compresses now; gaps only open.

			   `fall` is still computed and still used — it drives the
			   stagger and the tilt below, which is where a sense of
			   the field reaching further at the front belongs. It was
			   doing two jobs and only one of them was safe. */
			const push = i === at ? 0 : room + aura;
			/* ── AND THE DIRECTION IS THE BEARING ──────────────────
			   Straight out along the line from the magnet, which is
			   the whole reason for abandoning the row: in a line this
			   reduces to a sign, and every chip is pushed along the
			   same axis whatever its actual relationship to the one
			   you pressed. */
			const ux = gap ? dx / gap : 0;
			const uy = gap ? dy / gap : 0;
			return {
				far,
				fall,
				push,
				ux,
				uy,
				/* where the chip comes to rest, in the block's own px */
				cx: px - minX + pad + chip / 2 + ux * push,
				cy: py - minY + pad + chip / 2 + uy * push
			};
		})
	);

	/* the cluster's middle, and the distance to the furthest
	   chip's outer edge — the radius the ramp is measured in */
	const hub = $derived({
		x: W / 2,
		y: H / 2,
		r: Math.max(1, ...field.map((f) => Math.hypot(f.cx - W / 2, f.cy - H / 2) + chip / 2))
	});

	/* ── the lean, read off the pointer ─────────────────────
	   One listener for the whole cluster and one rect per move,
	   because the chips' positions come from `spots` rather than
	   from the DOM. Throttled to a frame: a pointermove can
	   arrive several times between paints and only the last one
	   is worth anything.

	   The block is drawn at a fraction on the wall and at a zoom
	   on the canvas, so client pixels are divided back into the
	   component's own before any distance is compared to REACH —
	   otherwise the reach is a different size in every place the
	   block appears.

	   ops: written once, on the block's root, and inherited by the
	   seven skins — the same two custom properties Bencho set on
	   each skin, at a seventh of the writes, and no render. */
	$effect(() => {
		const el = wrap;
		const g = clamp(give, 0, 100);
		void n;
		if (!el || !g || still) return;
		let raf = 0;
		let next = { x: 0, y: 0 };
		let shown = { x: 0, y: 0 };
		const publish = () => {
			raf = 0;
			shown = next;
			el.style.setProperty('--lx', `${next.x.toFixed(2)}px`);
			el.style.setProperty('--ly', `${next.y.toFixed(2)}px`);
		};
		const queue = () => {
			if (!raf) raf = requestAnimationFrame(publish);
		};
		const read = (e: PointerEvent) => {
			/* ops: a mouse's, and only a mouse's. A finger has no
			   hover to answer — it lands where it means to press —
			   and once it lifts there is no event to say it went, so
			   the group stayed leaned toward the last touch. */
			if (e.pointerType !== 'mouse') return;
			const b = el.getBoundingClientRect();
			const k = b.width / (el.offsetWidth || b.width) || 1;
			const mx = (e.clientX - b.left) / k;
			const my = (e.clientY - b.top) / k;
			const { x: hx, y: hy, r } = hub;
			const dx = mx - hx;
			const dy = my - hy;
			const d = Math.hypot(dx, dy);
			/* nothing at the centre, full at the edge, and gone by
			   FADE past it — see the note above */
			const rise = Math.min(1, d / r);
			const away = d <= r ? 1 : Math.max(0, 1 - (d - r) / FADE);
			/* the search field's ceiling, because it is the same
			   gesture even though the curve into it is not */
			const drawn = rise * away * (2 + (g / 100) * 5);
			next =
				drawn > 0 ? { x: (dx / (d || 1)) * drawn, y: (dy / (d || 1)) * drawn } : { x: 0, y: 0 };
			/* ops: the pointer is all over the page and out of reach
			   nearly all of the time; nothing to write then */
			if (!drawn && !shown.x && !shown.y) return;
			queue();
		};
		const gone = () => {
			next = { x: 0, y: 0 };
			queue();
		};
		/* ops: Bencho listened for a pointerleave on the document,
		   which a document is never sent. A pointer leaving the
		   window is a pointerout with nowhere to go, and a window
		   losing focus takes its pointer with it. */
		const out = (e: PointerEvent) => {
			if (!e.relatedTarget) gone();
		};
		document.addEventListener('pointermove', read, { passive: true });
		document.addEventListener('pointerout', out);
		window.addEventListener('blur', gone);
		return () => {
			document.removeEventListener('pointermove', read);
			document.removeEventListener('pointerout', out);
			window.removeEventListener('blur', gone);
			cancelAnimationFrame(raf);
			el.style.removeProperty('--lx');
			el.style.removeProperty('--ly');
		};
	});

	const choose = (i: number) => {
		if (i === at) return;
		selected = options[i].id;
		onPick?.(options[i].id);
	};

	/* ops: a radio group answers the arrows, and Bencho's did not. One
	   disc is in the tab order — the chosen one, else the hub — and the
	   arrows walk the seats, choosing as they go, which is what a radio
	   group does. The seats have no reading order, so «next» is down or
	   to the left, the way this panel reads. */
	function onKey(e: KeyboardEvent, i: number) {
		const step =
			e.key === 'ArrowDown' || e.key === 'ArrowLeft'
				? 1
				: e.key === 'ArrowUp' || e.key === 'ArrowRight'
					? -1
					: 0;
		const to = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : step ? (i + step + n) % n : -1;
		if (to < 0) return;
		e.preventDefault();
		els[to]?.focus();
		choose(to);
	}

	/* where each chip is headed, and how — Bencho's `animate` and
	   `transition`, one row per chip */
	const targets = $derived(
		field.map(({ far, fall, push, ux, uy }, i) => {
			const on = i === at;
			const k = 300 + 280 * (1 - Math.min(far, 3) / 4);
			/* ── and the far ones are LATE ────────────────
			   22ms a step. Fire them together and the
			   cluster moves as a slab; stagger them and the
			   shove travels outward, which is the difference
			   between a layout change and a force. */
			const wait = far * 0.022;
			return {
				wait,
				x: { to: ux * push, ...swing(k, 0.9) },
				y: { to: uy * push, ...swing(k, 0.9) },
				/* ── wide before it goes tall ────────────────
				   Two springs at different stiffnesses rather
				   than one scale, so the transient is
				   anisotropic and the rest state is not: X
				   leads, Y follows a beat behind, and the chip
				   flattens out and rounds up on its way to size.
				   This is the whole of the "jelly", and it is
				   four numbers rather than a keyframe track —
				   which matters, because a keyframed squash is
				   the same squash at every Bounce setting and
				   this one is not there at all when the spring
				   is critically damped. */
				sx: { to: on ? grow : 1 - cower * fall, ...swing(k * 1.24, 0.8) },
				sy: { to: on ? grow : 1 - cower * fall, ...swing(k * 0.86, 0.95) },
				/* shoved things tip, and only the sideways part
				   of the shove tips them — a chip driven straight
				   up has nothing to lean into. The shapes carry
				   it even when the chip is a circle and the
				   rotation is otherwise invisible.

				   ops: and here the shapes are names, which tip
				   with them — a few degrees, enough to read as
				   shoved and not enough to read as crooked. */
				r: { to: ux * tilt * fall, ...swing(k * 0.8, 1) }
			};
		})
	);

	type Sp = {
		v: number;
		vel: number;
		to: number;
		k: number;
		c: number;
		m: number;
		/** when `nx` takes over, on the performance clock */
		at: number;
		nx: { to: number; k: number; c: number; m: number } | null;
	};
	let springs: Sp[][] = [];
	const els: (HTMLButtonElement | null)[] = [];
	let born = false;
	let raf = 0;
	let last = 0;

	/* ops: a retarget waits out its chip's delay still heading for
	   where it was going, then turns. Framer froze a value for its
	   delay, and a selection crossing the cluster read as a hitch
	   in every chip that was still moving. */
	$effect(() => {
		const t = targets;
		const now = performance.now();
		t.forEach((row, i) => {
			const fresh = !springs[i];
			if (fresh) {
				springs[i] = KEYS.map(() => ({ v: 0, vel: 0, to: 0, k: 1, c: 1, m: 1, at: 0, nx: null }));
			}
			KEYS.forEach((key, j) => {
				const sp = springs[i][j];
				const want = row[key];
				/* nothing animates on mount — the block is drawn
				   with a selection already made, and a field that
				   assembles itself on page load reads as a loading
				   state rather than as a choice

				   ops: unless the host asks for it with `arrive` —
				   the picker coming back from its cards with a driver
				   just found, where the swell IS the answer — and
				   never for a reader who asked for stillness */
				if ((fresh || !born) && !(arrive && !still)) {
					Object.assign(sp, want, { v: want.to, vel: 0, nx: null });
				} else if (fresh || !born) {
					Object.assign(sp, want, { v: j === 2 || j === 3 ? 1 : 0, vel: 0, to: j === 2 || j === 3 ? 1 : 0 });
					sp.nx = want;
					sp.at = now + row.wait * 1000;
				} else if (still) {
					Object.assign(sp, want, { v: want.to, vel: 0, nx: null });
				} else if (want.to !== (sp.nx ? sp.nx.to : sp.to)) {
					sp.nx = want;
					sp.at = now + row.wait * 1000;
				}
			});
		});
		springs.length = t.length;
		born = true;
		paint();
		wake();
	});

	$effect(() => () => cancelAnimationFrame(raf));

	function wake() {
		if (raf) return;
		last = performance.now();
		raf = requestAnimationFrame(tick);
	}

	function tick(now: number) {
		raf = 0;
		/* a tab that was hidden comes back with one long frame; a
		   quarter of a second is the most one frame may claim */
		const dt = Math.min(0.25, Math.max(0, (now - last) / 1000));
		last = now;
		let busy = false;
		for (const row of springs) {
			row.forEach((sp, j) => {
				if (sp.nx && now >= sp.at) {
					Object.assign(sp, sp.nx);
					sp.nx = null;
				}
				for (let left = dt; left > 1e-6; left -= SLICE) {
					const h = Math.min(left, SLICE);
					const a = (-sp.k * (sp.v - sp.to) - sp.c * sp.vel) / sp.m;
					sp.vel += a * h;
					sp.v += sp.vel * h;
				}
				if (sp.nx) busy = true;
				else if (Math.abs(sp.v - sp.to) < REST[j] && Math.abs(sp.vel) < REST[j] * 20) {
					sp.v = sp.to;
					sp.vel = 0;
				} else busy = true;
			});
		}
		paint();
		if (busy) raf = requestAnimationFrame(tick);
	}

	/* straight onto the button, in Framer's order — translate,
	   scale, rotate — so a frame costs no render */
	function paint() {
		springs.forEach((row, i) => {
			const el = els[i];
			if (!el) return;
			const [x, y, sx, sy, r] = row.map((sp) => sp.v);
			el.style.transform = `translateX(${x.toFixed(2)}px) translateY(${y.toFixed(2)}px) scaleX(${sx.toFixed(4)}) scaleY(${sy.toFixed(4)}) rotate(${r.toFixed(2)}deg)`;
		});
	}

	/* a face that fails to load (a shop's network) leaves the disc
	   its name, on the ink */
	let broken = $state(new Set<string>());
</script>

{#if n > 0}
	<div
		bind:this={wrap}
		class={cn('mag', klass)}
		style:width="{W}px"
		style:height="{H}px"
		style:--chip="{chip}px"
		role="radiogroup"
		aria-label={label}
		data-stroke="on"
	>
		{#each pts as [px, py], i (i)}
			{@const o = options[i]}
			{@const on = i === at}
			{@const face = !!o.image && !broken.has(o.image)}
			<button
				bind:this={els[i]}
				type="button"
				class="mag-chip"
				role="radio"
				aria-checked={on}
				aria-label={o.name}
				title={o.name}
				tabindex={i === (at ?? 0) ? 0 : -1}
				data-on={on || undefined}
				data-face={face || undefined}
				style:left="{px - minX + pad}px"
				style:top="{py - minY + pad}px"
				style:width="{chip}px"
				style:height="{chip}px"
				onclick={() => choose(i)}
				onkeydown={(e) => onKey(e, i)}
			>
				<!-- ── the hover lives on its OWN element ────────
				     The button carries a Framer transform and this
				     carries a CSS one, because they cannot share:
				     CSS `scale` and `transform` are applied in
				     sequence rather than folded together, so a rule
				     here and a spring there fight every frame. Two
				     elements, two transforms, no argument — and it
				     buys the hover its own curve, which it needs,
				     since the spring that moves the field would
				     make a bouncy hover out of a lift that is meant
				     to be felt rather than seen. -->
				<!-- ── the lean lives HERE, not on the button ────
				     The button's transform is Framer's — the field's
				     shove, the swell and the tilt, all on one spring
				     with a delay on it. A cursor-follow on that
				     spring would arrive late and keep arriving after
				     you had gone. The skin is the other element and
				     carries its own transform, which is also where
				     the hover swell already lives. -->
				<span class="mag-skin">
					{#if face}
						<img
							class="mag-mark"
							src={o.image}
							alt=""
							draggable="false"
							onerror={() => (broken = new Set([...broken, o.image ?? '']))}
						/>
					{/if}
					<span class="mag-word" data-len={o.label.length > 7 ? 'long' : o.label.length > 5 ? 'mid' : undefined}
						>{o.label}</span
					>
				</span>
			</button>
		{/each}
	</div>
{/if}

<style>
	/* ── Bencho's tokens, in this panel's words ─────────────────
	   The block's CSS below is Bencho's, and it reads their design
	   tokens. Each is mapped onto the token this panel (app.css)
	   already uses for the same job, here on the block's own root
	   so nothing leaks out:

	     --card       the panel's own --card: the same job, the
	                  surface a card is drawn in, read as it is
	     --fill-slab  left unset, so a disc falls back to --card
	     --ink        --foreground
	     --fill-on    --foreground: the ink a hovered disc is
	                  tinted with (Bencho's falls back to near-black,
	                  which is this panel's light-theme foreground)
	     --font-ui    --font-sans: Rubik, the panel's UI face
	     --pane-edge  --border

	   None is new and none ends -rgb, so nothing is defined fresh. */
	.mag {
		--ink: var(--foreground);
		--fill-on: var(--foreground);
		--font-ui: var(--font-sans);
		--pane-edge: var(--border);
		color: var(--ink);
	}

	/* ══ Magnetic select ════════════════════════════════════════
	   A cluster of chips that get out of the selected one's way.

	   TWO ELEMENTS, TWO TRANSFORMS. The chip is placed by left/top
	   and moved by Framer's transform; the skin inside it carries
	   the CSS hover. They cannot share an element: CSS `scale` and
	   `translate` are applied BEFORE `transform` rather than
	   folded into it, so a rule here and a spring there do not
	   average out, they fight every frame. So nothing in this file
	   may set or transition a transform on .mag-chip, and the
	   transitions below name their properties one at a time —
	   a `transition: all` would sweep the transform up with the
	   colours. */
	.mag {
		position: relative;
		box-sizing: border-box;
		font-family: var(--font-ui);
		flex: none;
	}

	/* the chip is a POSITION and nothing else: no surface, no
	   corner, no colour. Everything you can see is the skin */
	.mag-chip {
		position: absolute;
		padding: 0;
		border: 0;
		background: none;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
		/* ops: the chosen disc swells over its neighbours, never
		   under them */
		z-index: 0;
	}
	.mag-chip[data-on] {
		z-index: 1;
	}

	.mag-skin {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		/* always round, and it is not a knob. A Corner control was
		   here and it earned its removal: at 0 the chips are squares
		   packed 4px apart on a hex lattice, which is a honeycomb
		   made of the one shape that does not tile it — every pair
		   that is not side by side meets corner to flat and the
		   even spacing stops looking even. The tilt gives it away
		   too: a rotated square sweeps a wider box than it occupies
		   and eats the clearance, where a rotated circle is a
		   circle and costs nothing. */
		border-radius: 50%;
		/* ── plain, until it is the one ─────────────────────────
		   An unchosen chip is a blank disc: the slab, which is white
		   on the light theme and the dark theme's own equivalent, so
		   it reads as an empty circle either way rather than as a
		   colour somebody chose. The picture belongs to the answer,
		   not to the options. */
		background: var(--fill-slab, var(--card));
		/* the pictures fill the chip, so they are what the corner
		   cuts — the skin is the only thing that knows it is round */
		overflow: hidden;
		/* ── the hover, borrowed from the search block ───────────
		   Its own note puts it best: it comes up a hair, and it is
		   small enough to be felt rather than seen, because a hover
		   state you NOTICE is a hover state that has said too much.
		   Same 1.045 and the same curve, so the two blocks answer a
		   cursor identically — and the surface answers with it,
		   which is the part that stops 4.5% reading as a twitch.

		   Deliberately not a spring. The field springs; this does
		   not. A hover that bounces is the cursor being celebrated,
		   and the cursor has not done anything yet. */
		/* ── the lean, and nothing else ──────────────────────────
		   One transform, doing one thing. It carried a hover swell
		   as well until that was removed — see the note below.

		   The 260ms is what makes a value changing every frame read
		   as damping rather than as tracking. Same curve and same
		   duration as the search field, because it is the same
		   gesture. */
		transform: translate(var(--lx, 0px), var(--ly, 0px));
		transition:
			transform 220ms cubic-bezier(0.22, 1, 0.36, 1),
			background-color 220ms ease,
			color 220ms ease,
			box-shadow 220ms ease;
	}

	/* ── NOTHING ANSWERS A CURSOR ON ITS OWN ──────────────────
	   There was a swell here: hover a chip and that chip grew
	   4.5%. It is the ordinary thing to do and it is wrong for
	   this component twice over.

	   It is the only per-item response left, and it was the one
	   you could see — a 4.5% swell on a 44px disc reads louder
	   than the whole group leaning two to seven pixels, so the
	   cluster looked like it was answering one chip at a time
	   when the lean had already been made the group's.

	   And it cannot be made group-wide, which is the deeper
	   reason. A lean is a translation: apply it to every chip and
	   the spacing is untouched. A swell is a scale, and scaling a
	   cluster about its centre moves every chip away from every
	   other — 4.5% across a 45px pitch is two pixels of gap
	   opening on a cluster packed one pixel off touching. The
	   gaps have to stay equal, so the only honest answer is that
	   the hover does not resize anything at all.

	   What the cursor still gets is the tone: the chip under it
	   comes up a little, which is a change of ink rather than of
	   geometry and costs the packing nothing.

	   ops: mixed into the slab rather than into transparent, so a
	   hovered disc darkens in place instead of going see-through
	   onto whatever the panel is drawn on. */
	.mag-chip:hover .mag-skin {
		background: color-mix(in srgb, var(--fill-on, #17181a) 12%, var(--fill-slab, var(--card)));
	}

	/* ── the chosen one is the only one with a PICTURE ─────────
	   The others were drained to almost no saturation, which is a
	   photograph you can still see and therefore still read as
	   content — seven pictures, one of them brighter. Off
	   entirely, the cluster is a set of blank discs and one
	   answer, which is what a chooser is.

	   240ms either way, so a selection crossing the cluster is one
	   picture arriving as another leaves rather than a cut.

	   ops: and the picture POPS — it comes up from two thirds of
	   its size on an overshooting curve while the disc's own
	   spring is still swelling, so the face lands a beat after the
	   field does, the way a thing pulled out of a crowd turns
	   round. Its own element, so it fights nobody's transform. */
	.mag-skin .mag-mark {
		opacity: 0;
		transform: scale(0.62);
		transition:
			opacity 220ms ease,
			transform 420ms cubic-bezier(0.34, 1.56, 0.64, 1);
	}

	.mag-chip[data-on] .mag-skin .mag-mark {
		opacity: 1;
		transform: scale(1);
	}

	/* the selected one lifts too — it is a circle you can point
	   at like any other — but its surface is already the ink and
	   has nowhere to go, so only the scale answers

	   ops: here the chosen disc wears a face, and a face on the
	   ink is a hole in the cluster. The ink is for a chosen disc
	   whose picture did not load — and then it is its surface all
	   the time, not just under the cursor, since nothing else
	   would say it is the one. */
	.mag-chip[data-on]:not([data-face]) .mag-skin,
	.mag-chip[data-on]:not([data-face]):hover .mag-skin {
		background: var(--ink);
		color: var(--card);
	}

	[data-stroke='on'] .mag-skin {
		box-shadow: inset 0 0 0 1px var(--pane-edge);
	}

	/* ops: a chosen disc with its face is drawn the way this panel
	   marks every choice — the primary as a ring and a tenth of it
	   as the ground (the card grid's border-primary bg-primary/10),
	   lifted off the cluster by a shadow of its own. Hover changes
	   nothing on it: the face is the answer and has nowhere to go.

	   The rings live on a layer of their own over the picture. An
	   inset shadow is painted under an element's children, so on
	   the skin itself the face covered the ring it was meant to
	   wear — and the keyboard's ring with it. */
	.mag-skin::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: 50%;
		pointer-events: none;
		transition: box-shadow 220ms ease;
	}
	[data-stroke='on'] .mag-chip[data-on][data-face] .mag-skin,
	[data-stroke='on'] .mag-chip[data-on][data-face]:hover .mag-skin {
		background: color-mix(in oklch, var(--primary) 12%, var(--card));
		box-shadow: 0 8px 18px -8px rgb(0 0 0 / 0.45);
	}
	.mag-chip[data-on][data-face] .mag-skin::after {
		box-shadow: inset 0 0 0 2px var(--primary);
	}

	/* the picture IS the chip: it fills the skin and the skin's
	   own corner cuts it, so there is no second radius to keep in
	   agreement with the first */
	.mag-mark {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	/* ops: the name an unchosen disc carries. Over the picture, in
	   the same box, so the two cross on the selection: the name
	   shrinks out as the face pops in. Sized off the disc — a long
	   name a step smaller, never a mid-word break, because a
	   broken Arabic word loses its joins. */
	.mag-word {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 0 calc(var(--chip) * 0.09);
		text-align: center;
		font-size: calc(var(--chip) * 0.235);
		font-weight: 700;
		line-height: 1.05;
		white-space: normal;
		overflow-wrap: normal;
		word-break: keep-all;
		user-select: none;
		transition:
			opacity 180ms ease,
			transform 320ms cubic-bezier(0.22, 1, 0.36, 1);
	}
	.mag-word[data-len='mid'] {
		font-size: calc(var(--chip) * 0.205);
	}
	.mag-word[data-len='long'] {
		font-size: calc(var(--chip) * 0.18);
	}
	.mag-chip[data-on][data-face] .mag-word {
		opacity: 0;
		transform: scale(0.7);
	}

	/* ops: the keyboard's ring, on the disc rather than round the
	   square button it lives in */
	.mag-chip:focus-visible {
		outline: none;
	}
	.mag-chip:focus-visible .mag-skin::after,
	.mag-chip[data-on][data-face]:focus-visible .mag-skin::after {
		box-shadow: inset 0 0 0 2px var(--ring);
	}
	[data-stroke='on'] .mag-chip:focus-visible .mag-skin {
		box-shadow:
			inset 0 0 0 1px var(--pane-edge),
			0 0 0 3px color-mix(in oklch, var(--ring) 35%, transparent);
	}
	[data-stroke='on'] .mag-chip[data-on][data-face]:focus-visible .mag-skin {
		box-shadow:
			0 8px 18px -8px rgb(0 0 0 / 0.45),
			0 0 0 3px color-mix(in oklch, var(--ring) 35%, transparent);
	}

	@media (prefers-reduced-motion: reduce) {
		.mag-skin {
			transition-duration: 160ms;
		}
		.mag-skin .mag-mark,
		.mag-word {
			transition-duration: 120ms;
		}
	}
</style>
