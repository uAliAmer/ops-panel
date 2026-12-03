<!--
  Todo tower — Bencho's block (bencho.dev, MIT per bencho.dev/licence),
  ported from React to Svelte 5 for the packing checklist.

  What changed on the way, so the comments below still tell the truth:
  · The list is the caller's, not the block's. A card is a line of the order,
    `done` comes from PackingPanel's own counts, and the tower only draws
    them: it pulls a card out when its line is packed and drops one back in
    from above when a piece is taken off it again. The demo's refill-itself
    loop is gone — an empty tower here means the parcel is packed.
  · A press that never became a drag ticks the card. Bencho's box is the only
    target on purpose (see .twr-check); a packer with the product in the other
    hand needs the whole brick.
  · The brick is taller and as wide as the panel allows, and carries the
    product photo, the SKU and the piece count — see the note on CH.
  · The solver is in $lib/utils/rigid.ts, unchanged.
-->
<script lang="ts" module>
	export type TowerItem = {
		/** The caller's key for the line; handed back through onTick/onUndo. */
		id: string;
		label: string;
		/** Second, quieter line — the SKU. */
		meta?: string;
		/** «1 / 3» on a line of more than one piece; omitted for a single one. */
		count?: string;
		/** Product photo. null draws a placeholder; undefined draws no slot. */
		image?: string | null;
		/** Packed: the card leaves the tower. */
		done: boolean;
		/** Some pieces counted already — the card offers its undo. */
		started?: boolean;
	};

	/* ops: the most lines the tower takes. PackingPanel keeps its
	   plain list past this — a tower of twenty is taller than the
	   screen. Twelve covers every order of the last two months. */
	export const TOWER_MAX = 12;
</script>

<script lang="ts">
	import { onDestroy, untrack, type Snippet } from 'svelte';
	import { Check, Package, Undo2 } from '@lucide/svelte';
	import { haptic } from '$lib/utils/haptic';
	import {
		box,
		clamp,
		massOf,
		release,
		remove,
		step,
		steer,
		stillness,
		world,
		type Body,
		type World
	} from '$lib/utils/rigid';

	type Props = {
		items: TowerItem[];
		onTick: (id: string) => void;
		onUndo?: (id: string) => void;
		onImage?: (e: Event, src: string) => void;
		/** ops: drawn on the empty ground once the last card has left. */
		empty?: Snippet;
		gravity?: number;
		/* ops: 12, not Bencho's 45. Slip also sets how crooked the
		   tower stands at rest and how hard a pulled card scrapes the
		   ones above it, and a packer must be able to read every card
		   that is still to pack — a card knocked onto its side is a
		   name turned ninety degrees. Low slip keeps the tower straight
		   and the collapse gentle; the hand can still throw one. */
		slip?: number;
	};
	let { items, onTick, onUndo, onImage, empty, gravity = 50, slip = 12 }: Props = $props();

	/* ══ Todo tower ════════════════════════════════════════════
	   A list stacked like bricks, under gravity. Check one off and
	   it is pulled out; take one out by hand and the rest come
	   down after it. Pick anything up off the floor and put it
	   back, or throw it.

	   ── THE CARDS ARE RIGID BODIES NOW, AND THEY TURN ────────
	   The version before this was bodies too, but only x and y:
	   a card could slide off another and drop, and it dropped
	   level, because nothing in it knew what an angle was. What
	   was asked for next is the part that model could not fake —
	   a card that is mostly hanging off the one under it TIPS,
	   turning about the edge it was resting on, and goes over
	   onto the floor on its side.

	   That is torque, and torque needs a real solver, so the
	   physics moved out to lab/rigid.ts: rotated boxes, contacts
	   clipped to the faces that are actually touching, friction,
	   and impulses solved together so a stack can stand. Nothing
	   in this file decides that a card tips. It tips because its
	   centre of mass is past the edge of its support and gravity
	   does the rest.

	   ── THE WHOLE CARD IS THE ROOM ───────────────────────────
	   The block keeps its own fixed box — the wall fits and
	   scales a block by that box, and a component that grew to
	   its stage would feed back into its own scale forever. But
	   the WORLD is not the box. The floor and walls are measured
	   off the stage the block is drawn in — the grey card on the
	   wall, the big stage in the overlay — and converted into the
	   block's own pixels, so a card can be thrown into a corner
	   of the grey that the tower's box never reached. Anywhere
	   without a stage around it (a search thumbnail, a board on
	   the canvas) the world falls back to the box itself.

	   ops: here the block is its own stage — the grey ground is
	   drawn by .twr itself, and its width is the panel's, read
	   off the element rather than fixed at 300 — so the room is
	   the box less INSET, which is the same arithmetic. */

	/* ── the brick ──────────────────────────────────────────────
	   Bigger than it was (170x30) and fewer of them: a card has to
	   be large enough to read as an object that can fall over
	   rather than a line of type that moves.

	   ops: 54 tall, not 46, because a packing card carries two
	   lines — the product and its SKU — beside a photo of it: a
	   packer finds the thing on the shelf by its picture before
	   its name. And as wide as the panel lets it be, up to CW_MAX,
	   because Arabic product names are long and the sheet is the
	   width of the screen; a 206px card cut every one of them. */
	const CH = 54;
	const HH = CH / 2;
	const CW_MIN = 220;
	const CW_MAX = 460;
	const MAX = TOWER_MAX;

	/* ── the block's own box — what the wall measures and scales ──
	   The height follows the count, because the box is the tower's
	   room wherever there is no stage around it to measure: a board
	   on the bench, a search thumbnail. At a fixed 320 a tower of
	   eight (368 of card) did not fit in its own world, the walls
	   closed on it, and it stood there squashed and shivering.
	   Six is 276 and still leaves the default box at 320, so the
	   shape of the block on the wall has not moved.

	   ops: the floor of it is three cards' worth, not 320 — the
	   packed list sits under the tower, and a two-line parcel did
	   not need a third of the screen to stand in. */
	const BASE_H = 3 * CH + 40;
	const boxH = (n: number) => Math.max(BASE_H, n * CH + 40);

	/* air between the grey card's edge and the walls, so a card
	   against the side is not cut by the card's rounded corner */
	const INSET = 10;

	/* gravity, px/s² */
	const grav = (v: number) => 900 + (clamp(v, 0, 100) / 100) * 3300;

	/* ── no bounce, and no knob for it ─────────────────────────
	   These are blocks. A card landing back on the tower came off
	   it again, and at any setting that could be seen that read as
	   rubber rather than as a brick settling onto a brick. Nothing
	   keeps any speed off an impact; the landing is the end. */
	const RESTITUTION = 0;

	/* Slip is friction, turned over — 0 is a grippy card that
	   stays where it lands, 100 is one that skates — and it sets
	   how crooked the tower is stacked to begin with. */
	const frictionOf = (sl: number) => 0.85 - sl * 0.65;

	/* ── the fixed step ─────────────────────────────────────────
	   The solver runs at 240Hz whatever the display does. A stack
	   is a set of contacts being held up by impulses, and a long
	   step lets a card sink far enough in one go that the solver
	   spends the next ten pushing it back out — which is a tower
	   that shivers. Small steps are what let it stand still. */
	const DT = 1 / 240;
	const MAXSTEPS = 16;

	/* at rest when every card is this slow for this many steps */
	const REST_V = 6;
	const REST_W = 0.04;
	const REST_N = 60;

	const GRAB = 4;
	const VMAX = 1800;

	/* how hard pulling one out scrapes the ones above it */
	const SCRAPE = 150;

	/* written down, not rolled: every copy of the block on a wall
	   has to draw the same tower standing still */
	const LEAN = [-0.42, 0.68, -0.15, 0.51, -0.86, 0.24, 0.73, -0.57];

	type Room = { l: number; r: number; top: number; floor: number };
	type Pose = { id: number; x: number; y: number; a: number };

	/* WALL ids sit well clear of the cards' */
	const FLOOR = 100, LEFT = 101, RIGHT = 102, ROOF = 103;

	/* ops: a card's body id is its line's place in `items`, so the
	   ids stay small (under FLOOR) and stable for as long as the
	   panel is open — PackingPanel never reorders its lines. */
	const tower = (ids: number[], sl: number, fr: number, hw: number, lift = 0): Body[] =>
		ids.map((id, i) =>
			box(
				id,
				LEAN[i % LEAN.length] * sl * 16,
				/* TODOS[0] reads first, so it is the card on TOP */
				HH + (ids.length - 1 - i) * CH + lift,
				hw,
				HH,
				fr
			)
		);

	const n = $derived(Math.min(items.length, MAX));
	const sl = $derived(clamp(slip, 0, 100) / 100);
	const fr = $derived(frictionOf(sl));
	const still = stillness();

	/* the box: as wide as it is drawn, as tall as the count needs */
	let wrap = $state<HTMLDivElement | undefined>();
	let W = $state(0);
	const H = $derived(boxH(n));
	const CW = $derived(clamp(W - 2 * INSET - 48, CW_MIN, Math.min(CW_MAX, Math.max(CW_MIN, W - 2 * INSET))));
	const HW = $derived(CW / 2);
	/* a resize only stands a new tower when the brick would really
	   change size, not on every pixel of a window being dragged */
	const cwStep = $derived(Math.round(CW / 24));

	/* Not $state: the solver mutates these in place 240 times a
	   second, and a proxy around them would be both slow and a
	   different object from the one the arbiters remember. */
	let W0: World = world(grav(50), RESTITUTION);
	let poses = $state.raw<Pose[]>([]);
	/* ops: a list, where Bencho had one. Its strike refused while a
	   card was still sliding out; a packer ticks two lines in a
	   breath, and every tick has to land. */
	let going = $state.raw<Pose[]>([]);
	let hand = $state<number | null>(null);

	let room: Room = { l: -150, r: 150, top: 320, floor: 0 };
	let raf = 0;
	let running = false;
	let calm = 0;
	let lastHit = 0;
	let grip: {
		id: number;
		/* where on the card it was taken hold of, in the card's
		   own frame */
		lx: number;
		ly: number;
		ox: number;
		oy: number;
		tx: number;
		ty: number;
		/* the pointer's velocity in world px/s, smoothed */
		vx: number;
		vy: number;
		t: number;
		live: boolean;
	} | null = null;

	function draw() {
		poses = W0.bodies
			.filter((b) => b.id < FLOOR)
			.map((b) => ({ id: b.id, x: b.x, y: b.y, a: b.a }));
	}

	/* ── the room ─────────────────────────────────────────────
	   Screen to the block's own pixels: the stage's edges, taken
	   relative to the block's box and divided by the scale the
	   wall drew it at. y is measured UP from the box's bottom. */
	function measure() {
		const el = wrap;
		if (!el) return;
		const k = el.getBoundingClientRect().width / el.offsetWidth || 1;
		const me = el.getBoundingClientRect();
		const stage = el.closest('.twr-stage');
		const s = stage ? stage.getBoundingClientRect() : me;
		const inset = stage ? INSET : 0;
		/* never smaller than the block's own box. While the overlay
		   opens, the stage starts at the size of the wall's card
		   and grows round a block already drawn big — for those
		   frames the "room" is narrower and lower than the tower
		   standing in it, and a ceiling built there came down
		   through the top card and shoved it off sideways.

		   ops: the box's own width is W less the inset here, since
		   the box IS the stage — a floor never narrower than the
		   brick, so a card is never wedged between the walls. */
		const half = Math.max(HW + 2, W / 2 - inset);
		room = {
			l: Math.min(-half, (s.left - me.left) / k - W / 2 + inset),
			r: Math.max(half, (s.right - me.left) / k - W / 2 - inset),
			top: Math.max(H - inset, (me.bottom - s.top) / k - inset),
			floor: Math.min(0, (me.bottom - s.bottom) / k) + inset
		};
	}

	/* ── the floor, the walls and the ceiling ─────────────────
	   Moved in place, never replaced. The solver remembers each
	   contact between one step and the next, keyed by the two
	   bodies in it, and that memory is what lets a stack stand
	   still; a floor rebuilt as a new object on every resize
	   threw it away and the tower crept. Returns whether
	   anything actually moved, so a resize that changed nothing
	   does not wake a tower at rest. */
	function walls() {
		const { l, r, top, floor } = room;
		const wide = r - l + 400;
		const tall = top - floor + 400;
		const mid = (l + r) / 2;
		const T = W0;
		const want: [number, number, number, number, number][] = [
			[FLOOR, mid, floor - 100, wide / 2, 100],
			[LEFT, l - 100, floor + tall / 2 - 200, 100, tall / 2],
			[RIGHT, r + 100, floor + tall / 2 - 200, 100, tall / 2],
			[ROOF, mid, top + 100, wide / 2, 100]
		];
		let moved = false;
		for (const [id, x, y, hw, hh] of want) {
			const b = T.bodies.find((c) => c.id === id);
			if (!b) {
				T.bodies.push(box(id, x, y, hw, hh, fr, 0));
				moved = true;
			} else if (Math.abs(b.x - x) + Math.abs(b.y - y) + Math.abs(b.hw - hw) + Math.abs(b.hh - hh) > 0.5) {
				Object.assign(b, { x, y, hw, hh, friction: fr });
				moved = true;
			}
		}
		if (!moved) return false;
		/* a card left outside a room that just shrank is put back
		   inside it, or the wall would appear through it */
		for (const b of T.bodies) {
			if (b.id >= FLOOR) continue;
			b.x = clamp(b.x, l + HW, r - HW);
			b.y = clamp(b.y, floor + HH, top - HH);
		}
		return true;
	}

	function run() {
		if (running) return;
		running = true;
		calm = 0;
		let prev = 0;
		let acc = 0;

		/* ops: Bencho's hit had its sound taken out and was left
		   listening to nothing. On a phone a hard landing is now a
		   tick under the thumb — the one sense the tower did not
		   reach yet. */
		const hit = (v: number) => {
			const now = performance.now();
			if (v > 700 && now - lastHit > 180) {
				lastHit = now;
				haptic(6);
			}
		};

		const tick = (t: number) => {
			/* the LIVE world, every frame. A knob that rebuilds the
			   tower swaps the world out from under a running loop, and
			   a loop holding the old one simulated a tower nobody
			   could see while the new one hung in the air */
			const T = W0;
			acc += prev ? Math.min((t - prev) / 1000, MAXSTEPS * DT) : DT;
			prev = t;
			const g = grip;
			/* a pointer that has stopped sends no events at all, so its
			   last speed would otherwise be kept forever and carry the
			   card on past a hand that is standing still */
			if (g && t - g.t > 34) {
				g.vx *= 0.4;
				g.vy *= 0.4;
			}
			let steps = 0;
			while (acc >= DT && steps < MAXSTEPS) {
				if (g && g.live) {
					const b = T.bodies.find((c) => c.id === g.id);
					if (b) {
						/* the hand steers the card toward where the pointer
						   holds it — with a capped pull, and never further
						   into anything it is already pressed against. See
						   steer() in rigid.ts for the tower it used to
						   explode. */
						const c = Math.cos(b.a), s = Math.sin(b.a);
						const px = g.tx - (c * g.lx - s * g.ly);
						const py = g.ty - (s * g.lx + c * g.ly);
						/* and the pointer's own speed, so the card moves WITH
						   the hand instead of chasing where it last was */
						steer(T, b, px, py, DT, { tvx: g.vx, tvy: g.vy });
					}
				}
				step(T, DT, hit);
				acc -= DT;
				steps++;
			}

			let moving = !!(g && g.live);
			for (const b of T.bodies) {
				if (b.id >= FLOOR) continue;
				/* a last net under the solver: a card that ever goes
				   non-finite is put back in the room rather than being
				   lost for good — invisible and impossible to pick up */
				if (!Number.isFinite(b.x + b.y + b.a + b.vx + b.vy + b.w)) {
					const { l, r, top } = room;
					Object.assign(b, { x: clamp(0, l + HW, r - HW), y: top - HH, a: 0, vx: 0, vy: 0, w: 0 });
					for (const [k, arb] of T.arbiters) if (arb.a === b || arb.b === b) T.arbiters.delete(k);
				}
				if (Math.hypot(b.vx, b.vy) > REST_V || Math.abs(b.w) > REST_W) moving = true;
			}
			calm = moving ? 0 : calm + steps;
			draw();

			if (calm < REST_N) {
				raf = requestAnimationFrame(tick);
				return;
			}
			for (const b of T.bodies) {
				b.vx = 0;
				b.vy = 0;
				b.w = 0;
			}
			running = false;
			raf = 0;
		};
		raf = requestAnimationFrame(tick);
	}

	/* reduced motion: the same world, settled at once and drawn
	   where it ends up, with nothing seen in between */
	function settle() {
		const T = W0;
		for (let i = 0; i < 2400; i++) step(T, DT);
		for (const b of T.bodies) {
			b.vx = 0;
			b.vy = 0;
			b.w = 0;
		}
		draw();
	}

	const go = () => (still ? settle() : run());

	/* ops: the lines still to pack, top of the order first */
	const pendingIds = () => items.slice(0, MAX).flatMap((it, i) => (it.done ? [] : [i]));

	/* ── build, and rebuild when a knob moves ─────────────────
	   Count and Slip change what the tower IS, so they stand a
	   fresh one up. Gravity and Bounce are properties of the
	   world and are simply handed to it.

	   ops: and so does the brick's width, which follows the panel
	   — a card cannot change size in the solver's hands. */
	function build() {
		if (!wrap || W <= 0) return;
		cancelAnimationFrame(raf);
		running = false;
		detach();
		grip = null;
		measure();
		const T = world(grav(gravity), RESTITUTION);
		/* ops: stood on the room's floor, which is INSET above the
		   box's bottom here rather than at it */
		T.bodies = tower(pendingIds(), sl, fr, HW, room.floor);
		W0 = T;
		walls();
		going = [];
		hand = null;
		draw();
	}

	/* what the standing tower was built for; anything else about
	   the box changing only moves the walls */
	let built = '';
	$effect(() => {
		const sig = `${n}|${sl}|${cwStep}`;
		const w = W;
		untrack(() => {
			if (w <= 0 || !wrap) return;
			if (sig !== built) {
				built = sig;
				build();
				return;
			}
			measure();
			if (walls()) go();
		});
	});

	$effect(() => {
		W0.gravity = grav(gravity);
	});

	/* the stage changes size with the window and while the
	   overlay opens round it; the room follows */
	$effect(() => {
		const el = wrap;
		if (!el) return;
		const ro = new ResizeObserver(() => {
			W = el.offsetWidth;
		});
		ro.observe(el);
		W = el.offsetWidth;
		return () => ro.disconnect();
	});

	onDestroy(() => {
		cancelAnimationFrame(raf);
		running = false;
		detach();
	});

	/* ── the list fills itself back up ────────────────────────
	   A block that can be emptied and not filled works once, and
	   the wall plays every card's demo unattended. The new tower
	   arrives from above and lands.

	   ops: not here. An emptied tower is a packed parcel, and a
	   list that refilled itself would be telling the packer to
	   start again. What arrives from above instead is a single
	   card whose line had a piece taken back off it (see
	   reconcile): it drops onto the tower the way the refill did. */

	/* ops: the tower follows the caller's counts. A line packed
	   leaves; a line unpacked comes back; nothing else moves. */
	$effect(() => {
		const want = items.slice(0, MAX).map((it) => !it.done);
		untrack(() => reconcile(want));
	});

	function reconcile(want: boolean[]) {
		const T = W0;
		/* not stood up yet — build() reads `done` itself */
		if (!T.bodies.some((b) => b.id >= FLOOR)) return;
		for (const b of [...T.bodies]) {
			if (b.id >= FLOOR) continue;
			if (!want[b.id]) strike(b.id);
		}
		for (let id = 0; id < want.length; id++) {
			if (!want[id] || T.bodies.some((b) => b.id === id)) continue;
			dropIn(id);
		}
	}

	/* everything resting above the one that left gets a shove as
	   it goes — a brick does not leave a stack politely */
	function scrape(gone: Body) {
		for (const c of W0.bodies) {
			if (c.id >= FLOOR || c.id === gone.id || c.y <= gone.y) continue;
			const far = Math.max(1, (c.y - gone.y) / CH);
			c.vx += ((Math.random() * 2 - 1) * (0.3 + sl) * SCRAPE) / far;
		}
	}

	function strike(id: number) {
		const T = W0;
		const b = T.bodies.find((c) => c.id === id);
		if (!b) return;
		/* ops: a card cannot be packed out of a hand that is still
		   carrying it — let go of it first */
		if (grip?.id === id) {
			detach();
			grip = null;
			hand = null;
			T.held = null;
		}
		going = [...going.filter((g) => g.id !== id), { id: b.id, x: b.x, y: b.y, a: b.a }];
		scrape(b);
		remove(T, id);
		draw();
		go();
		window.setTimeout(() => (going = going.filter((g) => g.id !== id)), still ? 0 : 320);
	}

	/* ops: a line unpacked comes back from above, the way Bencho's
	   refill did, and lands on whatever is standing */
	function dropIn(id: number) {
		measure();
		const T = W0;
		const { l, r, top } = room;
		going = going.filter((g) => g.id !== id);
		T.bodies.push(box(id, clamp(LEAN[id % LEAN.length] * sl * 16, l + HW, r - HW), top - HH - 2, HW, HH, fr));
		draw();
		go();
	}

	/* ── the hand ─────────────────────────────────────────────
	   Screen to world: the pointer's offset inside the block's
	   box, divided by the drawn scale, y turned upright. */
	function local(x: number, y: number) {
		const el = wrap!;
		const r = el.getBoundingClientRect();
		const k = r.width / el.offsetWidth || 1;
		return { x: (x - r.left) / k - W / 2, y: (r.bottom - y) / k, k };
	}

	/* ── WHICH card a press is for is asked of the WORLD ───────
	   It was the card's own element that listened, and a card
	   lying on its side is a 46px sliver — 37 on the wall — so a
	   press that looked like it was on it could land a hair off
	   and pick up nothing. The press is heard by the whole stage
	   now and the solver's own boxes answer it, each grown by a
	   few screen pixels of reach, nearest edge wins and the one
	   drawn on top breaks a tie. */
	const REACH = 12;
	function pick(px: number, py: number, k: number) {
		let best: Body | null = null;
		let near = REACH / k;
		for (const b of W0.bodies) {
			if (b.id >= FLOOR) continue;
			const dx = px - b.x, dy = py - b.y;
			const c = Math.cos(-b.a), s = Math.sin(-b.a);
			const ox = Math.max(0, Math.abs(c * dx - s * dy) - HW);
			const oy = Math.max(0, Math.abs(s * dx + c * dy) - HH);
			const d = Math.hypot(ox, oy);
			if (d < near || (d === near && best && b.id > best.id)) {
				near = d;
				best = b;
			}
		}
		return best;
	}

	function take(e: PointerEvent) {
		if (e.button !== 0 || hand !== null || grip) return;
		/* a checkbox is a checkbox, and the stage's own buttons
		   are not the tower's to take */
		if ((e.target as HTMLElement).closest('button')) return;
		if (!wrap) return;
		measure();
		const p = local(e.clientX, e.clientY);
		const b = pick(p.x, p.y, p.k);
		if (!b) return;
		const dx = p.x - b.x, dy = p.y - b.y;
		const c = Math.cos(-b.a), s = Math.sin(-b.a);
		grip = {
			id: b.id,
			lx: c * dx - s * dy,
			ly: s * dx + c * dy,
			ox: e.clientX,
			oy: e.clientY,
			tx: p.x,
			ty: p.y,
			vx: 0,
			vy: 0,
			t: e.timeStamp,
			live: false
		};
		/* the window hears the rest of the gesture, so it cannot be
		   lost to a capture that failed or a pointer that left the
		   card, the stage or the page */
		bound = { move, drop };
		window.addEventListener('pointermove', move);
		window.addEventListener('pointerup', drop);
		window.addEventListener('pointercancel', cancel);
	}

	function move(e: PointerEvent) {
		const g = grip;
		if (!g) return;
		const p = local(e.clientX, e.clientY);
		const { l, r, top, floor } = room;
		const nx = clamp(p.x, l, r), ny = clamp(p.y, floor, top);
		const dt = Math.max(4, e.timeStamp - g.t) / 1000;
		/* smoothed, because pointer events arrive unevenly and one
		   late event would read as a sudden stop */
		g.vx = g.vx * 0.5 + ((nx - g.tx) / dt) * 0.5;
		g.vy = g.vy * 0.5 + ((ny - g.ty) / dt) * 0.5;
		g.t = e.timeStamp;
		g.tx = nx;
		g.ty = ny;
		if (!g.live) {
			if (Math.hypot(e.clientX - g.ox, e.clientY - g.oy) < GRAB) return;
			g.live = true;
			hand = g.id;
			const b = W0.bodies.find((c) => c.id === g.id);
			if (b) {
				/* ── in the hand it is HEAVY, not immovable ─────────
				   It was weightless-and-unstoppable, and a hand that
				   cannot be stopped ploughs: carried through the foot
				   of the tower it scooped the whole stack up and threw
				   it. Four cards' weight, with its speed set toward the
				   pointer every step, still clears a path — but the
				   cards it meets are shoved rather than launched, and
				   the floor and walls stop it like anything else. */
				const m = massOf(HW, HH);
				b.invM = m.invM * 0.25;
				b.invI = m.invI * 0.25;
				/* ── it slides on walls, it grips cards ─────────────
				   The world knows which body is in the hand, and uses
				   that to make it frictionless against the floor and
				   walls (so a card on its end does not jam on the wall
				   it is lifted along) while cards stacked on it grip
				   hard and come with it. See CARRY in rigid.ts. */
				W0.held = g.id;
				/* ── the SHORT way back to level ────────────────────
				   A card that tumbled can be carrying an angle of
				   several whole turns, and levelling that out spun it
				   through every one of them — straight through the
				   pile, looking like the card would not come away.
				   Wrapped to within half a turn, a card on its side
				   turns a quarter and one upside down turns a half.
				   The grip point is re-read in the wrapped frame so
				   the card does not jump under the finger. */
				const wrapped = b.a - Math.round(b.a / (2 * Math.PI)) * 2 * Math.PI;
				b.a = wrapped;
				scrape(b);
			}
			run();
		}
	}

	/* the pair actually attached, so taking them off never
	   misses because a render made new functions in between —
	   (ops: a Svelte component's functions are made once, so
	   this is belt and braces here; kept so detach() reads the
	   same as the gesture it undoes) */
	let bound: { move: (e: PointerEvent) => void; drop: (e: PointerEvent) => void } | null = null;

	function detach() {
		const on = bound;
		bound = null;
		if (on) {
			window.removeEventListener('pointermove', on.move);
			window.removeEventListener('pointerup', on.drop);
			window.removeEventListener('pointercancel', cancel);
		}
	}

	/* ops: a cancelled gesture (the sheet closing, a system
	   gesture) lets go like a drop but never counts as a tap */
	function cancel() {
		if (grip && !grip.live) grip = null;
		drop();
	}

	function drop() {
		detach();
		const g = grip;
		grip = null;
		if (!g) return;
		if (!g.live) {
			/* ops: a press that never moved far enough to be a drag
			   is a tap on the card, and a tap packs a piece — the
			   whole brick is the target, not only its box */
			const line = items[g.id];
			if (line) onTick(line.id);
			return;
		}
		hand = null;
		W0.held = null;
		const b = W0.bodies.find((c) => c.id === g.id);
		if (b) {
			/* its weight comes back and it keeps the speed the hand
			   gave it — which is what makes a flick a throw */
			Object.assign(b, massOf(HW, HH));
			release(b);
			b.vx = clamp(b.vx, -VMAX, VMAX);
			b.vy = clamp(b.vy, -VMAX, VMAX);
		}
		go();
	}

	/* centre-based and upright: the solver's y is up and its angle
	   counter-clockwise, the page's are neither */
	const place = (p: Pose) =>
		`translate(${p.x.toFixed(2)}px, ${(-(p.y - HH)).toFixed(2)}px) rotate(${(-p.a).toFixed(4)}rad)`;

	/* by id, always, so a node is never reordered and a card in
	   your hand keeps its identity through every collapse around
	   it — and (ops) one keyed list for the standing and the
	   leaving, so the card that leaves is the same element that
	   stood, and its slide-out is a transition rather than a new
	   node appearing already gone */
	const rows = $derived(
		[
			...poses.map((p) => ({ ...p, out: false })),
			...going.filter((g) => !poses.some((p) => p.id === g.id)).map((g) => ({ ...g, out: true }))
		].sort((a, b) => a.id - b.id)
	);
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="twr twr-stage"
	data-stroke="on"
	bind:this={wrap}
	style="height: {H}px"
	onpointerdown={take}
>
	<ul class="twr-pile" aria-label="المنتجات المتبقية">
		{#each rows as p (p.id)}
			{@const line = items[p.id]}
			{#if line}
				<li
					class="twr-row"
					data-out={p.out || undefined}
					data-hand={hand === p.id || undefined}
					style="width: {CW}px; height: {CH}px; margin-left: {-HW}px; transform: {place(p)}"
				>
					<div class="twr-card" title={line.label}>
						<button
							type="button"
							class="twr-check"
							aria-label="تجهيز: {line.label}"
							onclick={() => onTick(line.id)}
						>
							<Check size={14} strokeWidth={2} />
						</button>
						{#if line.image !== undefined}
							<button
								type="button"
								class="twr-thumb"
								aria-label="عرض الصورة"
								tabindex={line.image ? 0 : -1}
								onclick={(e) => {
									if (line.image) onImage?.(e, line.image);
								}}
							>
								{#if line.image}
									<img src={line.image} alt="" draggable="false" />
								{:else}
									<Package size={18} strokeWidth={1.75} />
								{/if}
							</button>
						{/if}
						<span class="twr-text">
							<span class="twr-name">{line.label}</span>
							{#if line.meta}<span class="twr-meta">{line.meta}</span>{/if}
						</span>
						{#if line.count}
							<span class="twr-count" data-started={line.started || undefined}>{line.count}</span>
						{/if}
						{#if line.started && onUndo}
							<button
								type="button"
								class="twr-undo"
								aria-label="تراجع قطعة"
								title="تراجع قطعة"
								onclick={() => onUndo(line.id)}
							>
								<Undo2 size={15} strokeWidth={2} />
							</button>
						{/if}
					</div>
				</li>
			{/if}
		{/each}
	</ul>
	{#if empty && !rows.length && W > 0}
		<div class="twr-empty">{@render empty()}</div>
	{/if}
</div>

<style>
	/* ── Bencho's tokens, in this panel's words ─────────────────
	   The block's CSS below is Bencho's, and it reads their design
	   tokens. Each is mapped onto the token this panel (app.css)
	   already uses for the same job, here on the block's own root
	   so nothing leaks out:

	     --card       the panel's own --card: the same job, the
	                  surface a card is drawn in, read as it is
	     --fill-slab  left unset, so the brick falls back to --card
	     --ink        --foreground
	     --ink-2      --card-foreground: words on a card
	     --ink-4      --muted-foreground: a line struck through
	     --on-ink     --primary-foreground: the tick on a filled box
	     --pane-edge  --border
	     --focus      --ring

	   Two have no word in this panel and are defined here:
	     --ink-rgb    --foreground as three bare numbers, comma-
	                  separated, because the CSS builds the comma
	                  form of rgba() from it (and again for
	                  the dark theme's foreground, below)
	     --fill-on    the ticked box's fill: the emerald the
	                  packing list already marks a packed line with,
	                  so a tick in the tower and a row under «جاهز»
	                  are the same colour */
	.twr {
		--ink: var(--foreground);
		--ink-2: var(--card-foreground);
		--ink-4: var(--muted-foreground);
		--ink-rgb: 10, 10, 10;
		--on-ink: var(--primary-foreground);
		--pane-edge: var(--border);
		--focus: var(--ring);
		--fill-on: var(--color-emerald-500, #10b981);
	}
	:global(.dark) .twr {
		--ink-rgb: 241, 242, 245;
	}

	/* and the tower's bricks, by outline for the same reason the
	   card stack's are: they carry a box-shadow of their own, and
	   a 1px spread shadow in the same declaration would replace it
	   rather than join it.

	   ops: Stroke is on for good here — data-stroke="on" sits on
	   the block's own root — because every surface in this panel
	   draws its hairline, and a borderless brick on the grey read
	   as a hole in it. */
	[data-stroke='on'] .twr-card {
		outline: 1px solid var(--pane-edge);
		outline-offset: -1px;
	}

	/* ══ Todo tower ═════════════════════════════════════════════
	   A list stacked like bricks, under gravity. The physics is in
	   Tower.tsx — free bodies in a box with a floor, not a column
	   of slots — and what is here is the brick: what a row is made
	   of, how it is pulled out, and the dent a landing puts in it.

	   Every position in this block comes from the loop. There is no
	   layout: the cards are absolutely placed by their own
	   coordinates and the DOM order never changes. */
	.twr {
		position: relative;
		-webkit-user-select: none;
		user-select: none;
	}

	/* ops: the grey card the block stands on at Bencho is the
	   block's own ground here — the muted surface, with the
	   panel's radius — and the room is measured off it (see
	   measure()). Physical left/right throughout this block on
	   purpose: the solver's x runs left to right in any language. */
	.twr-stage {
		width: 100%;
		border-radius: calc(var(--radius) + 4px);
		background: var(--muted);
		box-shadow: inset 0 0 0 1px var(--pane-edge);
		overflow: hidden;
		direction: ltr;
	}

	/* the pile is the floor's coordinate frame and nothing else —
	   a card's y is measured up from its bottom edge */
	.twr-pile {
		position: absolute;
		inset: 0;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	/* ── the row is the BODY, the card inside it is the thing ──
	   The split is load-bearing. The row's transform is rewritten
	   every frame by the loop — or by the hand, when there is one
	   on it — so nothing in this sheet may touch that property.
	   The card carries everything the loop does not: the dent on
	   landing and the slide out of the block, on `translate`,
	   `rotate` and `scale`, which are their own properties and
	   compose with a transform instead of replacing it.

	   Centred on the box, so a card's x of 0 is the middle of the
	   block and the lean is symmetrical about it. */
	.twr-row {
		position: absolute;
		left: 50%;
		bottom: 0;
		/* width, height and the centring margin come from the component, which owns the brick size */
		/* ── a row is something you can pick up ───────────────────
		   Which means the browser must not also try to scroll the
		   page with the same finger. The honest cost: on a touch
		   screen a finger that lands on the pile cannot flick the
		   wall. Every draggable block here makes that trade. */
		touch-action: none;
	}

	.twr-card {
		display: flex;
		align-items: center;
		gap: 12px;
		height: 100%;
		padding: 0 16px;
		border-radius: 10px;
		background: var(--fill-slab, var(--card));
		/* about its own middle, where the row turns it — the slide
		   out of the block rotates with the card, not away from it */
		transform-origin: 50% 50%;
		cursor: grab;
		/* ops: the words are Arabic, so the card reads right to
		   left even though the stage around it does not */
		direction: rtl;
		/* ── FLAT, and the edge is Stroke's to draw ───────────────
		   There were four layers here — two inset highlights and two
		   drop shadows — on the argument that six identical
		   rectangles lying on each other have to stay six, and that
		   light and dark each need their own answer: the shadow in
		   one, the lit rim in the other.

		   Both are always present, which is the fault: a card carried
		   its own edge and its own lift whatever the panel said, so
		   Stroke off still drew a hairline of white along every top
		   and a shadow under every card. A switch that cannot turn
		   something off is a switch reporting a state it is not
		   producing — the same fault the tilt card had.

		   So the cards are flat, and the only edge on this block is
		   the one `[data-stroke="on"]` draws. What separates them
		   when it is off is the seam of ground between them, which is
		   what a stack of flat cards looks like. */
		/* the slide out. NOT transform — see the note above. */
		transition:
			translate 220ms cubic-bezier(0.22, 1, 0.36, 1),
			rotate 220ms cubic-bezier(0.22, 1, 0.36, 1),
			opacity 220ms ease 160ms;
	}

	/* ops: 10px between the pieces of a card that carries five of
	   them, where Bencho's two had 12 */
	.twr-card {
		gap: 10px;
		padding: 0 12px;
	}

	/* ── pulled out of the pile ────────────────────────────────
	   It goes sideways and it goes AFTER the tick, by 90ms — long
	   enough to see the box fill, short enough that it still reads
	   as one gesture. The pile does not wait for it: whatever was
	   resting on it lost its support on the same frame. */
	.twr-row[data-out] .twr-card {
		translate: 118% 0;
		rotate: 5deg;
		opacity: 0;
		transition-delay: 90ms, 90ms, 150ms;
	}

	/* a card on its way out is not there to be pressed */
	.twr-row[data-out] {
		pointer-events: none;
	}

	/* ── in hand ───────────────────────────────────────────────
	   Off the pile, so it casts what a thing held above a surface
	   casts: further, softer and wider than the tight shadow a
	   brick resting on a brick has. The lift is two pixels and it
	   rides `translate`, because the row's own transform is the
	   pointer's while this is on.

	   No hover state anywhere in this block, on purpose. A row
	   that lit up under the cursor would be promising something
	   the row does not do; what it does is come away in your hand,
	   and the cursor says so. */
	.twr-row[data-hand] {
		z-index: 3;
	}

	.twr-row[data-hand] .twr-card {
		cursor: grabbing;
		/* the lift stays and the shadow under it does not — a held
		   card says it is held by being off the pile and by the
		   cursor, which is the whole of what flat leaves it */
		translate: 0 -2px;
	}

	/* ── the box, and it is deliberately quiet ─────────────────
	   There is a checklist block on this bench and it is about the
	   box: the swell, the tick, the rule drawn through the words.
	   This one is about what happens to everything else, so the
	   box is the smallest thing that can still be pressed. */
	.twr-check {
		flex: none;
		width: 19px;
		height: 19px;
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: 6px;
		background: transparent;
		box-shadow: inset 0 0 0 1.5px rgba(var(--ink-rgb), 0.22);
		color: var(--on-ink);
		cursor: pointer;
		transition:
			background-color 160ms ease,
			box-shadow 160ms ease;
	}

	/* ops: the svg is lucide's own component, outside this file's
	   scope, so it is reached through :global */
	.twr-check :global(svg) {
		opacity: 0;
		transition: opacity 160ms ease;
	}

	.twr-check:hover {
		box-shadow: inset 0 0 0 1.25px rgba(var(--ink-rgb), 0.38);
	}

	.twr-row[data-out] .twr-check {
		background: var(--fill-on, var(--ink));
		box-shadow: inset 0 0 0 1.25px var(--fill-on, var(--ink));
	}

	.twr-row[data-out] .twr-check :global(svg) {
		opacity: 1;
	}

	.twr-check:focus-visible {
		outline: 2px solid var(--focus, #4c8dff);
		outline-offset: 2px;
	}

	.twr-text {
		font-size: 16px;
		line-height: 1;
		letter-spacing: -0.01em;
		color: var(--ink-2);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* ops: two lines where Bencho has one — the product at the
	   list row's 14px, which is what it replaces, and its SKU
	   under it, quiet, the way the row printed it */
	.twr-text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.twr-name,
	.twr-meta {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.twr-name {
		font-size: 14px;
		line-height: 1.2;
	}
	.twr-meta {
		font-size: 11px;
		line-height: 1.2;
		color: var(--ink-4);
		direction: ltr;
		text-align: right;
	}

	/* struck through as it leaves, so the row says what happened
	   to it rather than simply disappearing */
	.twr-row[data-out] .twr-text {
		text-decoration: line-through;
		color: var(--ink-4);
	}

	/* ops: the photo, small and square, and a button — it opens
	   the viewer, and buttons are what the hand leaves alone */
	.twr-thumb {
		flex: none;
		width: 38px;
		height: 38px;
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: 6px;
		overflow: hidden;
		background: var(--muted);
		color: var(--ink-4);
		cursor: zoom-in;
	}
	.twr-thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		pointer-events: none;
	}

	/* ops: «1 / 3» — how many of this line are in the bag. Amber
	   once some are, as the list row it replaces was, because a
	   half-packed line is the one a packer loses track of. */
	.twr-count {
		flex: none;
		padding: 4px 8px;
		border-radius: 6px;
		background: var(--muted);
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 13px;
		font-variant-numeric: tabular-nums;
		color: var(--ink-2);
		/* right to left, as the list row prints it: «1 / 3» is read
		   from the right here, and the two must read the same */
	}
	.twr-count[data-started] {
		background: color-mix(in oklch, var(--color-amber-500, #f59e0b) 18%, transparent);
		color: var(--color-amber-700, #b45309);
	}
	:global(.dark) .twr-count[data-started] {
		color: var(--color-amber-400, #fbbf24);
	}

	.twr-undo {
		flex: none;
		width: 30px;
		height: 30px;
		margin-inline-end: -6px;
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: 999px;
		background: transparent;
		color: var(--ink-4);
		cursor: pointer;
	}
	.twr-undo:hover {
		background: var(--muted);
		color: var(--ink);
	}

	/* ops: the ground once the last brick has gone, saying why it
	   is empty — after the slide-out, not over it */
	.twr-empty {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		direction: rtl;
		animation: twr-empty-in 260ms ease 120ms both;
	}
	@keyframes twr-empty-in {
		from {
			opacity: 0;
			translate: 0 6px;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.twr-card {
			transition-duration: 160ms, 160ms, 160ms;
		}
		.twr-empty {
			animation: none;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.twr-check,
		.twr-check :global(svg) {
			transition-duration: 160ms;
		}
	}
</style>
