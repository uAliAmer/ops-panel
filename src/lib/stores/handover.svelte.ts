/**
 * The handover popover, one for the whole app (order assignment —
 * docs/ORDER_ASSIGNMENT_PLAN.md). Like the right-click menu: anything that
 * shows an order's owner calls `handover.open(order, anchor)`, and
 * HandoverPopover, mounted once in the layout, draws it.
 *
 * A handover is two clicks: the first picks (`arm`) and the popover asks
 * «تحويل إلى …؟», the second (`confirm`) sends it — a stray click on «خذه لي»
 * or on a face used to move an order with no warning. Once confirmed it is
 * shown before the server answers: the chosen
 * face flies to the order, lands, and the order's `assignment` is set in place
 * on the very object the card and the order page are drawing. The server's
 * answer then replaces it; a refusal puts the old owner back and says why.
 * The toast's «تراجع» takes it back without a trace (the server deletes the
 * history row), and the reason picked a moment later is added to the same row.
 */
import { toast } from 'svelte-sonner';
import { api, type Assignment, type Order, type TeamMember } from '$lib/api';
import { auth } from '$lib/stores/auth.svelte';
import { team } from '$lib/stores/team.svelte';
import { faceOf } from '$lib/utils/avatar.svelte';
import { flyFace } from '$lib/utils/faceFlight';

type Box = { left: number; top: number; width: number; height: number };

/** Where a card's face sits when its pair is unfolded (HolderMark's geometry). */
const UNFOLDED = { width: 88, face: 38 };

/**
 * The box a popover anchored on `anchor` should point at. A card's pair
 * unfolds while its popover is open, so for a card the box is where the face
 * is GOING, measured from the pair's fixed edge (its inline start), not where
 * the folded face happens to be.
 */
export function anchorBox(anchor: HTMLElement): Box {
	const mk = anchor.closest<HTMLElement>('[data-holder-mark]');
	if (mk) {
		const m = mk.getBoundingClientRect();
		const rtl = getComputedStyle(mk).direction === 'rtl';
		const left = rtl ? m.right - UNFOLDED.width : m.left + UNFOLDED.width - UNFOLDED.face;
		return { left, top: m.top - 1, width: UNFOLDED.face, height: UNFOLDED.face };
	}
	const r = anchor.getBoundingClientRect();
	return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/** What the first click picked, waiting for «تأكيد». */
export type Pending = {
	to: { person?: TeamMember; branch?: string; take?: boolean };
	/** The face that will fly, once confirmed. */
	from: Element | null;
	/** «تحويل الطلب إلى سارة؟» */
	label: string;
	/** The face or branch label to mark while it waits. */
	key: string;
};

type Open = {
	order: Order;
	anchor: HTMLElement;
	/** Opened from a card's face: that card's pair stays unfolded meanwhile. */
	inCard: boolean;
	phase: 'pick' | 'reason';
	/** The handover the reason will be added to. */
	historyId: string | null;
};

class HandoverStore {
	current = $state<Open | null>(null);
	pending = $state<Pending | null>(null);

	/** Can the signed-in person hand orders over at all? VIEWERs see faces only. */
	get canAct(): boolean {
		const role = auth.user?.role;
		return role === 'ADMIN' || role === 'OPERATOR';
	}

	open(order: Order, anchor: HTMLElement) {
		if (!this.canAct) return;
		void team.load();
		this.current = {
			order,
			anchor,
			inCard: Boolean(anchor.closest('[data-holder-mark]')),
			phase: 'pick',
			historyId: null
		};
		this.pending = null;
	}

	close() {
		this.current = null;
		this.pending = null;
	}

	/** The first click: pick a target and ask before anything moves. */
	arm(to: Pending['to'], from: Element | null) {
		const cur = this.current;
		if (!cur) return;
		const holder = cur.order.assignment?.to?.name;
		const off = holder && !to.take && to.person?.id !== cur.order.assignment?.to?.id ? ` من ${holder}` : '';
		const label = to.take
			? holder
				? `تأخذ الطلب لك من ${holder}؟`
				: 'تأخذ الطلب لك؟'
			: to.branch
				? `تحويل الطلب${off} إلى ${team.branchShort(to.branch)}؟ الدور يختار الشخص`
				: `تحويل الطلب${off} إلى ${to.person?.name ?? ''}؟`;
		const key = to.take ? 'take' : to.branch ? `b:${to.branch}` : `p:${to.person?.id}`;
		this.pending = { to, from, label, key };
	}

	/** The second click: send what was picked. */
	confirm() {
		const p = this.pending;
		if (!p) return;
		this.pending = null;
		void this.give(p.to, p.from);
	}

	cancel() {
		this.pending = null;
	}

	/** «خذه لي» from a menu: the popover opens on the order's face, asking. */
	takeNow(order: Order, anchor: HTMLElement | null) {
		if (!this.canAct) return;
		if (anchor) {
			this.open(order, anchor);
			this.arm({ take: true }, null);
			return;
		}
		// No face on screen to anchor on: ask the plain way.
		const holder = order.assignment?.to?.name;
		if (!window.confirm(holder ? `تأخذ الطلب لك من ${holder}؟` : 'تأخذ الطلب لك؟')) return;
		void this.give({ take: true }, null, {
			order,
			anchor: document.body,
			inCard: false,
			phase: 'pick',
			historyId: null
		});
	}

	/** Open the popover at an order's face on its card, wherever that card is. */
	openFor(order: Order) {
		const face = document.querySelector<HTMLElement>(`[data-holder-for="${order.id}"]`);
		if (face) this.open(order, face);
	}

	/** Is this order's card pair being held unfolded by an open popover? */
	holds(order: Order): boolean {
		return Boolean(this.current?.inCard && this.current.order.id === order.id);
	}

	/**
	 * Hand the open order over. `from` is the face that was clicked — the one
	 * that flies. `to` is a person, a branch (the turn picks, so nothing flies
	 * until the server names someone), or me.
	 */
	async give(to: { person?: TeamMember; branch?: string; take?: boolean }, from: Element | null, ctx?: Open) {
		const cur = ctx ?? this.current;
		if (!cur) return;
		const order = cur.order;
		const before = order.assignment ?? null;
		const me = auth.user;
		const person = to.take ? team.person(me?.id) ?? (me ? meAsMember(me) : null) : to.person ?? null;

		// A person is known now: fly them and set them, then let the server confirm.
		if (person) {
			const optimistic: Assignment = {
				to: { id: person.id, name: person.name, avatarSeed: person.avatarSeed },
				branch: person.branch,
				branchName: team.branchShort(person.branch),
				at: new Date().toISOString(),
				via: to.take || person.id === me?.id ? 'TAKE' : 'HAND',
				by: me ? { id: me.id, name: me.name } : null,
				note: null
			};
			flyFace(from, anchorBox(cur.anchor), faceOf(person), () => {
				order.assignment = optimistic;
			});
			team.moved(before?.to?.id, person.id);
		}

		const body = to.take ? { take: true } : to.branch ? { branch: to.branch } : { userId: person?.id };
		let res;
		try {
			res = await api.assignOrder(order.id, body);
		} catch (err) {
			order.assignment = before;
			if (person) team.moved(person.id, before?.to?.id);
			this.close();
			toast.error((err as Error).message || 'تعذّر التحويل');
			return;
		}
		const after = res.data?.assignment ?? null;
		const historyId = res.data?.historyId ?? null;

		if (!person && after?.to) {
			// The turn picked: now the face is known, fly it.
			const picked = team.person(after.to.id);
			const fromFace = picked ? document.querySelector(`[data-hp-face="${picked.id}"] img`) : null;
			flyFace(fromFace, anchorBox(cur.anchor), faceOf(after.to), () => {
				order.assignment = after;
			});
			team.moved(before?.to?.id, after.to.id);
		} else {
			order.assignment = after;
		}

		if (res.data?.unchanged) {
			this.close();
			return;
		}

		const name = after?.to?.name ?? after?.branchName ?? '';
		const undo = () => void this.undo(order, historyId, before);
		if (to.take || after?.to?.id === me?.id) {
			this.close();
			toast.success('صار لك', { action: historyId ? { label: 'تراجع', onClick: undo } : undefined, duration: 6000 });
			return;
		}
		toast.success(`حُوّل إلى ${name}`, {
			id: historyId ?? undefined,
			action: historyId ? { label: 'تراجع', onClick: undo } : undefined,
			duration: 6000
		});
		// The reason is offered for a moment, in the same popover.
		if (this.current?.order.id === order.id) {
			this.current = { ...this.current, phase: 'reason', historyId };
		}
	}

	/** The reason, added to the handover that just happened. */
	async reason(note: string) {
		const cur = this.current;
		const clean = note.replace(/\s+/g, ' ').trim().slice(0, 80);
		if (!cur?.historyId || !clean) {
			this.close();
			return;
		}
		const { order, historyId } = cur;
		this.close();
		try {
			const res = await api.assignOrder(order.id, { amend: historyId, note: clean });
			if (res.data?.assignment) order.assignment = res.data.assignment;
			const name = res.data?.assignment?.to?.name ?? res.data?.assignment?.branchName ?? '';
			toast.success(`حُوّل إلى ${name} — ${clean}`, { id: historyId, duration: 4000 });
		} catch (err) {
			toast.error((err as Error).message || 'تعذّر حفظ السبب');
		}
	}

	async undo(order: Order, historyId: string | null, before: Assignment | null) {
		if (!historyId) return;
		if (this.current?.order.id === order.id) this.close();
		const now = order.assignment;
		order.assignment = before;
		team.moved(now?.to?.id, before?.to?.id);
		try {
			const res = await api.assignOrder(order.id, { undo: historyId });
			order.assignment = res.data?.assignment ?? before;
			toast(before?.to ? `أُعيد إلى ${before.to.name}` : 'أُعيد كما كان');
		} catch (err) {
			order.assignment = now;
			team.moved(before?.to?.id, now?.to?.id);
			toast.error((err as Error).message || 'تعذّر التراجع');
		}
	}
}

/** Me, shaped like a team member, for a take before the team has loaded. */
function meAsMember(me: { id: string; name: string; avatarSeed?: string | null; alwaseetAccount?: string | null }): TeamMember {
	return {
		id: me.id,
		name: me.name,
		avatarSeed: me.avatarSeed ?? null,
		role: 'OPERATOR',
		branch: me.alwaseetAccount || 'main',
		on: true,
		lastActiveAt: null,
		paused: false,
		rotation: false,
		open: 0
	};
}

export const handover = new HandoverStore();
