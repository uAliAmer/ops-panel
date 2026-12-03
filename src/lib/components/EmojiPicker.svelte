<script lang="ts">
	/**
	 * The chat's emoji picker — `emoji-picker-element`, a web component with
	 * categories, recents ("الأكثر استخداماً"), skin tones and search. Picking
	 * INSERTS at the caret and leaves the picker open, the way a phone keyboard
	 * does: one reaction is often three emoji.
	 *
	 * Its data is served from our own static folder (`static/emoji/data.json`,
	 * the English emojibase set; there is no Arabic one), not its CDN default,
	 * and is kept in IndexedDB after the first open. Search therefore takes
	 * English words («heart», «ok»); browsing the categories needs none.
	 */
	import { onMount } from 'svelte';
	import { base } from '$app/paths';
	import { floatPicker } from '$lib/utils/floatPicker';

	type Props = {
		onPick: (emoji: string) => void;
		onClose: () => void;
		/** The composer it belongs to — the picker is placed against this box. */
		anchor: HTMLElement | null;
	};
	let { onPick, onClose, anchor }: Props = $props();

	let root = $state<HTMLDivElement | null>(null);

	const I18N = {
		categoriesLabel: 'الفئات',
		emojiUnsupportedMessage: 'جهازك لا يعرض الإيموجي الملوّنة.',
		favoritesLabel: 'المفضلة',
		loadingMessage: 'جاري التحميل…',
		networkErrorMessage: 'تعذّر تحميل الإيموجي.',
		regionLabel: 'اختيار إيموجي',
		searchDescription: 'تنقّل بالأسهم واضغط Enter للاختيار.',
		searchLabel: 'ابحث (بالإنكليزي)',
		searchResultsLabel: 'نتائج البحث',
		skinToneDescription: 'عند الفتح، تنقّل بالأسهم واضغط Enter للاختيار.',
		skinToneLabel: 'اختر لون البشرة (حالياً {skinTone})',
		skinTonesLabel: 'ألوان البشرة',
		skinTones: ['الافتراضي', 'فاتح', 'فاتح متوسط', 'متوسط', 'داكن متوسط', 'داكن'],
		categories: {
			custom: 'مخصص',
			'smileys-emotion': 'وجوه ومشاعر',
			'people-body': 'أشخاص',
			'animals-nature': 'حيوانات وطبيعة',
			'food-drink': 'أكل وشرب',
			'travel-places': 'سفر وأماكن',
			activities: 'أنشطة',
			objects: 'أشياء',
			symbols: 'رموز',
			flags: 'أعلام'
		}
	};

	onMount(() => {
		let picker: HTMLElement | null = null;
		let alive = true;
		const pick = (e: Event) => {
			const u = (e as CustomEvent<{ unicode?: string }>).detail?.unicode;
			if (u) onPick(u);
		};
		// Client-only: the module defines a custom element on import.
		void import('emoji-picker-element').then(({ Picker }) => {
			if (!alive || !root) return;
			const p = new Picker({
				dataSource: `${base}/emoji/data.json`,
				locale: 'en',
				i18n: I18N as never
			});
			const dark = document.documentElement.classList.contains('dark');
			p.classList.add(dark ? 'dark' : 'light');
			p.addEventListener('emoji-click', pick);
			root.appendChild(p);
			picker = p;
			// Into the search box, for the keyboard.
			requestAnimationFrame(() => p.shadowRoot?.querySelector<HTMLInputElement>('input')?.focus());
		});

		// A click outside, or Escape, closes it.
		const onDown = (e: PointerEvent) => {
			const t = e.target as Element | null;
			if (root && t && !root.contains(t) && !t.closest('[data-emoji-toggle]')) onClose();
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.stopPropagation();
				onClose();
			}
		};
		document.addEventListener('pointerdown', onDown, true);
		window.addEventListener('keydown', onKey, true);
		return () => {
			alive = false;
			picker?.removeEventListener('emoji-click', pick);
			document.removeEventListener('pointerdown', onDown, true);
			window.removeEventListener('keydown', onKey, true);
		};
	});
</script>

<div bind:this={root} use:floatPicker={anchor} class="emoji-pop" role="dialog" aria-label="إيموجي"></div>

<style>
	.emoji-pop {
		position: fixed;
		z-index: 80;
		overflow: hidden;
		border-radius: 16px;
		border: 1px solid color-mix(in oklch, var(--foreground) 9%, transparent);
		background: var(--popover);
		box-shadow:
			0 8px 24px -4px rgb(0 0 0 / 0.08),
			0 18px 44px -14px rgb(0 0 0 / 0.3);
	}
	.emoji-pop :global(emoji-picker) {
		width: 100%;
		height: 100%;
		--background: var(--popover);
		--border-color: transparent;
		--border-radius: 10px;
		--input-border-color: color-mix(in oklch, var(--foreground) 12%, transparent);
		--input-border-radius: 10px;
		--input-font-color: var(--foreground);
		--input-placeholder-color: var(--muted-foreground);
		--indicator-color: var(--primary);
		--button-hover-background: color-mix(in oklch, var(--foreground) 6%, transparent);
		--button-active-background: color-mix(in oklch, var(--foreground) 10%, transparent);
		--category-font-color: var(--muted-foreground);
		--outline-color: var(--ring);
		--emoji-size: 1.45rem;
		--num-columns: 8;
	}
</style>
