/**
 * The chosen face flies from where it was picked to where it lands — the
 * handover's one flourish (order assignment; the owner liked it as built in the
 * prototype, docs/prototypes/order-assignment.html — keep the numbers).
 *
 * Two layers so the path bends: the outer layer moves across on an ease-out,
 * the inner one rises a touch first and then drops in, scaling to the target's
 * size. Drawn in a fixed layer on <body>, above everything, and removed on
 * landing; the caller then pops the real face in its place.
 */
const reduce = () =>
	typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

type Box = { left: number; top: number; width: number; height: number };

const boxOf = (x: Element | Box | null | undefined): Box | null => {
	if (!x) return null;
	if (x instanceof Element) {
		const r = x.getBoundingClientRect();
		return r.width ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
	}
	return x;
};

export function flyFace(
	from: Element | Box | null | undefined,
	to: Element | Box | null | undefined,
	src: string,
	done?: () => void
): void {
	const a = boxOf(from);
	const b = boxOf(to);
	if (reduce() || !a || !b) {
		done?.();
		return;
	}
	const size = Math.min(a.width, a.height);
	const ax = a.left + (a.width - size) / 2;
	const ay = a.top + (a.height - size) / 2;
	const target = Math.min(b.width, b.height);

	const outer = document.createElement('div');
	outer.style.cssText = `position:fixed;z-index:200;pointer-events:none;left:${ax}px;top:${ay}px;width:${size}px;height:${size}px`;
	const inner = document.createElement('div');
	inner.style.cssText = 'width:100%;height:100%';
	const img = document.createElement('img');
	img.src = src;
	img.alt = '';
	img.style.cssText =
		'display:block;width:100%;height:100%;border-radius:9999px;object-fit:cover;box-shadow:0 6px 14px -4px rgb(0 0 0 / .35)';
	inner.appendChild(img);
	outer.appendChild(inner);
	document.body.appendChild(outer);

	const dx = b.left + b.width / 2 - (ax + size / 2);
	const dy = b.top + b.height / 2 - (ay + size / 2);
	const s = Math.min(1.4, Math.max(0.3, (target - 2) / size));
	const ms = 560;
	outer.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${dx}px)` }], {
		duration: ms,
		easing: 'cubic-bezier(0.3, 0.7, 0.2, 1)',
		fill: 'forwards'
	});
	const flight = inner.animate(
		[{ transform: 'translateY(0) scale(1)' }, { transform: `translateY(${dy}px) scale(${s})` }],
		{ duration: ms, easing: 'cubic-bezier(0.55, -0.4, 0.35, 1)', fill: 'forwards' }
	);
	flight.onfinish = () => {
		outer.remove();
		done?.();
	};
}

/** The landing: a squash where the face arrives. */
export function landFace(el: Element | null | undefined) {
	if (!el || reduce()) return;
	(el as HTMLElement).animate(
		[{ transform: 'scale(1.45)' }, { transform: 'scale(0.86)', offset: 0.55 }, { transform: 'none' }],
		{ duration: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
	);
}

/** An auto-assigned order arriving: the face drops onto the card. */
export function dropFace(el: Element | null | undefined) {
	if (!el || reduce()) return;
	(el as HTMLElement).animate(
		[
			{ transform: 'translateY(-14px) scale(0.4)', opacity: 0 },
			{ transform: 'translateY(0) scale(1.18)', opacity: 1, offset: 0.7 },
			{ transform: 'none', opacity: 1 }
		],
		{ duration: 480, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
	);
}
