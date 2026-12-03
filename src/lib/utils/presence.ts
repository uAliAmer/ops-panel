/**
 * The panel's heartbeat — who is "on" for the auto-assigner (order assignment).
 *
 * On means someone is actually at the panel: its window is in front and the
 * mouse, keyboard or a finger was used in the last 30 minutes. A desktop PWA
 * left open over a weekend is connected the whole time, which is why the
 * socket alone cannot say this. The beat is a small REST call, not a socket
 * event: the socket drops constantly, and a missed beat costs nothing.
 *
 * Sent once a minute while on, and at once when someone comes back after a
 * pause, so the turn sees them without waiting for the next tick.
 */
import { api } from '$lib/api';
import { DEMO } from '$lib/config';

const BEAT_MS = 60_000;
const IDLE_MS = 30 * 60_000;

export function startPresence(): () => void {
	if (DEMO || typeof window === 'undefined') return () => {};
	let lastInput = Date.now();
	let lastBeat = 0;

	const present = () => document.visibilityState === 'visible' && document.hasFocus();
	const beat = () => {
		if (!present() || Date.now() - lastInput > IDLE_MS) return;
		lastBeat = Date.now();
		void api.presence().catch(() => {
			/* next minute */
		});
	};
	const onInput = () => {
		const idleFor = Date.now() - lastInput;
		lastInput = Date.now();
		// Back after a while: say so now rather than at the next tick.
		if (idleFor > BEAT_MS || Date.now() - lastBeat > BEAT_MS) beat();
	};

	const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
	for (const e of events) window.addEventListener(e, onInput, { passive: true });
	window.addEventListener('focus', onInput);
	const timer = setInterval(beat, BEAT_MS);
	beat();

	return () => {
		for (const e of events) window.removeEventListener(e, onInput);
		window.removeEventListener('focus', onInput);
		clearInterval(timer);
	};
}
