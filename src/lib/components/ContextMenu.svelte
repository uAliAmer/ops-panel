<script lang="ts">
	/**
	 * The right-click menu itself: drawn at the pointer, kept on screen, and
	 * driven by the keyboard as well as the mouse (arrows, Home/End, Enter,
	 * Escape). Usually drawn by ContextMenuHost from the shared store; a screen
	 * inside a bits-ui sheet (the chat) draws its own copy instead, because the
	 * sheet's focus trap swallows clicks on anything outside it.
	 */
	import { onMount, tick } from 'svelte';
	import { fade } from 'svelte/transition';
	import { Check } from '@lucide/svelte';
	import { cn } from '$lib/utils';
	import { haptic } from '$lib/utils/haptic';
	import { uiSound } from '$lib/utils/uiSound.svelte';
	import { isAction, type MenuAction, type MenuItem } from '$lib/stores/contextMenu.svelte';

	type Props = { x: number; y: number; items: MenuItem[]; onClose: () => void };
	let { x, y, items, onClose }: Props = $props();

	let el = $state<HTMLDivElement | null>(null);

	/**
	 * At the pointer, opening to its left like the system menu does in RTL, and
	 * flipped back inside the window near an edge. Measured rather than assumed:
	 * inside a transformed sheet `position: fixed` is relative to the sheet, so
	 * where the box actually landed is the only reliable origin.
	 */
	function place(node: HTMLElement) {
		node.style.left = '0px';
		node.style.top = '0px';
		const o = node.getBoundingClientRect();
		let left = x - o.width;
		let top = y;
		if (left < 8) left = Math.min(x, window.innerWidth - o.width - 8);
		if (top + o.height > window.innerHeight - 8) top = Math.max(8, y - o.height);
		node.style.left = `${left - o.left}px`;
		node.style.top = `${top - o.top}px`;
		// Flipped above the pointer: unfold from the bottom and cascade upward,
		// so the motion always starts where the click was.
		node.style.setProperty('--up', top < y ? '1' : '0');
	}

	$effect(() => {
		// Re-placed when the same menu is re-opened somewhere else.
		void x;
		void y;
		void items;
		if (el) place(el);
	});

	const buttons = () => [...(el?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [])];

	onMount(() => {
		uiSound.cue('menu');
		haptic(8);
		// Focus the menu, not its first item: a right-click should not look as
		// if it has already chosen something. The first arrow press picks.
		void tick().then(() => el?.focus());
		const away = (e: PointerEvent) => {
			if (!el?.contains(e.target as Node)) onClose();
		};
		const gone = () => onClose();
		// Escape from anywhere, not only while the menu holds focus: a click that
		// opened it may have left focus on whatever the page focused next.
		const esc = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			e.preventDefault();
			e.stopPropagation();
			onClose();
		};
		window.addEventListener('keydown', esc, true);
		// Capture, so a panel that stops propagation cannot keep the menu open.
		window.addEventListener('pointerdown', away, true);
		window.addEventListener('scroll', gone, true);
		window.addEventListener('resize', gone);
		window.addEventListener('blur', gone);
		return () => {
			window.removeEventListener('pointerdown', away, true);
			window.removeEventListener('keydown', esc, true);
			window.removeEventListener('scroll', gone, true);
			window.removeEventListener('resize', gone);
			window.removeEventListener('blur', gone);
		};
	});

	function onKey(e: KeyboardEvent) {
		const list = buttons();
		const at = list.indexOf(document.activeElement as HTMLButtonElement);
		const go = (i: number) => list[(i + list.length) % list.length]?.focus();
		if (e.key === 'ArrowDown') go(at + 1);
		else if (e.key === 'ArrowUp') go(at < 0 ? list.length - 1 : at - 1);
		else if (e.key === 'Home') go(0);
		else if (e.key === 'End') go(list.length - 1);
		else if (e.key === 'Escape' || e.key === 'Tab') onClose();
		else return;
		e.preventDefault();
		e.stopPropagation();
	}

	function run(item: MenuAction) {
		if (item.disabled) return;
		haptic(8);
		onClose();
		void item.onSelect();
	}
</script>

<div
	bind:this={el}
	role="menu"
	tabindex="-1"
	dir="rtl"
	onkeydown={onKey}
	oncontextmenu={(e) => e.preventDefault()}
	class="cm bg-popover/95 border-border/60 fixed z-[95] max-h-[80vh] min-w-52 max-w-72 overflow-y-auto rounded-xl border p-1 text-sm shadow-2xl outline-none backdrop-blur-md"
	style="--n: {items.length}"
	out:fade={{ duration: 90 }}
>
	{#each items as item, i (i)}
		{#if 'separator' in item}
			<div class="cm-row bg-border/70 mx-2 my-1 h-px" style="--i: {i}"></div>
		{:else if 'heading' in item}
			<div class="cm-row px-3 pt-1.5 pb-1" style="--i: {i}">
				<div class="truncate text-xs font-black">{item.heading}</div>
				{#if item.sub}<div class="text-muted-foreground truncate text-[10px] font-semibold tabular-nums">{item.sub}</div>{/if}
			</div>
		{:else if 'note' in item}
			<div class="cm-row text-muted-foreground px-3 py-1 text-[10px] font-semibold" style="--i: {i}">{item.note}</div>
		{:else if isAction(item)}
			{@const Icon = item.icon}
			<button
				type="button"
				role="menuitem"
				disabled={item.disabled}
				style="--i: {i}"
				class={cn(
					'cm-row flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-right font-bold outline-none transition-colors disabled:opacity-40',
					item.danger
						? 'text-rose-600 hover:bg-rose-500/10 focus-visible:bg-rose-500/10 dark:text-rose-400'
						: 'hover:bg-secondary/80 focus-visible:bg-secondary/80'
				)}
				onclick={() => run(item)}
			>
				<span class="text-muted-foreground flex size-4 shrink-0 items-center justify-center">
					{#if item.checked}
						<Check class="text-primary size-4" />
					{:else if Icon}
						<Icon class="size-4" />
					{/if}
				</span>
				<span class="min-w-0 flex-1 truncate">{item.label}</span>
				{#if item.hint}
					<span class="text-muted-foreground max-w-28 shrink-0 truncate text-[10px] font-semibold tabular-nums" dir="ltr">{item.hint}</span>
				{/if}
			</button>
		{/if}
	{/each}
</div>

<style>
	/*
	 * Opening: the panel unfolds from the edge nearest the pointer (a clip, not a
	 * scale — a scaled box would throw off the measuring in place()), and its
	 * rows follow one after another, 14 ms apart, each fading in from a few
	 * pixels back. --up (set by place()) turns both around when the menu opened
	 * above the pointer. The cascade stops growing after eight rows so a long
	 * menu is not still arriving when the hand has moved on.
	 */
	.cm {
		--up: 0;
		animation: cm-unfold 200ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
	}
	.cm-row {
		animation: cm-row 240ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
		animation-delay: calc(
			20ms + min(8, var(--i) + var(--up) * (var(--n) - 1 - 2 * var(--i))) * 14ms
		);
	}
	@keyframes cm-unfold {
		from {
			opacity: 0;
			clip-path: inset(calc(var(--up) * 88%) 0 calc((1 - var(--up)) * 88%) 0 round 12px);
		}
		to {
			opacity: 1;
			clip-path: inset(0 0 0 0 round 12px);
		}
	}
	@keyframes cm-row {
		from {
			opacity: 0;
			transform: translateY(calc(8px * var(--up) - 4px));
		}
		to {
			opacity: 1;
			transform: none;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.cm,
		.cm-row {
			animation: none;
		}
	}
</style>
