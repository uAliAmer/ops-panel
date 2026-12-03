/* The physics under TodoTower.svelte — Bencho's "Todo tower" block
   (bencho.dev, MIT per bencho.dev/licence), ported from React. Nothing in
   this file knew about React to begin with: it is the solver the block
   inlined from its lab/rigid module, copied as it was, comments included,
   because they say why every number is the number it is. Only `export`s
   were added. */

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
   case for five more. */

/* Read once, the way the wheel and the pill nav do. A
   preference, not a live input. */
export const stillness = () =>
	typeof window !== 'undefined' &&
	!!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/* ── inlined from lab/rigid ──────────────────────── */
/* ══ rigid boxes ═══════════════════════════════════════════
   A small 2D rigid-body solver for rectangles, after Erin
   Catto's Box2D-Lite: separating-axis collision with clipped
   contact points, then sequential impulses with friction and
   warm starting. It is the smallest thing that gets the one
   behaviour the todo tower needs and a column of numbers
   cannot fake — a card that is more than half off what it is
   standing on TURNS about the edge and goes over.

   Units are the component's own pixels, y UP, angles in
   radians counter-clockwise. A body with invM 0 does not
   answer forces: the floor and walls are that, and so is a
   card in your hand, which is moved by setting its velocity
   and pushes everything else out of the way. */

export type Body = {
	id: number;
	x: number;
	y: number;
	a: number;
	vx: number;
	vy: number;
	w: number;
	hw: number;
	hh: number;
	invM: number;
	invI: number;
	friction: number;
};

type Contact = {
	x: number;
	y: number;
	nx: number;
	ny: number;
	sep: number;
	key: number;
	pn: number;
	pt: number;
	mn: number;
	mt: number;
	bias: number;
	fresh: boolean;
};

type Arbiter = { a: Body; b: Body; cs: Contact[]; friction: number };

export function box(
	id: number,
	x: number,
	y: number,
	hw: number,
	hh: number,
	friction: number,
	mass = 1
): Body {
	const still = mass === 0;
	return {
		id, x, y, a: 0, vx: 0, vy: 0, w: 0, hw, hh, friction,
		invM: still ? 0 : 1 / mass,
		invI: still ? 0 : 12 / (mass * (4 * hw * hw + 4 * hh * hh))
	};
}

/* the mass a held card had, so letting go can give it back */
export const massOf = (hw: number, hh: number) => ({ invM: 1, invI: 12 / (4 * hw * hw + 4 * hh * hh) });

/* ── collision ──────────────────────────────────────────── */

type Clip = { x: number; y: number; k: [number, number, number, number] };
const E1 = 1, E2 = 2, E3 = 3, E4 = 4;

const keyOf = (k: Clip['k']) => k[0] | (k[1] << 4) | (k[2] << 8) | (k[3] << 12);

function incident(hx: number, hy: number, px: number, py: number, c: number, s: number, nx0: number, ny0: number): [Clip, Clip] {
	/* the normal in the incident box's own frame, reversed */
	const nx = -(c * nx0 + s * ny0);
	const ny = -(-s * nx0 + c * ny0);
	let a: Clip, b: Clip;
	if (Math.abs(nx) > Math.abs(ny)) {
		if (nx > 0) {
			a = { x: hx, y: -hy, k: [0, 0, E3, E4] };
			b = { x: hx, y: hy, k: [0, 0, E4, E1] };
		} else {
			a = { x: -hx, y: hy, k: [0, 0, E1, E2] };
			b = { x: -hx, y: -hy, k: [0, 0, E2, E3] };
		}
	} else if (ny > 0) {
		a = { x: hx, y: hy, k: [0, 0, E4, E1] };
		b = { x: -hx, y: hy, k: [0, 0, E1, E2] };
	} else {
		a = { x: -hx, y: -hy, k: [0, 0, E2, E3] };
		b = { x: hx, y: -hy, k: [0, 0, E3, E4] };
	}
	for (const v of [a, b]) {
		const x = v.x, y = v.y;
		v.x = px + c * x - s * y;
		v.y = py + s * x + c * y;
	}
	return [a, b];
}

function clip(vin: Clip[], nx: number, ny: number, offset: number, edge: number): Clip[] {
	const out: Clip[] = [];
	const d0 = nx * vin[0].x + ny * vin[0].y - offset;
	const d1 = nx * vin[1].x + ny * vin[1].y - offset;
	if (d0 <= 0) out.push(vin[0]);
	if (d1 <= 0) out.push(vin[1]);
	if (d0 * d1 < 0) {
		const t = d0 / (d0 - d1);
		const v: Clip = {
			x: vin[0].x + t * (vin[1].x - vin[0].x),
			y: vin[0].y + t * (vin[1].y - vin[0].y),
			k: d0 > 0 ? [...vin[0].k] : [...vin[1].k]
		};
		if (d0 > 0) {
			v.k[0] = edge;
			v.k[2] = 0;
		} else {
			v.k[1] = edge;
			v.k[3] = 0;
		}
		out.push(v);
	}
	return out;
}

function collide(A: Body, B: Body): Contact[] {
	const cA = Math.cos(A.a), sA = Math.sin(A.a);
	const cB = Math.cos(B.a), sB = Math.sin(B.a);
	const dpx = B.x - A.x, dpy = B.y - A.y;
	const dAx = cA * dpx + sA * dpy, dAy = -sA * dpx + cA * dpy;
	const dBx = cB * dpx + sB * dpy, dBy = -sB * dpx + cB * dpy;
	const a11 = Math.abs(cA * cB + sA * sB), a12 = Math.abs(-cA * sB + sA * cB);
	const a21 = Math.abs(-sA * cB + cA * sB), a22 = Math.abs(sA * sB + cA * cB);

	const fAx = Math.abs(dAx) - A.hw - (a11 * B.hw + a12 * B.hh);
	const fAy = Math.abs(dAy) - A.hh - (a21 * B.hw + a22 * B.hh);
	if (fAx > 0 || fAy > 0) return [];
	const fBx = Math.abs(dBx) - (a11 * A.hw + a21 * A.hh) - B.hw;
	const fBy = Math.abs(dBy) - (a12 * A.hw + a22 * A.hh) - B.hh;
	if (fBx > 0 || fBy > 0) return [];

	const REL = 0.95, ABS = 0.01;
	let axis = 0;
	let sep = fAx;
	let nx = dAx > 0 ? cA : -cA, ny = dAx > 0 ? sA : -sA;
	if (fAy > REL * sep + ABS * A.hh) {
		axis = 1; sep = fAy;
		nx = dAy > 0 ? -sA : sA; ny = dAy > 0 ? cA : -cA;
	}
	if (fBx > REL * sep + ABS * B.hw) {
		axis = 2; sep = fBx;
		nx = dBx > 0 ? cB : -cB; ny = dBx > 0 ? sB : -sB;
	}
	if (fBy > REL * sep + ABS * B.hh) {
		axis = 3; sep = fBy;
		nx = dBy > 0 ? -sB : sB; ny = dBy > 0 ? cB : -cB;
	}

	let fnx: number, fny: number, front: number, snx: number, sny: number, neg: number, pos: number;
	let negE: number, posE: number, inc: [Clip, Clip];
	if (axis === 0 || axis === 1) {
		fnx = nx; fny = ny;
		const hmain = axis === 0 ? A.hw : A.hh;
		const hside = axis === 0 ? A.hh : A.hw;
		front = A.x * fnx + A.y * fny + hmain;
		if (axis === 0) { snx = -sA; sny = cA; negE = E3; posE = E1; } else { snx = cA; sny = sA; negE = E2; posE = E4; }
		const side = A.x * snx + A.y * sny;
		neg = -side + hside;
		pos = side + hside;
		inc = incident(B.hw, B.hh, B.x, B.y, cB, sB, fnx, fny);
	} else {
		fnx = -nx; fny = -ny;
		const hmain = axis === 2 ? B.hw : B.hh;
		const hside = axis === 2 ? B.hh : B.hw;
		front = B.x * fnx + B.y * fny + hmain;
		if (axis === 2) { snx = -sB; sny = cB; negE = E3; posE = E1; } else { snx = cB; sny = sB; negE = E2; posE = E4; }
		const side = B.x * snx + B.y * sny;
		neg = -side + hside;
		pos = side + hside;
		inc = incident(A.hw, A.hh, A.x, A.y, cA, sA, fnx, fny);
	}

	const c1 = clip(inc, -snx, -sny, neg, negE);
	if (c1.length < 2) return [];
	const c2 = clip(c1, snx, sny, pos, posE);
	if (c2.length < 2) return [];

	const out: Contact[] = [];
	for (const v of c2) {
		const s = fnx * v.x + fny * v.y - front;
		if (s > 0) continue;
		const k = v.k;
		const key = axis >= 2 ? keyOf([k[2], k[3], k[0], k[1]]) : keyOf(k);
		out.push({
			x: v.x - s * fnx, y: v.y - s * fny, nx, ny, sep: s, key,
			pn: 0, pt: 0, mn: 0, mt: 0, bias: 0, fresh: true
		});
	}
	return out;
}

/* ── the world ──────────────────────────────────────────── */

export type World = {
	bodies: Body[];
	gravity: number;
	restitution: number;
	arbiters: Map<string, Arbiter>;
	/* the id of the body in a hand, if any — see CARRY */
	held: number | null;
};

export const world = (gravity: number, restitution: number): World => ({
	bodies: [], gravity, restitution, arbiters: new Map(), held: null
});

/* ── how well a carried stack holds on ──────────────────────
   Both are multiples of the cards' own friction, so Slip still
   means what it says with a card in the hand: a slippery tower
   sheds its riders sooner.

   GRIP is how much of the hand's sideways acceleration reaches
   a rider directly, as μ·g. CARRY is the friction of the real
   contacts inside the stack, which take up whatever GRIP did not
   pass on — at the card's foot, which is what tips it. */
const GRIP = 8;
const CARRY = 1.6;
export const isStatic = (b: Body) => b.invM === 0 && b.invI === 0;

/* a body leaving takes its contacts with it, or whatever was
   resting on it keeps being held up by an impulse from nothing */
export function remove(W: World, id: number) {
	W.bodies = W.bodies.filter((b) => b.id !== id);
	for (const [k, arb] of W.arbiters) if (arb.a.id === id || arb.b.id === id) W.arbiters.delete(k);
}

const SLOP = 0.5;
const BIAS = 0.2;
/* ── the most a contact may push two bodies apart, px/s ─────
   Overlap is corrected by a push proportional to how deep it
   is, and a card set down INTO the tower by the hand can be a
   whole card deep. Uncapped, that push arrived as a launch —
   the card and the ones under it jumped as if they had bounced.
   Capped, an overlap is eased out in a few frames instead. */
const PUSH = 90;
/* below this closing speed a contact is resting, not a hit —
   restitution on a resting contact is a stack that hums */
const RVEL = 90;
const ITER = 12;

/* `hit` hears the hardest fresh impact of the step, px/s */
export function step(W: World, dt: number, hit?: (speed: number) => void) {
	const inv = 1 / dt;
	const B = W.bodies;
	let hardest = 0;

	for (let i = 0; i < B.length; i++) {
		for (let j = i + 1; j < B.length; j++) {
			const a = B[i], b = B[j];
			const key = a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`;
			/* ── two bodies that cannot move have no contact ─────
			   and must not KEEP one. This `continue` used to come
			   before the key, so a card resting on the floor that
			   was then made immovable left its old floor contact in
			   the map, still solved every step — with no mass on
			   either side, 1/0, and the card's position went to NaN.
			   A NaN card is drawn nowhere and can never be picked up
			   again, which is exactly how it presented. */
			if (a.invM === 0 && b.invM === 0 && a.invI === 0 && b.invI === 0) {
				W.arbiters.delete(key);
				continue;
			}
			const r = Math.hypot(a.hw, a.hh) + Math.hypot(b.hw, b.hh);
			const cs = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 > r * r ? [] : collide(a, b);
			if (!cs.length) {
				W.arbiters.delete(key);
				continue;
			}
			const old = W.arbiters.get(key);
			if (old && old.a === a) {
				for (const c of cs) {
					const o = old.cs.find((p) => p.key === c.key);
					if (o) {
						c.pn = o.pn;
						c.pt = o.pt;
						c.fresh = false;
					}
				}
			}
			W.arbiters.set(key, { a, b, cs, friction: Math.sqrt(a.friction * b.friction) });
		}
	}

	/* ── friction while something is carried ──────────────────
	   Grip only WITHIN the carried stack — the held card and the
	   cards riding on it — so they move as one. The held card
	   slides freely over everything else: the floor, the walls,
	   and the cards it was resting on. That last one mattered:
	   grip against the cards underneath dragged a card being
	   slid off the tower back behind the pointer, and the cards
	   riding on it ran ahead and fell off. */
	const held = W.held === null ? null : (B.find((x) => x.id === W.held) ?? null);
	if (held) {
		const carried = new Set<Body>([held, ...riders(W, held)]);
		for (const arb of W.arbiters.values()) {
			if (carried.has(arb.a) && carried.has(arb.b)) arb.friction = CARRY * Math.sqrt(arb.a.friction * arb.b.friction);
			else if (arb.a === held || arb.b === held) arb.friction = 0;
		}
	}

	for (const b of B) {
		if (b.invM === 0) continue;
		b.vy -= W.gravity * dt;
		/* a whisper of air, so a card spinning on one corner comes
		   to a stop in a lifetime rather than a very long one */
		b.w *= 0.995;
	}

	for (const { a, b, cs } of W.arbiters.values()) {
		for (const c of cs) {
			const r1x = c.x - a.x, r1y = c.y - a.y;
			const r2x = c.x - b.x, r2y = c.y - b.y;
			const rn1 = r1x * c.nx + r1y * c.ny;
			const rn2 = r2x * c.nx + r2y * c.ny;
			const kn = a.invM + b.invM + a.invI * (r1x * r1x + r1y * r1y - rn1 * rn1) + b.invI * (r2x * r2x + r2y * r2y - rn2 * rn2);
			c.mn = kn > 1e-12 ? 1 / kn : 0;
			const tx = c.ny, ty = -c.nx;
			const rt1 = r1x * tx + r1y * ty;
			const rt2 = r2x * tx + r2y * ty;
			const kt = a.invM + b.invM + a.invI * (r1x * r1x + r1y * r1y - rt1 * rt1) + b.invI * (r2x * r2x + r2y * r2y - rt2 * rt2);
			c.mt = kt > 1e-12 ? 1 / kt : 0;
			c.bias = Math.min(PUSH, -BIAS * inv * Math.min(0, c.sep + SLOP));

			const dvx = b.vx - b.w * r2y - a.vx + a.w * r1y;
			const dvy = b.vy + b.w * r2x - a.vy - a.w * r1x;
			const vn = dvx * c.nx + dvy * c.ny;
			if (c.fresh && vn < -RVEL) {
				c.bias = Math.max(c.bias, -W.restitution * vn);
				hardest = Math.max(hardest, -vn);
			}

			const px = c.pn * c.nx + c.pt * tx;
			const py = c.pn * c.ny + c.pt * ty;
			a.vx -= a.invM * px; a.vy -= a.invM * py; a.w -= a.invI * (r1x * py - r1y * px);
			b.vx += b.invM * px; b.vy += b.invM * py; b.w += b.invI * (r2x * py - r2y * px);
		}
	}

	for (let it = 0; it < ITER; it++) {
		for (const { a, b, cs, friction } of W.arbiters.values()) {
			for (const c of cs) {
				const r1x = c.x - a.x, r1y = c.y - a.y;
				const r2x = c.x - b.x, r2y = c.y - b.y;

				let dvx = b.vx - b.w * r2y - a.vx + a.w * r1y;
				let dvy = b.vy + b.w * r2x - a.vy - a.w * r1x;
				const vn = dvx * c.nx + dvy * c.ny;
				let dpn = c.mn * (-vn + c.bias);
				const pn0 = c.pn;
				c.pn = Math.max(pn0 + dpn, 0);
				dpn = c.pn - pn0;
				let px = dpn * c.nx, py = dpn * c.ny;
				a.vx -= a.invM * px; a.vy -= a.invM * py; a.w -= a.invI * (r1x * py - r1y * px);
				b.vx += b.invM * px; b.vy += b.invM * py; b.w += b.invI * (r2x * py - r2y * px);

				dvx = b.vx - b.w * r2y - a.vx + a.w * r1y;
				dvy = b.vy + b.w * r2x - a.vy - a.w * r1x;
				const tx = c.ny, ty = -c.nx;
				const vt = dvx * tx + dvy * ty;
				let dpt = c.mt * -vt;
				const max = friction * c.pn;
				const pt0 = c.pt;
				c.pt = Math.min(max, Math.max(-max, pt0 + dpt));
				dpt = c.pt - pt0;
				px = dpt * tx; py = dpt * ty;
				a.vx -= a.invM * px; a.vy -= a.invM * py; a.w -= a.invI * (r1x * py - r1y * px);
				b.vx += b.invM * px; b.vy += b.invM * py; b.w += b.invI * (r2x * py - r2y * px);
			}
		}
	}

	for (const b of B) {
		b.x += b.vx * dt;
		b.y += b.vy * dt;
		b.a += b.w * dt;
	}

	if (hit && hardest > 0) hit(hardest);
}

/* ── a hand that cannot crush ───────────────────────────────
   Steers a body toward a point, the way a held card follows the
   pointer. It used to SET the velocity toward the target every
   step, which is an unlimited force: press down into the tower
   and the held card drove a whole card-height into the stack,
   the solver could not push back against a speed rewritten
   every step, and when the overlap finally resolved it did so
   all at once — the tower exploded. Measured headless: 29.5px
   of overlap and cards leaving at 970px/s.

   Two limits, and both are needed:

   · the hand ACCELERATES the body toward where it should be
     going, capped at `accel`, rather than teleporting its speed
     there — so the push it can deliver is bounded
   · it will not keep driving INTO anything it is already
     pressed against. For each contact the body has that is
     deeper than a pixel, the part of the hand's velocity along
     that contact's normal, into the other body, is taken away.
     The card stops at the surface and slides along it, the way
     a hand pressing on a stack of books does not go through
     them. */
/* nothing is kept between steps any more; still exported so a
   caller letting go has one place to say so */
export const release = (_b: Body) => {};

export function steer(
	W: World,
	b: Body,
	tx: number,
	ty: number,
	dt: number,
	{
		speed = 2400,
		accel = 40000,
		turn = 14,
		tvx = 0,
		tvy = 0
	}: { speed?: number; accel?: number; turn?: number; tvx?: number; tvy?: number } = {}
) {
	/* ── follow without swinging ──────────────────────────────
	   The velocity asked for is the POINTER's own velocity, plus
	   a closing speed toward it that is never faster than the
	   card could brake from in the distance left. The first
	   version asked for distance / (6 steps), capped only by top
	   speed — and with the pull capped too it built up more speed
	   than it could shed, overshot, and swung back and forth
	   round a pointer that had stopped: measured, 344px behind on
	   a quick move and still swinging 270px either side of it
	   half a second after the hand was still. */
	const ex = tx - b.x, ey = ty - b.y;
	const dist = Math.hypot(ex, ey);
	const close = dist > 0 ? Math.min(speed, dist / (dt * 8), Math.sqrt(1.2 * accel * dist)) / dist : 0;
	let wantX = tvx + ex * close;
	let wantY = tvy + ey * close;
	const len = Math.hypot(wantX, wantY);
	if (len > speed) {
		wantX *= speed / len;
		wantY *= speed / len;
	}
	const dv = accel * dt;
	let vx = b.vx + Math.max(-dv, Math.min(dv, wantX - b.vx));
	/* gravity is added by the step, so the hand holds it up here */
	let vy = b.vy + Math.max(-dv, Math.min(dv, wantY - b.vy)) + W.gravity * dt;

	const carried = riders(W, b);
	const aboard = new Set(carried);
	for (const arb of W.arbiters.values()) {
		if (arb.a !== b && arb.b !== b) continue;
		/* never "into" what it is carrying: the stack on its back
		   presses down under its own weight, and reading that as an
		   obstacle refused to lift a card with anything on it */
		if (aboard.has(arb.a === b ? arb.b : arb.a)) continue;
		/* against a floor or wall, stop at the surface. Against
		   another card, only once it is really being crushed — cards
		   resting ON the held one sink a pixel or two under their
		   own weight, and treating that as a wall would make it
		   impossible to lift a card with a stack on it */
		const depth = isStatic(arb.a === b ? arb.b : arb.a) ? -1 : -2.5;
		for (const c of arb.cs) {
			if (c.sep > depth) continue;
			/* the normal points from a to b: into the OTHER body is
			   +n when this is a, -n when this is b */
			const nx = arb.a === b ? c.nx : -c.nx;
			const ny = arb.a === b ? c.ny : -c.ny;
			const into = vx * nx + vy * ny;
			if (into > 0) {
				vx -= into * nx;
				vy -= into * ny;
			}
		}
	}
	/* ── and whatever is riding on it comes along ─────────────
	   The cards resting on the held one — and the ones resting on
	   THOSE, up the stack — get the same change of velocity the
	   hand gives it, this step. That is what holding a stack is:
	   the hand does not have to drag them along by friction, so it
	   never has to be gentle to keep them on.

	   The version before this switched to a soft pull (2500 px/s²)
	   whenever anything sat on the card, so friction could keep up.
	   The stack stayed on and the drag went to treacle — measured
	   400 to 480px behind the pointer with one to five cards on top,
	   and with five it had not even arrived when the move ended.
	   With riders carried, it is the same firm hand either way.

	   Only the linear velocity is shared. Gravity and torque still
	   act on each rider, so a card hanging far off the edge of the
	   stack still tips and falls; it just is not left behind. */
	/* ── riders are pulled toward the hand's speed, by grip ────
	   Each card riding on the held one accelerates toward the
	   held card's velocity — as fast as grip allows and no faster.
	   A calm carry stays inside that and the stack comes along as
	   one. A jerk, a shake or a dead stop asks for more: the rider
	   gets what grip can give, lags, slides, and past the edge
	   tips and falls.

	   Matching a VELOCITY, not handing on a change in one. The
	   earlier version passed each rider the change the hand made
	   to the held card's speed; as long as nothing ever slipped
	   that was exact, but the moment a rider lagged, its friction
	   held the card back, the hand's next change was smaller, the
	   rider got less, and it lagged more — every card slid off
	   even on a calm carry.

	   Sideways is friction: μ·g, times GRIP because a pointer
	   starts and stops far more abruptly than any real hand, and
	   at plain μ·g nothing survived a mouse.

	   Up is the card below pushing, and has no limit. DOWN IS
	   NOTHING BUT GRAVITY. Nothing holds a card onto the one under
	   it, so when the hand stops rising — or drops — faster than
	   gravity can slow the card on top, that card keeps going and
	   leaves: a gentle lift makes it hop, a flick throws it at the
	   ceiling. It was held down at up to thirty times gravity for
	   a while, so that cards would not hop at the top of every
	   lift; that also meant nothing could ever be thrown, and it
	   was not physics. */
	for (const r of carried) {
		const side = r.friction * GRIP * W.gravity * dt;
		r.vx += Math.max(-side, Math.min(side, vx - r.vx));
		r.vy += Math.max(0, vy - r.vy);
	}
	b.vx = vx;
	b.vy = vy;
	b.w = Math.max(-turn, Math.min(turn, -b.a * turn));
}

/* everything resting on `base`, directly or through other cards:
   a contact counts when its normal points UP from the lower body */
export function riders(W: World, base: Body): Body[] {
	const out: Body[] = [];
	const seen = new Set<Body>([base]);
	const queue = [base];
	while (queue.length) {
		const low = queue.shift()!;
		for (const arb of W.arbiters.values()) {
			if (arb.a !== low && arb.b !== low) continue;
			const other = arb.a === low ? arb.b : arb.a;
			if (seen.has(other) || isStatic(other) || !arb.cs.length) continue;
			const up = arb.a === low ? arb.cs[0].ny : -arb.cs[0].ny;
			if (up < 0.5) continue;
			seen.add(other);
			out.push(other);
			queue.push(other);
		}
	}
	return out;
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
