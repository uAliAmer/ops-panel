/**
 * Order assignment — the words the faces say (docs/ORDER_ASSIGNMENT_PLAN.md).
 *
 * The card's bubble, the order page's holder line, the popover's info line and
 * the toasts all speak through these, so an order reads the same everywhere.
 */
import type { Assignment, Order } from '$lib/api';
import { arDigits } from '$lib/utils/baghdadTime';

/** Statuses an order can still be worked in — the ones an owner can change on. */
export const OPEN_STATUSES = ['PENDING_REVIEW', 'PENDING', 'PROCESSING', 'APPROVED', 'PACKED', 'FAILED'];
export const isOpen = (order: Pick<Order, 'status'> | null | undefined) =>
	Boolean(order && OPEN_STATUSES.includes(order.status));

/** The reasons offered after a handover; «أخرى…» opens a field. */
export const REASONS = ['لا يوجد مخزون', 'أقرب للزبون', 'مشغول'];

type Forms = [string, string, string, string];
const MINUTES: Forms = ['دقيقة', 'دقيقتين', 'دقائق', 'دقيقة'];
const HOURS: Forms = ['ساعة', 'ساعتين', 'ساعات', 'ساعة'];
const DAYS: Forms = ['يوم', 'يومين', 'أيام', 'يومًا'];

/** «ساعة», «ساعتين», «٣ ساعات», «١٢ ساعة» — the way lock.ts counts. */
export function arCount(n: number, [one, two, few, many]: Forms): string {
	if (n === 1) return one;
	if (n === 2) return two;
	if (n <= 10) return `${arDigits(n)} ${few}`;
	return `${arDigits(n)} ${many}`;
}

/** «الآن», «منذ ١٢ دقيقة», «منذ ٣ ساعات», «منذ يومين». */
export function assignAge(at: string | null | undefined, now: number = Date.now()): string {
	if (!at) return '';
	const mins = Math.max(0, Math.round((now - new Date(at).getTime()) / 60_000));
	if (mins < 1) return 'الآن';
	if (mins < 60) return `منذ ${arCount(mins, MINUTES)}`;
	const hours = Math.round(mins / 60);
	if (hours < 24) return `منذ ${arCount(hours, HOURS)}`;
	return `منذ ${arCount(Math.round(hours / 24), DAYS)}`;
}

/** How it got there: «تلقائي — المخزون في عكد», «حوّله احمد — لا يوجد مخزون». */
export function howText(a: Assignment | null | undefined): string {
	if (!a) return '';
	switch (a.via) {
		case 'AUTO':
			return a.note ? `تلقائي — ${a.note}` : 'تلقائي';
		case 'HAND':
			return `حوّله ${a.by?.name ?? 'زميل'}${a.note ? ` — ${a.note}` : ''}`;
		case 'TAKE':
			return 'أخذه بنفسه';
		case 'LOCK':
			return 'مع حجز الطلب';
		case 'TYPED':
			return 'أنشأه بنفسه';
		default:
			return '';
	}
}

/** One line for a screen reader, and the face's title. */
export function holderLabel(a: Assignment | null | undefined): string {
	if (a?.to) return `عند ${a.to.name}`;
	if (a?.branch) return `لفرع ${a.branchName || a.branch}`;
	return 'بلا مسؤول';
}

/** Open orders: «عنده طلبان», «لا طلبات عنده». */
export function holdsText(n: number, mine = false): string {
	if (!n) return mine ? 'لا طلبات عندك' : 'لا طلبات عنده';
	return `${mine ? 'عندك' : 'عنده'} ${arCount(n, ['طلب', 'طلبان', 'طلبات', 'طلباً'])}`;
}
