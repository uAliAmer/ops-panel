/**
 * Own-driver orders left «في الطريق» for days, put in the alert tray.
 *
 * An own-driver order is marked delivered by a person — on the order page, or
 * as a side effect of settling the driver's cash. When the driver owes nothing
 * on it (price at or under his fee, or prepaid) there is no cash to settle, so
 * nothing ever brought anyone back to it: ORD 3c2d5d26 sat «في الطريق» for
 * eleven days after the customer had it. The server lists what has been in the
 * car longer than LOCAL_STALE_DAYS (GET /local-drivers/stale); each becomes a
 * toast with «تم التسليم», which moves it through the same stage change the
 * order page uses, and the toast follows it to «تم».
 *
 * - Only the branch the parcel left from (`branchKey`), as for the ERP
 *   alerts: it is their driver and their shelf. A parcel no branch is written
 *   on goes to everyone.
 * - × hides one until the panel is next opened (a reload, a new window); it
 *   comes back then if it is still in the car, because the point is that it
 *   does not get forgotten.
 * - Read on start, every ten minutes while visible, and on window focus. Not
 *   the socket: an order becomes stale by the clock, not by an event.
 */
import { base } from '$app/paths';
import { api, type StaleLocalOrder } from '$lib/api';
import { auth } from '$lib/stores/auth.svelte';
import { alerts } from '$lib/stores/alerts.svelte';
import { orderLabel, orderSlug } from '$lib/utils/orderSlug';

const PREFIX = 'local-stale:';
const EVERY_MS = 10 * 60_000;

const keyOf = (o: StaleLocalOrder) => PREFIX + o.submissionId;
const asOrder = (o: StaleLocalOrder) => ({ id: o.id, submissionId: o.submissionId, idempotencyKey: o.idempotencyKey ?? null });

function mine(o: StaleLocalOrder): boolean {
	const me = auth.user;
	if (!me) return false;
	return !o.branchKey || o.branchKey === (me.alwaseetAccount || 'main');
}

function daysOut(since: string): number {
	return Math.max(1, Math.floor((Date.now() - Date.parse(since)) / 86_400_000));
}

function describe(o: StaleLocalOrder): string {
	const owed = Math.max(0, o.price - o.fee);
	const money = owed ? `بذمته ${owed.toLocaleString('en-US')} د.ع` : 'لا مبلغ عليه';
	return [orderLabel(asOrder(o)), o.customerName, money].filter(Boolean).join(' · ');
}

async function deliver(o: StaleLocalOrder) {
	const key = keyOf(o);
	alerts.update(key, { kind: 'info', title: 'جارٍ التعليم…', action: undefined, run: undefined });
	try {
		const res = await api.localStatus(o.id, 'DELIVERED');
		if (!res.success) throw new Error(res.error || 'تعذّر التعليم');
		alerts.update(key, { kind: 'success', title: 'عُلِّم مُسلَّماً', body: describe(o) });
		alerts.dismissAfter(key, 5_000);
	} catch (err) {
		alerts.update(key, {
			kind: 'error',
			title: 'تعذّر التعليم',
			body: (err as Error).message || describe(o),
			action: 'تم التسليم',
			run: () => void deliver(o)
		});
	}
}

/** Starts watching; returns the stop. Called from the layout once signed in. */
export function watchStaleLocalOrders(): () => void {
	let busy = false;
	let stopped = false;
	const pushed = new Set<string>(); // what this watcher put up
	const hidden = new Set<string>(); // …and the operator closed

	async function load() {
		if (busy || stopped) return;
		busy = true;
		try {
			const res = await api.staleLocalOrders();
			if (stopped || !res.success) return;
			for (const k of pushed) if (!alerts.has(k)) hidden.add(k);
			const now = new Set<string>();
			for (const o of res.data ?? []) {
				if (!mine(o)) continue;
				const key = keyOf(o);
				now.add(key);
				if (hidden.has(key)) continue;
				const shown = alerts.list.find((a) => a.id === key);
				// one being acted on (or just done) keeps its own words
				if (shown && shown.kind !== 'warning') continue;
				alerts.push({
					id: key,
					kind: 'warning',
					title: `مع ${o.driverName || 'المندوب'} منذ ${daysOut(o.since)} يوم — لم يُعلَّم مُسلَّماً`,
					body: describe(o),
					action: 'تم التسليم',
					href: `${base}/order/${orderSlug(asOrder(o))}`,
					run: () => void deliver(o)
				});
				pushed.add(key);
			}
			// marked delivered elsewhere (order page, a settle): let it go
			for (const a of alerts.list) {
				if (a.id.startsWith(PREFIX) && a.kind === 'warning' && !now.has(a.id)) alerts.dismiss(a.id);
			}
		} catch {
			/* the next tick tries again; the driver's account still shows the order */
		} finally {
			busy = false;
		}
	}

	void load();
	const timer = setInterval(() => {
		if (document.visibilityState === 'visible') void load();
	}, EVERY_MS);
	const onFocus = () => void load();
	window.addEventListener('focus', onFocus);

	return () => {
		stopped = true;
		clearInterval(timer);
		window.removeEventListener('focus', onFocus);
	};
}
