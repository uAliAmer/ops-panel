/**
 * Demo: order assignment (docs/ORDER_ASSIGNMENT_PLAN.md). A small team over two
 * branches, some orders already owned, and the handover routes — so the faces,
 * the popover, the filter and the profile card can be seen without a server.
 * Everyone here is fictional, like the rest of the fixtures.
 */
import type { Assignment, ChatProfile, Order, Team, TeamMember } from '../api';
import { demoUser } from './fixtures';

const BRANCHES = [
	{ key: 'main', label: 'بابلون مول', short: 'بابلون' },
	{ key: 'asalet', label: 'عكد النصارى', short: 'عكد' }
];
const short = (key: string) => BRANCHES.find((b) => b.key === key)?.short ?? key;
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

const team: TeamMember[] = [
	{ id: demoUser.id, name: demoUser.name, avatarSeed: 'demo-ops-me', role: 'ADMIN', branch: 'main', on: true, lastActiveAt: ago(0), paused: false, rotation: true, open: 0 },
	{ id: 'u-2', name: 'سارة', avatarSeed: 'demo-ops-sara', role: 'OPERATOR', branch: 'main', on: true, lastActiveAt: ago(3), paused: false, rotation: true, open: 0 },
	{ id: 'u-5', name: 'حسن', avatarSeed: 'demo-ops-hassan', role: 'OPERATOR', branch: 'main', on: false, lastActiveAt: ago(40), paused: true, rotation: true, open: 0 },
	{ id: 'u-3', name: 'مصطفى', avatarSeed: 'demo-ops-mustafa', role: 'OPERATOR', branch: 'asalet', on: true, lastActiveAt: ago(1), paused: false, rotation: true, open: 0 },
	{ id: 'u-6', name: 'زينب', avatarSeed: 'demo-ops-zainab', role: 'OPERATOR', branch: 'asalet', on: false, lastActiveAt: ago(60 * 26), paused: false, rotation: true, open: 0 }
];
const person = (id: string | undefined) => team.find((p) => p.id === id) ?? null;

const OPEN = ['PENDING_REVIEW', 'PENDING', 'PROCESSING', 'APPROVED', 'PACKED', 'FAILED'];

function owner(p: TeamMember, extra: Partial<Assignment> = {}): Assignment {
	return {
		to: { id: p.id, name: p.name, avatarSeed: p.avatarSeed },
		branch: p.branch,
		branchName: short(p.branch),
		at: ago(25),
		via: 'AUTO',
		by: null,
		note: p.branch === 'main' ? 'المخزون في بابلون مول' : 'المخزون في عكد النصارى',
		...extra
	};
}

/** Give the fixture orders owners: most auto-assigned, one handed over, one nobody's yet. */
export function seedAssignments(orders: Order[]) {
	const plan: (string | null)[] = [demoUser.id, 'u-3', 'u-2', null, 'u-3', demoUser.id, 'u-6', 'u-2'];
	orders.forEach((o, i) => {
		const id = plan[i % plan.length];
		const p = person(id ?? undefined);
		if (!p) return;
		o.assignment =
			i === 4
				? owner(p, { via: 'HAND', by: { id: 'u-2', name: 'سارة' }, note: 'لا يوجد مخزون', at: ago(70) })
				: o.source === 'ADMIN_PANEL'
					? owner(p, { via: 'TYPED', note: null, at: o.createdAt })
					: owner(p, { at: ago(10 + i * 37) });
	});
}

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const ok = (data: unknown) => json({ success: true, data });

let histSeq = 5000;
const stash = new Map<string, Assignment | null>();
let turn = 0;

function counts(orders: Order[]) {
	for (const p of team) p.open = orders.filter((o) => o.assignment?.to?.id === p.id && OPEN.includes(o.status)).length;
}

type Ctx = { path: string; method: string; body: Record<string, unknown>; seg: string[] };

export function assignRoutes(orders: Order[]) {
	return ({ path, method, body, seg }: Ctx): Response | undefined => {
		if (path === '/admin/shipments/team') {
			counts(orders);
			const me = person(demoUser.id);
			const data: Team = { auto: false, activeMinutes: 30, branches: BRANCHES, people: team, me };
			return ok(data);
		}
		if (path === '/admin/shipments/presence') return ok(null);
		if (path === '/admin/shipments/me/rotation' && method === 'PUT') {
			const me = person(demoUser.id);
			if (me) me.paused = Boolean(body.paused);
			return ok({ paused: me?.paused ?? false });
		}

		// A colleague's card, with where they stand in the turn.
		if (seg[0] === 'chat' && seg[1] === 'users' && seg[3] === 'profile') {
			const p = person(seg[2]);
			if (!p) return undefined;
			counts(orders);
			const data: ChatProfile = {
				id: p.id,
				name: p.name,
				email: `${p.id}@example.com`,
				role: p.role,
				avatarSeed: p.avatarSeed,
				lastLoginAt: ago(600),
				lastActiveAt: p.lastActiveAt,
				createdAt: ago(60 * 24 * 200),
				ordersToday: 3,
				ordersMonth: 41,
				ordersAll: 182,
				assign: { canHold: true, branch: p.branch, branchName: short(p.branch), open: p.open, paused: p.paused, rotation: p.rotation, on: p.on }
			};
			return ok(data);
		}

		if (!(seg[0] === 'admin' && seg[1] === 'shipments' && seg[3] === 'assign' && method === 'POST')) return undefined;
		const order = orders.find((o) => o.id === seg[2]);
		if (!order) return json({ success: false, error: 'الطلب غير موجود' }, 404);
		const reply = (historyId: string | null, unchanged = false) =>
			ok({ assignment: order.assignment ?? null, historyId, unchanged });

		if (typeof body.undo === 'string') {
			if (stash.has(body.undo)) order.assignment = stash.get(body.undo) ?? null;
			order.history = (order.history ?? []).filter((h) => h.id !== body.undo);
			return reply(null);
		}
		if (typeof body.amend === 'string') {
			if (order.assignment) order.assignment = { ...order.assignment, note: String(body.note ?? '') };
			const h = order.history?.find((x) => x.id === body.amend);
			if (h) h.note = `${h.note} — ${String(body.note ?? '')}`;
			return reply(body.amend);
		}

		const me = person(demoUser.id)!;
		let to: TeamMember | null = null;
		let line = '';
		if (body.take) {
			to = me;
			line = `👤 أخذه ${me.name}`;
		} else if (typeof body.userId === 'string') {
			to = person(body.userId);
			line = `👤 حوّله ${me.name} إلى ${to?.name ?? ''}`;
		} else if (typeof body.branch === 'string') {
			const pool = team.filter((p) => p.branch === body.branch && p.rotation && !p.paused && p.id !== order.assignment?.to?.id);
			to = pool.length ? pool[turn++ % pool.length] : null;
			line = `👤 حوّله ${me.name} إلى ${short(String(body.branch))} — والدور على ${to?.name ?? '—'}`;
		}
		if (!to) return json({ success: false, error: 'لمن يُحوَّل الطلب؟' }, 400);
		if (to.id === order.assignment?.to?.id) return reply(null, true);

		const id = `h-${++histSeq}`;
		stash.set(id, order.assignment ?? null);
		order.assignment = owner(to, {
			at: new Date().toISOString(),
			via: body.take || to.id === me.id ? 'TAKE' : 'HAND',
			by: { id: me.id, name: me.name },
			note: typeof body.note === 'string' ? body.note : null
		});
		(order.history ??= []).unshift({
			id,
			action: 'ASSIGNED',
			createdAt: new Date().toISOString(),
			changedBy: { id: me.id, name: me.name },
			note: line,
			changes: null
		} as never);
		return reply(id);
	};
}

/** The list's «لي» / «فرعي» on the paged tabs, as the server reads them. */
export function filterByAssignee(rows: Order[], assignee: string | null): Order[] {
	if (assignee === 'me') return rows.filter((o) => o.assignment?.to?.id === demoUser.id);
	if (assignee === 'branch') return rows.filter((o) => o.assignment?.branch === (demoUser.alwaseetAccount || 'main'));
	return rows;
}
