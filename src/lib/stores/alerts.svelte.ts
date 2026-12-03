/**
 * Alerts that wait for a person — the tray at the foot of the screen
 * (AlertTray, drawing ToastStack). Not for passing news: svelte-sonner keeps
 * that, and a sonner toast that times out is the right shape for "saved".
 * What lands here stays until someone acts on it or closes it, and is
 * rewritten in place as the thing it is about moves on — one entry per
 * subject, keyed by `id`.
 *
 * Today one kind lives here: an ERP invoice that failed in the background
 * (utils/erpFailureWatch), whose Retry turns the same toast into the invoice
 * being raised.
 */
import type { StackToast } from '$lib/components/ToastStack.svelte';

export type Alert = StackToast & {
	/** What the toast's button does. */
	run?: () => void;
};

function createAlerts() {
	let list = $state<Alert[]>([]);
	const timers = new Map<string, ReturnType<typeof setTimeout>>();

	function clearTimer(id: string) {
		const t = timers.get(id);
		if (t) clearTimeout(t);
		timers.delete(id);
	}

	return {
		/** Front first — the newest subject leads. */
		get list() {
			return list;
		},
		has(id: string) {
			return list.some((a) => a.id === id);
		},
		/** A new subject goes to the front; one already shown is replaced where it stands. */
		push(alert: Alert) {
			clearTimer(alert.id);
			list = list.some((a) => a.id === alert.id)
				? list.map((a) => (a.id === alert.id ? alert : a))
				: [alert, ...list];
		},
		update(id: string, patch: Partial<Alert>) {
			clearTimer(id);
			list = list.map((a) => (a.id === id ? { ...a, ...patch } : a));
		},
		dismiss(id: string) {
			clearTimer(id);
			list = list.filter((a) => a.id !== id);
		},
		/** For an ending that needs no answer: say it, then clear it. */
		dismissAfter(id: string, ms: number) {
			clearTimer(id);
			timers.set(
				id,
				setTimeout(() => {
					timers.delete(id);
					list = list.filter((a) => a.id !== id);
				}, ms)
			);
		},
		run(id: string) {
			list.find((a) => a.id === id)?.run?.();
		}
	};
}

export const alerts = createAlerts();
