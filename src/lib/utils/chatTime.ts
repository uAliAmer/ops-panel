/**
 * Chat times, in English with Latin digits: «٠٢‏/١٢، ٠١:٠٠ م» was hard to read
 * at chat size. A message carries only its clock time; the day goes on a
 * divider in the thread («Today», «Yesterday», «25 November»), the way a chat
 * app does it. Render either inside a dir="ltr" element, or the RTL line
 * reorders "1:00 PM".
 */

const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' });
const dayMonthYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const dayMonthShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Whole calendar days between `iso` and now: 0 today, 1 yesterday. */
function daysAgo(iso: string, now = new Date()): number {
	return Math.round((startOfDay(now) - startOfDay(new Date(iso))) / 86_400_000);
}

/** "1:00 PM" */
export const clockTime = (iso: string) => clock.format(new Date(iso));

/** The thread's divider: "Today", "Yesterday", "25 November" (with the year once it is not this one). */
export function dayLabel(iso: string, now = new Date()): string {
	const n = daysAgo(iso, now);
	if (n === 0) return 'Today';
	if (n === 1) return 'Yesterday';
	const d = new Date(iso);
	return d.getFullYear() === now.getFullYear() ? dayMonth.format(d) : dayMonthYear.format(d);
}

/** Two instants on the same calendar day? */
export const sameDay = (a: string, b: string) => startOfDay(new Date(a)) === startOfDay(new Date(b));

/** One line where there is no divider (the mentions list): "Today 1:00 PM", "25 Nov 1:00 PM". */
export function dayAndTime(iso: string, now = new Date()): string {
	const n = daysAgo(iso, now);
	const day = n === 0 ? 'Today' : n === 1 ? 'Yesterday' : dayMonthShort.format(new Date(iso));
	return `${day} ${clockTime(iso)}`;
}
