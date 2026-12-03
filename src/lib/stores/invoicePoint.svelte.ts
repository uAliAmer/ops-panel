/**
 * "Show this operator where the invoice link goes."
 *
 * Set by an order's chat when it catches an ERP invoice link (ChatThread's
 * «أرني مكانه»), taken by that order's page once the order has loaded, which
 * opens the edit panel pointing at «رابط فاتورة يدوية». Kept here rather than
 * passed down because the chat sheet reaches the order by navigating to it —
 * the page that answers is mounted after the request is made.
 *
 * It points; it does not fill. The operator pastes the link themselves, so the
 * next time they know where it goes.
 */
let pending = $state<string | null>(null);

export const invoicePoint = {
	get pending() {
		return pending;
	},
	request(orderId: string) {
		pending = orderId;
	},
	/** True once, for the order it was requested for. */
	take(orderId: string): boolean {
		if (pending !== orderId) return false;
		pending = null;
		return true;
	}
};
