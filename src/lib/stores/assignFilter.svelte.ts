/**
 * «الكل · فرعي · لي» — whose orders the list shows (order assignment,
 * docs/ORDER_ASSIGNMENT_PLAN.md). Everyone sees every order by default; this
 * narrows the view, never the access. Remembered per device.
 *
 * One store, because two places set it: the filter under the tabs, and «عندي
 * الآن» on my profile card.
 */
import type { Order } from '$lib/api';
import { auth } from '$lib/stores/auth.svelte';

export type AssignView = 'all' | 'branch' | 'mine';
const KEY = 'opsAssignFilter';

function read(): AssignView {
	try {
		const v = localStorage.getItem(KEY);
		return v === 'branch' || v === 'mine' ? v : 'all';
	} catch {
		return 'all';
	}
}

class AssignFilterStore {
	value = $state<AssignView>(typeof window === 'undefined' ? 'all' : read());

	set(v: AssignView) {
		this.value = v;
		try {
			localStorage.setItem(KEY, v);
		} catch {
			/* this tab only */
		}
	}

	/** My branch, as the server reads «فرعي»: my Alwaseet account. */
	get myBranch(): string {
		return auth.user?.alwaseetAccount || 'main';
	}

	/** Does this order belong in the current view? */
	shows(order: Order, view: AssignView = this.value): boolean {
		if (view === 'all') return true;
		const a = order.assignment;
		if (view === 'mine') return Boolean(a?.to && a.to.id === auth.user?.id);
		return a?.branch === this.myBranch;
	}

	/** The server's `assignee` parameter for the paged tabs, or nothing for «الكل». */
	get param(): Record<string, string> {
		return this.value === 'mine' ? { assignee: 'me' } : this.value === 'branch' ? { assignee: 'branch' } : {};
	}
}

export const assignFilter = new AssignFilterStore();
