/**
 * UI sounds — a soft "thud" when something is pressed, and a breath of air when
 * the page slides to another screen.
 *
 * Everything is synthesised with Web Audio: no file to fetch or cache, nothing
 * to decode on the first press, and a sound is tuned by editing a number.
 *
 *   press    sine 480 → 240 Hz over 40 ms, gone by 70 ms. The reference sound.
 *   primary  the same thud at 0.75× pitch — a main action (`bg-primary`) feels heavier.
 *   tick     the same thud, higher and quieter — tabs, switches, menu items:
 *            choosing something, not doing something.
 *   nav      band-passed noise swept up (deeper) or down (back), timed to the
 *            200 ms page slide in +layout.svelte.
 *
 * The thud carries a quiet octave on top. A phone speaker reproduces almost
 * nothing under ~400 Hz, so the bare 480 → 240 sweep is a laptop sound; the
 * octave is what keeps it a tap, not silence, on the phones this panel is used on.
 *
 * WHEN a press sounds matters more than the sound:
 *   mouse     on pointerdown — immediate, like a physical key.
 *   touch     on click — a finger that lands on a card and then scrolls never
 *             produces a click (the browser sends pointercancel instead). Playing
 *             on touch-down would thud on every scroll through the order list.
 *   keyboard  on the click that Enter / Space synthesise (detail === 0).
 *
 * Event cues (success, error, lock, connection, sheet, copy, menu, shutter) are
 * further down, under CUES, and are played by name with `uiSound.cue()`.
 *
 * An order card is a <div> with a click handler, not a button, so it is
 * listed by name; `.apple-press` covers the other pressable surfaces styled
 * as such.
 *
 * Output is twice the reference snippet's gain, and the octave is louder
 * than first shipped: at the reference level a phone speaker played nearly
 * nothing, and operators heard no sound at all.
 *
 * Opt out per element (or subtree) with `data-sound="off"`; force a voice with
 * `data-sound="press" | "primary" | "tick"`.
 *
 * These are UI sounds only. The chat, new-order and reminder alerts are separate
 * (chatSound.ts, notifier.ts) and this switch does not silence them: muting the
 * taps must never cost an operator an alert.
 *
 * Best-effort throughout, like chatSound.ts: a browser that refuses audio gets
 * silence, never an error.
 */
import { browser } from '$app/environment';

type Voice = 'press' | 'primary' | 'tick';

const KEY = 'ui-sounds';
/** The reference "soft" preset's volume. */
const VOLUME = 0.55;
/**
 * A mouse press plays at this fraction of the thud. The thud's level was raised
 * for phone speakers, which play almost nothing under ~400 Hz; on a desktop's
 * speakers — where the operators actually work — that same level was loud on
 * every click. Touch and keyboard presses keep the full level.
 */
const MOUSE_LEVEL = 0.45;
/** Presses closer together than this are one press (label → input, key repeat). */
const MIN_GAP_MS = 40;
/**
 * A running AudioContext holds the output stream open, which on a phone is
 * battery for nothing. Suspend after this much quiet; the next press resumes it.
 */
const IDLE_MS = 30_000;

const PRESSABLE =
	'button, a[href], [role="button"], [role="tab"], [role="switch"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="checkbox"], [role="radio"], input[type="checkbox"], input[type="radio"], input[type="submit"], input[type="button"], summary, [data-order-card], .apple-press';
const TICKY =
	'[role="tab"], [role="switch"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="checkbox"], [role="radio"], input[type="checkbox"], input[type="radio"], summary';

// ---------------------------------------------------------------- setting

let enabled = $state(readStored());

function readStored(): boolean {
	if (!browser) return true;
	try {
		return localStorage.getItem(KEY) !== 'off';
	} catch {
		return true;
	}
}

// ---------------------------------------------------------------- engine

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let noise: AudioBuffer | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let lastPress = 0;

function context(): AudioContext | null {
	if (!browser) return null;
	try {
		if (!ctx) {
			const Ctor =
				window.AudioContext ??
				(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
			if (!Ctor) return null;
			ctx = new Ctor({ latencyHint: 'interactive' });
			out = ctx.createGain();
			out.gain.value = VOLUME * 0.6;
			out.connect(ctx.destination);
		}
		// Suspended until the first gesture, after idling, or by the OS
		// ('interrupted' on iOS). Anything scheduled now plays once it runs.
		if (ctx.state !== 'running') void ctx.resume().catch(() => {});
		clearTimeout(idleTimer);
		idleTimer = setTimeout(() => void ctx?.suspend().catch(() => {}), IDLE_MS);
		return ctx;
	} catch {
		return null;
	}
}

/** The thud. `pitch` scales both ends of the sweep; `level` scales the peak. */
function thud(pitch: number, level: number) {
	const c = context();
	if (!c || !out) return;
	try {
		const t = c.currentTime;
		const g = c.createGain();
		// 2 ms attack: a hard start clicks; exponential decay reads as "soft".
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(0.9 * level, t + 0.002);
		g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
		g.connect(out);

		const body = c.createOscillator();
		body.type = 'sine';
		body.frequency.setValueAtTime(480 * pitch, t);
		body.frequency.exponentialRampToValueAtTime(240 * pitch, t + 0.04);
		body.connect(g);

		// The octave for phone speakers: quieter, and gone in half the time so
		// it adds presence without turning the thud into a click.
		const top = c.createOscillator();
		const tg = c.createGain();
		top.type = 'sine';
		top.frequency.setValueAtTime(960 * pitch, t);
		top.frequency.exponentialRampToValueAtTime(480 * pitch, t + 0.04);
		tg.gain.setValueAtTime(0.0001, t);
		tg.gain.exponentialRampToValueAtTime(0.5 * level, t + 0.002);
		tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
		top.connect(tg).connect(out);

		body.start(t);
		top.start(t);
		body.stop(t + 0.08);
		top.stop(t + 0.05);
		body.onended = () => g.disconnect();
		top.onended = () => tg.disconnect();
	} catch {
		/* silence */
	}
}

/** A quarter second of white noise, made once and shared by every airy sound. */
function makeNoise(c: AudioContext): AudioBuffer {
	const b = c.createBuffer(1, Math.ceil(c.sampleRate * 0.25), c.sampleRate);
	const d = b.getChannelData(0);
	for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
	return b;
}

function whoosh(direction: number) {
	const c = context();
	if (!c || !out) return;
	try {
		noise ??= makeNoise(c);
		const t = c.currentTime;
		const src = c.createBufferSource();
		src.buffer = noise;

		// Air rising for a screen coming in, falling for one going back.
		const bp = c.createBiquadFilter();
		bp.type = 'bandpass';
		bp.Q.value = 0.9;
		const [from, to] = direction < 0 ? [2200, 700] : [700, 2200];
		bp.frequency.setValueAtTime(from, t);
		bp.frequency.exponentialRampToValueAtTime(to, t + 0.18);

		// Swells with the slide's ease-out and is gone as it settles. Peak 0.35
		// (was 0.8): it plays on every screen change, and at 0.8 the air was
		// louder than the tap that caused it.
		const g = c.createGain();
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(0.35, t + 0.05);
		g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);

		src.connect(bp).connect(g).connect(out);
		src.start(t);
		src.stop(t + 0.22);
		src.onended = () => g.disconnect();
	} catch {
		/* silence */
	}
}

// ---------------------------------------------------------------- event cues
//
// Sounds for things that HAPPEN rather than things pressed. Same engine, same
// output gain, same mute switch. The shapes were auditioned as WAV renders
// before they were wired; change the numbers here, not the call sites.

type ToneOpts = { at?: number; glide?: number; attack?: number; type?: OscillatorType };

/** One note: exponential attack, exponential decay to nothing by `dur`. */
function tone(c: AudioContext, f0: number, f1: number, dur: number, peak: number, o: ToneOpts = {}) {
	if (!out) return;
	const t = c.currentTime + (o.at ?? 0);
	const attack = o.attack ?? 0.004;
	const osc = c.createOscillator();
	osc.type = o.type ?? 'sine';
	osc.frequency.setValueAtTime(f0, t);
	if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(f1, t + (o.glide ?? dur));
	const g = c.createGain();
	g.gain.setValueAtTime(0.0001, t);
	g.gain.exponentialRampToValueAtTime(peak, t + attack);
	g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
	osc.connect(g).connect(out);
	osc.start(t);
	osc.stop(t + dur + 0.02);
	osc.onended = () => g.disconnect();
}

/** Band-passed noise whose centre sweeps f0 → f1: air, clicks, shutters. */
function air(c: AudioContext, dur: number, peak: number, f0: number, f1: number, q = 0.9, at = 0, attack = 0.002) {
	if (!out) return;
	noise ??= makeNoise(c);
	const t = c.currentTime + at;
	const src = c.createBufferSource();
	src.buffer = noise;
	const bp = c.createBiquadFilter();
	bp.type = 'bandpass';
	bp.Q.value = q;
	bp.frequency.setValueAtTime(f0, t);
	if (f1 !== f0) bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
	const g = c.createGain();
	g.gain.setValueAtTime(0.0001, t);
	g.gain.exponentialRampToValueAtTime(peak, t + attack);
	g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
	src.connect(bp).connect(g).connect(out);
	src.start(t);
	src.stop(t + dur + 0.02);
	src.onended = () => g.disconnect();
}

export type Cue =
	| 'success'
	| 'error'
	| 'lock'
	| 'unlock'
	| 'lockBroken'
	| 'offline'
	| 'online'
	| 'sheetOpen'
	| 'sheetClose'
	| 'copy'
	| 'menu'
	| 'shutter'
	| 'focus';

const CUES: Record<Cue, (c: AudioContext) => void> = {
	// An order moved forward (approved, packed, handed over): two rising bell
	// notes, the second held — the one "done" sound in the app.
	success(c) {
		tone(c, 784, 784, 0.14, 0.45);
		tone(c, 1568, 1568, 0.1, 0.07);
		tone(c, 1175, 1175, 0.38, 0.45, { at: 0.09 });
		tone(c, 2350, 2350, 0.2, 0.06, { at: 0.09 });
	},
	// Something failed: two low bonks, falling. Triangle, so it reads as wood
	// rather than an alarm — a failed request is common and not an emergency.
	error(c) {
		tone(c, 330, 300, 0.11, 0.5, { type: 'triangle' });
		tone(c, 247, 220, 0.16, 0.5, { type: 'triangle', at: 0.12 });
	},
	// «حجز الطلب»: a latch clicking shut, then the weight of it.
	lock(c) {
		air(c, 0.025, 0.5, 4000, 3000, 2);
		thudAt(c, 0.8, 1, 0.03);
	},
	// Released: the reverse — the weight lifts, then a lighter click.
	unlock(c) {
		thudAt(c, 1.1, 0.8, 0);
		air(c, 0.02, 0.4, 5000, 5000, 2, 0.04);
	},
	// An admin broke this operator's claim: the only cue that asks for attention.
	lockBroken(c) {
		[880, 660, 880, 660].forEach((f, i) => tone(c, f, f, 0.12, 0.3, { type: 'triangle', at: i * 0.14 }));
	},
	// Live updates stopped / came back: one slow glide down, one up.
	offline(c) {
		tone(c, 660, 330, 0.32, 0.4, { glide: 0.3, attack: 0.02 });
	},
	online(c) {
		tone(c, 440, 880, 0.32, 0.4, { glide: 0.25, attack: 0.02 });
	},
	// A sheet rising: air going up that lands on a soft thud; closing, air falling.
	sheetOpen(c) {
		air(c, 0.2, 0.8, 600, 2000);
		thudAt(c, 1.2, 0.4, 0.17);
	},
	sheetClose(c) {
		air(c, 0.18, 0.7, 2000, 600);
	},
	// Copied: two tiny ticks, the second higher.
	copy(c) {
		tone(c, 2200, 2200, 0.03, 0.22, { attack: 0.001 });
		tone(c, 2800, 2800, 0.035, 0.22, { attack: 0.001, at: 0.06 });
	},
	// A right-click menu opening: the copy cue's two clean ticks, a step lower
	// (1760 -> 2350 Hz), so it keeps that crispness and still tells itself apart
	// from a copy made out of the menu a moment later. Pure sines, no air: the
	// first version had a puff of noise and a sparkle, and was the busier sound.
	menu(c) {
		tone(c, 1760, 1760, 0.03, 0.2, { attack: 0.001 });
		tone(c, 2350, 2350, 0.035, 0.2, { attack: 0.001, at: 0.05 });
	},
	// Stepping into a field: a small glassy tink, quieter than any press —
	// it answers every move through a form and must never get tiring.
	focus(c) {
		tone(c, 1480, 1320, 0.05, 0.16, { attack: 0.002, glide: 0.03 });
		tone(c, 2960, 2960, 0.025, 0.04, { attack: 0.001 });
	},
	// Pack photo taken: the two blades of a shutter.
	shutter(c) {
		air(c, 0.03, 1, 3500, 2500, 1.2, 0, 0.001);
		thudAt(c, 1.6, 0.3, 0);
		air(c, 0.045, 0.9, 2500, 1800, 1.2, 0.07, 0.001);
	}
};

/** The press thud, delayed — for cues built on it. */
function thudAt(c: AudioContext, pitch: number, level: number, at: number) {
	tone(c, 480 * pitch, 240 * pitch, 0.07, 0.9 * level, { at, glide: 0.04, attack: 0.002 });
	tone(c, 960 * pitch, 480 * pitch, 0.035, 0.5 * level, { at, glide: 0.04, attack: 0.002 });
}

function playCue(name: Cue) {
	const c = context();
	if (!c) return;
	try {
		CUES[name](c);
	} catch {
		/* silence */
	}
}

function voiceOf(el: Element): Voice {
	const forced = el.closest('[data-sound]')?.getAttribute('data-sound');
	if (forced === 'press' || forced === 'primary' || forced === 'tick') return forced;
	if (el.matches(TICKY)) return 'tick';
	// `bg-primary` is the solid main-action fill, both on <Button> (its default
	// variant) and on the hand-rolled buttons. `bg-primary/10` is a tint and is
	// a different class, so it does not match.
	if (el.classList.contains('bg-primary')) return 'primary';
	return 'press';
}

function play(voice: Voice, level = 1) {
	if (voice === 'primary') thud(0.75, level);
	else if (voice === 'tick') thud(1.35, 0.55 * level);
	else thud(1, level);
}

// ---------------------------------------------------------------- public

export const uiSound = {
	get enabled() {
		return enabled;
	},
	set(on: boolean) {
		enabled = on;
		try {
			localStorage.setItem(KEY, on ? 'on' : 'off');
		} catch {
			/* private mode — the choice lasts this session */
		}
		// Turning them on answers with one, so the operator hears what they chose.
		if (on) play('press');
	},
	toggle() {
		this.set(!enabled);
	},
	/** A press, for code that acts without a pressable element under the finger. */
	press(voice: Voice = 'press') {
		if (enabled) play(voice);
	},
	/** Something happened — see CUES. */
	cue(name: Cue) {
		if (enabled) playCue(name);
	},
	/** The page is sliding to another screen: 1 = deeper, -1 = back. */
	nav(direction: number) {
		if (enabled) whoosh(direction);
	}
};

/**
 * One pair of capture listeners covers every pressable in the app, including
 * ones added later — nothing to wire per component. Returns the cleanup.
 */
export function installSoundCues(): () => void {
	let lastDownType = '';

	function pressable(target: EventTarget | null): Element | null {
		if (!(target instanceof Element)) return null;
		const el = target.closest(PRESSABLE);
		if (!el) return null;
		if (el.closest('[data-sound="off"]')) return null;
		if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return null;
		return el;
	}

	function fire(el: Element, level = 1) {
		if (!enabled) return;
		const now = performance.now();
		if (now - lastPress < MIN_GAP_MS) return;
		lastPress = now;
		play(voiceOf(el), level);
	}

	function onDown(e: PointerEvent) {
		lastDownType = e.pointerType;
		if (e.pointerType !== 'mouse' || e.button !== 0) return;
		const el = pressable(e.target);
		if (el) fire(el, MOUSE_LEVEL);
	}

	function onClick(e: MouseEvent) {
		// Programmatic el.click() is the app acting, not the operator.
		if (!e.isTrusted) return;
		// A mouse press already sounded on pointerdown. detail 0 is a keyboard
		// activation, which has no pointerdown at all.
		if (e.detail !== 0 && lastDownType === 'mouse') return;
		const el = pressable(e.target);
		if (el) fire(el);
	}

	// Every failure in the app ends in a toast.error — dozens of call sites, and
	// a loading toast that turns into an error changes `data-type` in place. So
	// the error cue listens to sonner's DOM, once, instead of to each caller.
	const heard = new WeakSet<Element>();
	function checkToast(el: Element) {
		if (el.getAttribute('data-type') !== 'error' || !el.hasAttribute('data-sonner-toast')) return;
		if (heard.has(el)) return;
		heard.add(el);
		uiSound.cue('error');
	}
	const observer = new MutationObserver((records) => {
		for (const r of records) {
			if (r.type === 'attributes') {
				checkToast(r.target as Element);
				continue;
			}
			for (const n of r.addedNodes) {
				if (!(n instanceof Element)) continue;
				checkToast(n);
				n.querySelectorAll('[data-sonner-toast]').forEach(checkToast);
			}
		}
	});
	observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-type'] });

	// Moving into a text field. Only when the operator moved there — a click
	// or Tab/Enter within the last moment — so autofocus on a page and code
	// putting the cursor back (the chat box after a send) stay silent.
	let lastUserMove = 0;
	const markMove = () => (lastUserMove = performance.now());
	function onKeyMove(e: KeyboardEvent) {
		if (e.key === 'Tab' || e.key === 'Enter') markMove();
	}
	function onFocusIn(e: FocusEvent) {
		const el = e.target;
		if (!(el instanceof HTMLElement)) return;
		const field =
			el instanceof HTMLTextAreaElement ||
			el instanceof HTMLSelectElement ||
			(el instanceof HTMLInputElement && !/^(checkbox|radio|button|submit|range|file|hidden)$/.test(el.type)) ||
			el.isContentEditable;
		if (!field || el.closest('[data-sound="off"]')) return;
		if (performance.now() - lastUserMove > 400) return;
		uiSound.cue('focus');
	}
	document.addEventListener('pointerdown', markMove, true);
	document.addEventListener('keydown', onKeyMove, true);
	document.addEventListener('focusin', onFocusIn, true);

	document.addEventListener('pointerdown', onDown, true);
	document.addEventListener('click', onClick, true);
	return () => {
		document.removeEventListener('pointerdown', markMove, true);
		document.removeEventListener('keydown', onKeyMove, true);
		document.removeEventListener('focusin', onFocusIn, true);
		observer.disconnect();
		document.removeEventListener('pointerdown', onDown, true);
		document.removeEventListener('click', onClick, true);
	};
}
