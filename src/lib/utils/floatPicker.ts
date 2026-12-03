/**
 * A composer's picker (GIF, emoji), lifted out of the thread and positioned
 * by hand against the composer box: `use:floatPicker={composer}`.
 *
 * Rendered in place it opened UNDER the top bars: every card on the order
 * detail is blurred, so each is its own stacking context and nothing inside
 * one can rise above the sticky headers whatever its z-index. So it moves to
 * <body> — or, inside the chat panel, to the panel itself: a modal sheet sets
 * pointer-events:none on <body> and traps focus, and the desktop panel
 * closes on any press outside its own box, so a picker outside either could
 * be seen but not used. A floating panel says so with `data-float-host`.
 */
export function floatPicker(node: HTMLElement, anchor: HTMLElement | null) {
  const host =
    anchor?.closest<HTMLElement>('[data-float-host], [role="dialog"]') ??
    document.body;
  host.appendChild(node);

  const MAX_H = 420;
  const MIN_H = 220;
  const GAP = 6;
  const EDGE = 8;

  /**
   * The lowest edge of any sticky or fixed bar along the top of the screen —
   * the app header and the order's own header both stay pinned there, and
   * the picker must open below them, not behind them.
   */
  function topLimit() {
    let limit = EDGE;
    for (const h of document.querySelectorAll<HTMLElement>("header")) {
      const pos = getComputedStyle(h).position;
      if (pos !== "sticky" && pos !== "fixed") continue;
      const r = h.getBoundingClientRect();
      if (!r.height || r.bottom <= 0 || r.top > window.innerHeight / 2)
        continue;
      // A header hidden behind the open sheet does not limit anything.
      if (host !== document.body && !host.contains(h)) continue;
      limit = Math.max(limit, r.bottom + GAP);
    }
    if (host !== document.body)
      limit = Math.max(limit, host.getBoundingClientRect().top + EDGE);
    return limit;
  }

  function place() {
    if (!anchor) return;
    const a = anchor.getBoundingClientRect();
    const vh = window.visualViewport?.height ?? window.innerHeight;
    const vw = window.innerWidth;
    const above = a.top - GAP - topLimit();
    const below = vh - a.bottom - GAP - EDGE;
    // Above is the habit (the box sits at the bottom of a chat); below only
    // when above cannot fit a usable grid and below has more room.
    const up = above >= Math.min(MAX_H, MIN_H + 80) || above >= below;
    const h = Math.max(160, Math.min(MAX_H, up ? above : below));
    const w = Math.min(384, vw - EDGE * 2, Math.max(a.width, 300));
    // RTL: the picker hangs from the composer's right edge, where the GIF
    // button is, and is held inside the screen.
    const left = Math.min(Math.max(EDGE, a.right - w), vw - w - EDGE);
    const top = up ? a.top - GAP - h : a.bottom + GAP;

    node.style.width = `${w}px`;
    node.style.height = `${h}px`;
    node.style.left = `${left}px`;
    node.style.top = `${top}px`;
    // A sheet that is transformed or blurred makes `fixed` relative to
    // itself rather than to the screen. Measure where the box actually
    // landed and take the difference back out.
    const r = node.getBoundingClientRect();
    if (Math.abs(r.left - left) > 0.5)
      node.style.left = `${left - (r.left - left)}px`;
    if (Math.abs(r.top - top) > 0.5)
      node.style.top = `${top - (r.top - top)}px`;
  }

  place();
  // Capture: the thread scrolls inside the order column, not the window.
  window.addEventListener("scroll", place, true);
  window.addEventListener("resize", place);
  window.visualViewport?.addEventListener("resize", place);
  return {
    destroy() {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      node.remove();
    },
  };
}
