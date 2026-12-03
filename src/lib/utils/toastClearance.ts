// Toasts float above whatever bar is pinned to the bottom of the screen.
//
// A bottom toast at a fixed offset landed on the phone's tab capsule and, on a
// desktop, on the order's action dock — the two places an operator presses
// most. Each bottom bar wears `use:toastClearance`; this measures how much of
// the screen's foot they take and writes it to `--toast-clear` on <html>, and
// the Toaster (components/ui/sonner) adds it to its bottom offset.
//
// Only a bar that sits at the bottom edge counts: a hidden one (`lg:hidden` at
// desktop width) measures 0, and a dock that a short page leaves mid-screen
// is not in a bottom toast's way.

const nodes = new Set<HTMLElement>();
let frame = 0;

function measure(): void {
	frame = 0;
	const vh = window.innerHeight;
	let clear = 0;
	for (const node of nodes) {
		const r = node.getBoundingClientRect();
		if (r.height === 0 || vh - r.bottom > 48) continue;
		clear = Math.max(clear, vh - r.top);
	}
	document.documentElement.style.setProperty('--toast-clear', `${Math.round(clear)}px`);
}

function schedule(): void {
	if (!frame) frame = requestAnimationFrame(measure);
}

export function toastClearance(node: HTMLElement) {
	nodes.add(node);
	if (nodes.size === 1) window.addEventListener('resize', schedule);
	const ro = new ResizeObserver(schedule);
	ro.observe(node);
	schedule();
	return {
		destroy() {
			ro.disconnect();
			nodes.delete(node);
			if (nodes.size === 0) window.removeEventListener('resize', schedule);
			schedule();
		}
	};
}
