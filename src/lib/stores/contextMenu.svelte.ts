/**
 * The panel's right-click menu, one for the whole app.
 *
 * A thing that has actions of its own (an order card, a chat line) builds its
 * items and calls `contextMenu.open(e, items)`. Anywhere else, the host in the
 * layout answers with the background menu: what the app can do from here — new
 * order, search, chat, the tabs — with whatever the current page has added
 * through `contextMenu.setPageItems()`.
 *
 * The browser's own menu is never far: Shift + right-click always gets it, and
 * so does a right-click on a link, a field, an image or selected text, because
 * there "copy" or "open in new tab" is what was meant (`keepNative`).
 */
import type { Component } from 'svelte';

export type MenuAction = {
	label: string;
	icon?: Component;
	onSelect: () => unknown;
	/** A small note on the left: a shortcut, or the value about to be copied. */
	hint?: string;
	danger?: boolean;
	disabled?: boolean;
	/** Shown ticked — the current tab, a setting that is on. */
	checked?: boolean;
};
export type MenuItem =
	| MenuAction
	| { separator: true }
	| { heading: string; sub?: string }
	/** A quiet line of help at the foot of the menu. */
	| { note: string };

export const isAction = (i: MenuItem): i is MenuAction => 'onSelect' in i;

type OpenMenu = { x: number; y: number; items: MenuItem[] };

/** Separators only between groups: none leading, trailing, or doubled. */
export function tidy(items: MenuItem[]): MenuItem[] {
	const out: MenuItem[] = [];
	for (const i of items) {
		if ('separator' in i && (!out.length || 'separator' in out[out.length - 1])) continue;
		out.push(i);
	}
	while (out.length && 'separator' in out[out.length - 1]) out.pop();
	return out;
}

/** Leave this right-click to the browser? */
export function keepNative(e: MouseEvent): boolean {
	if (e.shiftKey) return true;
	const t = e.target as HTMLElement | null;
	if (t?.closest('a[href], input, textarea, select, img, video, [contenteditable="true"]')) return true;
	return Boolean(window.getSelection()?.toString().trim());
}

class ContextMenuStore {
	current = $state<OpenMenu | null>(null);
	#pageItems: (() => MenuItem[]) | null = null;

	/** Open at the pointer. Does nothing (and leaves the browser's menu) when keepNative says so. */
	open(e: MouseEvent, items: MenuItem[]) {
		if (keepNative(e)) return;
		const list = tidy(items);
		if (!list.some(isAction)) return;
		e.preventDefault();
		this.current = { x: e.clientX, y: e.clientY, items: list };
	}

	close() {
		this.current = null;
	}

	/**
	 * What the current page adds to the background menu. Returns the undo, for
	 * an $effect to hand back so the items leave with the page.
	 */
	setPageItems(fn: () => MenuItem[]) {
		this.#pageItems = fn;
		return () => {
			if (this.#pageItems === fn) this.#pageItems = null;
		};
	}

	pageItems(): MenuItem[] {
		return this.#pageItems?.() ?? [];
	}
}

export const contextMenu = new ContextMenuStore();
