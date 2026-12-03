/**
 * A failed ERP invoice, put in front of the branch that sent the order.
 *
 * The invoice is raised in the background (workers/erpWorker.js, a BullMQ
 * job) after the operator has packed the order and moved on, so a failure was
 * seen only by whoever next opened that order. This puts it in the alert tray
 * (stores/alerts, AlertTray) with the same retry the order page offers, and
 * rewrites that one toast as the invoice moves on: retrying → raised → gone.
 *
 * Three rules shape it, each for a reason the backend gives:
 *
 * - Only the FINAL failure. The worker emits FAILED on every attempt and the
 *   queue tries three times, 10s then 20s apart (queues/erpQueue.js). A FAILED
 *   is held for SETTLE_MS and forgotten if the job is picked back up; a Retry
 *   offered while the queue's own retry is pending would queue a second job
 *   for the same order.
 * - Only the sending branch. erp-retry raises the invoice on the RETRYING
 *   user's ERP account and branch customer (adminShipments/products.js), so the
 *   same toast in the other branch would be a button that bills the wrong one.
 * - One toast per order, keyed `erp:<submissionId>`.
 *
 * Needs the socket: an operator whose panel was closed when it failed still
 * finds the FAILED badge and the retry on the order, as before.
 */
import { base } from '$app/paths';
import { api, type Order } from '$lib/api';
import { auth } from '$lib/stores/auth.svelte';
import { alerts } from '$lib/stores/alerts.svelte';
import { socketStore } from '$lib/stores/socket.svelte';
import { branchKeyOf } from '$lib/utils/carrierBranch';
import { erpAlertLabel } from '$lib/utils/erpAlert';
import { orderLabel, orderSlug } from '$lib/utils/orderSlug';

/** Longer than the queue's longest wait between attempts (20s), with room. */
const SETTLE_MS = 30_000;

const keyOf = (submissionId: string) => `erp:${submissionId}`;

/** The branch that sent it, or — for an order nobody sent (an invoice-only
 *  close) — whoever approved it. */
function mine(order: Order): boolean {
	const me = auth.user;
	if (!me) return false;
	const branch = branchKeyOf(order);
	if (branch) return branch === (me.alwaseetAccount || 'main');
	return !!order.approvedBy && order.approvedBy.id === me.id;
}

function describe(order: Order): string {
	return [orderLabel(order), order.customerName].filter(Boolean).join(' · ');
}

async function retry(order: Order) {
	const key = keyOf(order.submissionId);
	alerts.update(key, { kind: 'info', title: 'جارٍ إنشاء الفاتورة…', action: undefined, run: undefined });
	try {
		const res = await api.erpRetry(order.id);
		if (!res.success) throw new Error(res.error || 'تعذّرت إعادة المحاولة');
		// From here the socket tells the rest: QUEUED → PROCESSING → SUCCESS or FAILED.
	} catch (err) {
		alerts.update(key, {
			kind: 'error',
			title: 'تعذّرت إعادة المحاولة',
			body: (err as Error).message || describe(order),
			action: 'إعادة',
			run: () => void retry(order)
		});
	}
}

/** The queue has given up (nothing picked it back up for SETTLE_MS): check the
 *  order as it stands now and, if it is still FAILED and ours, say so. */
async function confirmFailure(submissionId: string) {
	const key = keyOf(submissionId);
	let order: Order | undefined;
	try {
		order = (await api.getOrder(submissionId)).data;
	} catch {
		return; // the order page still carries the badge and its retry
	}
	if (!order) return;
	if (order.erpInvoiceStatus !== 'FAILED') {
		if (alerts.has(key)) moveOn(key, order.erpInvoiceStatus ?? '', order);
		return;
	}
	if (!mine(order)) return;
	const o = order;
	alerts.push({
		id: key,
		kind: 'error',
		title: 'فشلت فاتورة الـERP',
		body: describe(o),
		action: 'إعادة',
		href: `${base}/order/${orderSlug(o)}`,
		run: () => void retry(o)
	});
}

/** A toast already on screen follows the invoice to its next state. */
function moveOn(key: string, status: string, order?: Order) {
	const body = order ? { body: describe(order) } : {};
	if (status === 'QUEUED' || status === 'PROCESSING') {
		alerts.update(key, { kind: 'info', title: 'جارٍ إنشاء الفاتورة…', action: undefined, run: undefined, ...body });
	} else if (status === 'SUCCESS' || status === 'SETTLED') {
		alerts.update(key, { kind: 'success', title: 'صدرت الفاتورة', action: undefined, run: undefined, ...body });
		alerts.dismissAfter(key, 6_000);
	} else if (status === 'UNSETTLED' || status === 'PARTIAL') {
		// Raised, but wrong in a way only a person in the ERP can fix — no retry.
		alerts.update(key, { kind: 'warning', title: erpAlertLabel(status), action: undefined, run: undefined, ...body });
	} else if (status === 'MANUAL') {
		alerts.dismiss(key);
	}
}

/** Starts listening; returns the stop. Called from the layout once signed in. */
export function watchErpFailures(): () => void {
	const held = new Map<string, ReturnType<typeof setTimeout>>();

	const off = socketStore.onSubmissionUpdated((data) => {
		const sid = data.submissionId;
		const status = data.erpInvoiceStatus;
		if (!sid || !status) return;
		const key = keyOf(sid);
		clearTimeout(held.get(sid));
		held.delete(sid);
		if (status === 'FAILED') {
			// A toast already up (a retry that failed again) says the queue is
			// still at it, rather than offering a second retry beside it.
			if (alerts.has(key)) {
				alerts.update(key, { kind: 'info', title: 'لم تنجح — محاولة أخرى…', action: undefined, run: undefined });
			}
			held.set(
				sid,
				setTimeout(() => {
					held.delete(sid);
					void confirmFailure(sid);
				}, SETTLE_MS)
			);
			return;
		}
		if (alerts.has(key)) moveOn(key, status);
	});

	return () => {
		off();
		for (const t of held.values()) clearTimeout(t);
		held.clear();
	};
}
