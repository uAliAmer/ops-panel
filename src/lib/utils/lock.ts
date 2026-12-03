/**
 * Order lock — «حجز الطلب», the reading half.
 *
 * An operator claims an order they mean to see through, and until they release
 * it nobody else can approve, pack, edit or send it. The case it was built for:
 * a new order arrives at night, the operator who read it plans to pack it in the
 * morning, and by morning somebody at the other branch has already shipped it —
 * under their name, with their decisions, and with no way back.
 *
 * The server is what enforces that (423 on every mutating call, and it blanks
 * the phone and the address out of the read). Everything here is how the panel
 * SAYS so: who holds it, since when, and which lines are hidden rather than
 * empty. A blurred placeholder is not a hidden value — there is nothing behind
 * it to reveal.
 */
import type { Order } from '$lib/api';
import { arDigits } from '$lib/utils/baghdadTime';

export type OrderLock = NonNullable<Order['lock']>;

/** Held by somebody else — the state that hides things and blocks buttons. */
export function lockedByOther(order: Order | null | undefined): boolean {
	return Boolean(order?.lock && !order.lock.mine);
}

/** Held by me — the state that shows a release button. */
export function lockedByMe(order: Order | null | undefined): boolean {
	return Boolean(order?.lock?.mine);
}

/**
 * Was this field blanked by the lock, or was it simply never there?
 *
 * The difference is the whole of the blur: a second phone the order never had
 * renders as nothing, while one that exists and is being withheld renders as a
 * grey smudge with a lock on it. Guessing from `=== null` would blur both.
 */
export function lockHides(order: Order | null | undefined, field: string): boolean {
	return Boolean(order?.lockRedacted?.includes(field));
}

/** Filler drawn under the blur. Right shape, no information — the real value
 *  never reached the browser, and the placeholder must not pretend it did. */
export const LOCK_FILLER = {
	phone: '٠٧٧٠ ٠٠٠ ٠٠٠٠',
	address: 'محلة ٠٠٠ زقاق ٠٠ دار ٠٠ — قرب الجامع',
	// Region reads beside the city, so the filler is shaped like an area name
	// rather than like a form field — a blurred «المنطقة» would announce itself
	// as a label, not as a withheld fact.
	region: 'حي الزهور',
	// Latin digits with a thousands comma, because that is what formatPrice
	// renders — a blurred smudge still has to be the right width and shape.
	price: '123,000',
	// One per blurred product line. Shaped like a real name and SKU so the row
	// keeps its height; the real ones never left the server.
	itemName: 'منتج ٠٠٠٠ — لون',
	itemSku: '00-000',
	pieces: '٠ قطع'
};

const HOURS: [string, string, string, string] = ['ساعة', 'ساعتين', 'ساعات', 'ساعة'];
const DAYS: [string, string, string, string] = ['يوم', 'يومين', 'أيام', 'يومًا'];

function arCount(n: number, [one, two, few, many]: [string, string, string, string]): string {
	if (n === 1) return one;
	if (n === 2) return two;
	if (n <= 10) return `${arDigits(n)} ${few}`;
	return `${arDigits(n)} ${many}`;
}

/**
 * How long it has been held: "منذ قليل", "منذ ٣ ساعات", "منذ يومين".
 *
 * Coarse on purpose. The number answers one question — is this somebody working
 * now, or somebody who claimed it and vanished — and to the minute would be a
 * precision nobody acts on.
 */
export function lockAge(lock: OrderLock | null | undefined, from: number = Date.now()): string {
	if (!lock?.at) return '';
	const mins = Math.round((from - new Date(lock.at).getTime()) / 60_000);
	if (mins < 60) return 'منذ قليل';
	const hours = Math.floor(mins / 60);
	if (hours < 24) return `منذ ${arCount(hours, HOURS)}`;
	return `منذ ${arCount(Math.floor(hours / 24), DAYS)}`;
}

/** One line for a chip: "محجوز لدى سيف · منذ ٣ ساعات". */
export function lockLabel(lock: OrderLock | null | undefined): string {
	if (!lock) return '';
	if (lock.mine) return 'محجوز لك';
	return `محجوز لدى ${lock.by.name}`;
}
