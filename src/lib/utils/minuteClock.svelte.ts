/**
 * One shared clock that ticks once a minute, for anything that shows an age
 * ("waiting 3h"). A list of a hundred cards reads this one value instead of
 * each running its own interval.
 */
import { browser } from '$app/environment';

let now = $state(Date.now());
let started = false;

export const minuteClock = {
	get now() {
		if (browser && !started) {
			started = true;
			setInterval(() => (now = Date.now()), 60_000);
		}
		return now;
	}
};

/**
 * How long something has waited, short: 45د, 3س, 2ي. Null under an hour —
 * a fresh order does not need a number on it, and a card full of
 * "12د 13د 14د" is noise.
 */
export function waitLabel(since: string | Date | null | undefined, nowMs: number): string | null {
	if (!since) return null;
	const ms = nowMs - new Date(since).getTime();
	if (!Number.isFinite(ms) || ms < 60 * 60 * 1000) return null;
	const h = Math.floor(ms / 3_600_000);
	if (h < 24) return `${h}س`;
	return `${Math.floor(h / 24)}ي`;
}
