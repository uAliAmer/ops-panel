/**
 * Open an order from anywhere — a toast's «فتح», a push tapped on the desktop.
 *
 * The list page opens it beside the list when it can (it listens for
 * `ops:open-order` and cancels the event to say it did); anywhere else, or on a
 * phone, the order gets its own page.
 */
import { goto } from '$app/navigation';
import { base } from '$app/paths';

export const OPEN_ORDER_EVENT = 'ops:open-order';

export function openOrderBySlug(slug: string) {
	if (!slug) return;
	const handled = !window.dispatchEvent(new CustomEvent(OPEN_ORDER_EVENT, { detail: { slug }, cancelable: true }));
	if (!handled) void goto(`${base}/order/${encodeURIComponent(slug)}/`);
}
