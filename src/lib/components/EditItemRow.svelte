<script lang="ts">
	import { Input } from '$lib/components/ui/input';
	import { Button } from '$lib/components/ui/button';
	import { X, Gift, Package, ChevronDown, Warehouse, Minus, Plus } from '@lucide/svelte';
	import { api, type OrderItem, type Product, type ErpPriceTier } from '$lib/api';
	import { cn, NO_SPINNER } from '$lib/utils';
	import { formatPrice } from '$lib/utils/format';
	import { resolveImage } from '$lib/utils/image';
	import { haptic } from '$lib/utils/haptic';
	import { auth } from '$lib/stores/auth.svelte';

	type Props = {
		item: OrderItem;
		onChange: (field: keyof OrderItem, value: unknown) => void;
		onRemove: () => void;
		/** A dropship order: the wholesaler's price and our shelf price for a
		 *  SKU. The line then carries THEIR price — it is what the ERP invoice
		 *  bills them and what Genelog counts as their cost — and the shelf
		 *  price rides along as `salePrice` for the order total. */
		resellerPrice?: (sku: string) => Promise<{ cost: number; retail: number } | null>;
		/** A saved order's edit: a line still at the SKU and price it was saved
		 *  with is not judged against the operator's pricing level — the backend
		 *  only checks lines that are new or re-priced, and so does the row. */
		keepSaved?: boolean;
	};
	let { item, onChange, onRemove, resellerPrice, keepSaved = false }: Props = $props();
	// What the line held when the row opened; read once, on purpose.
	// svelte-ignore state_referenced_locally
	const savedSku = (item.sku ?? '').trim();
	// svelte-ignore state_referenced_locally
	const savedPrice = Number(item.unitPrice) || 0;
	// A line that opens with a code (a saved order's, a draft's) opens with the
	// name and picture set for that code. Once the code is retyped they describe
	// another product, and are the row's to replace like any it filled in
	// itself — they used to stay: 1-41's «… ابيض» rode onto 1-42 (#5e7eed63).
	// svelte-ignore state_referenced_locally
	const savedName = savedSku ? (item.name ?? '').trim() : '';
	// svelte-ignore state_referenced_locally
	const savedImage = savedSku ? (item.imageUrl ?? '').trim() : '';
	/** The row now holds another code than the one it opened with. */
	const movedFrom = (target: string) => savedSku !== '' && target.trim() !== savedSku;

	const imgSrc = $derived(resolveImage(item.imageUrl));

	let results = $state<Product[]>([]);
	let showSuggestions = $state(false);
	// Which field the menu is answering, the query it was last asked, and a
	// query the row has settled on (product found or picked, Enter, Esc) —
	// a search answer arriving for a settled query is not shown.
	let searchSource = $state<'sku' | 'name'>('sku');
	let lastQuery = '';
	let settledQuery = '';
	let highlight = $state(-1);
	let skuEl: HTMLInputElement | null = $state(null);
	let nameEl: HTMLInputElement | null = $state(null);
	let qtyEl: HTMLInputElement | undefined = $state();
	let rowEl: HTMLDivElement | undefined = $state();
	let searchTimer: ReturnType<typeof setTimeout> | null = null;
	let erpTimer: ReturnType<typeof setTimeout> | null = null;
	let blurTimer: ReturnType<typeof setTimeout> | null = null;

	// ---- what the warehouse says about this SKU ------------------------------
	// One ERP read (~350ms) answers both questions the row asks: how many units
	// exist, and what the sell tiers are — مفرد, جمله, توزيع, اخرى plus any live
	// خصم offer. So it is fetched once per SKU and shared by the stock line and
	// the price picker; opening the picker on a row already stocked-checked
	// costs nothing.
	//
	// It runs when a product is picked from the suggestions menu, when the price
	// picker is opened, and when a hand-typed code settles — typing stopped,
	// Enter, or the field lost focus. Not on every keystroke: that would be an
	// ERP round trip for a code still half-written.
	//
	// The hand-typed case is the one the storefront cannot serve at all: plenty
	// of stock ids are never published to Genelog, so searching "53-23" there
	// returns nothing and the row would stay nameless. The ERP knows it, so its
	// name fills the empty row along with the stock and the tiers.
	let tiers = $state<ErpPriceTier[]>([]);
	let branches = $state<Array<{ name: string; qty: number }>>([]);
	let stockTotal = $state<number | null>(null);
	let erpSku = $state('');
	let erpLoading = $state(false);
	let erpError = $state('');
	let showTiers = $state(false);
	let erpName = $state('');

	// How this operator may price the line, set per employee on Katalog's team
	// page: locked picks one of the ERP's tiers and cannot type, floor types but
	// not under the cheapest tier, free types anything. The backend refuses the
	// same things on save; this only keeps the operator from getting there.
	const level = $derived(auth.user?.priceEdit ?? 'locked');
	const priceLocked = $derived(level === 'locked');

	const sku = $derived((item.sku ?? '').trim());
	const hasSku = $derived(Boolean(sku));
	// Only ever describe the SKU currently in the row: retyping the code leaves
	// the previous product's numbers on screen otherwise.
	const erpFresh = $derived(erpSku !== '' && erpSku === sku);

	// Stock status of the current SKU, for the row's leading-edge color:
	//   in = the warehouse holds units somewhere · out = zero everywhere ·
	//   unknown = not looked up yet (most rows on a phone).
	const stockState = $derived(
		!erpFresh || stockTotal === null
			? 'unknown'
			: stockTotal > 0 || branches.some((b) => b.qty > 0)
				? 'in'
				: 'out'
	);

	// The prices the ERP lists for this SKU, read as the backend reads them
	// (pricePolicy.listedPrices): a tier at 0 is unset, unless every tier is 0 —
	// then 0 is the warehouse's price (a free accessory, the glass plates).
	function listedPrices(ts: ErpPriceTier[]): number[] {
		const all = ts.map((t) => Number(t.price)).filter((p) => Number.isFinite(p) && p >= 0);
		const set = all.filter((p) => p > 0);
		return set.length ? set : all.length ? [0] : [];
	}
	const listed = $derived(erpFresh ? listedPrices(tiers) : []);
	// The cheapest of them: the floor for a `floor` operator. Only once the ERP
	// has answered for the SKU in the row.
	const minTier = $derived(listed.length ? Math.min(...listed) : null);
	const unitPrice = $derived(Number(item.unitPrice) || 0);
	const asSaved = $derived(keepSaved && sku === savedSku && unitPrice === savedPrice);
	const belowFloor = $derived(!asSaved && level === 'floor' && minTier !== null && unitPrice < minTier);
	const offTier = $derived(!asSaved && priceLocked && listed.length > 0 && !listed.includes(unitPrice));

	const qty = $derived(Number(item.quantity) || 1);
	function bumpQty(delta: number) {
		qtyDraft = null;
		onChange('quantity', Math.max(1, qty + delta));
		haptic(8);
	}

	// The count is typed as well as stepped: 24 pieces is two keystrokes, not
	// twenty-three taps. While the field has focus it holds the operator's own
	// text, so it can be emptied to retype without snapping back to 1; every
	// whole number above zero is passed up as it is typed (the piece count and
	// the totals follow live), and leaving the field settles anything else to 1.
	let qtyDraft = $state<string | null>(null);
	const qtyText = $derived(qtyDraft ?? String(qty));

	function asciiDigits(s: string): string {
		return s.replace(/[٠-٩۰-۹]/g, (d) => {
			const c = d.charCodeAt(0);
			return String(c >= 0x06f0 ? c - 0x06f0 : c - 0x0660);
		});
	}

	function onQtyInput(e: Event) {
		const el = e.target as HTMLInputElement;
		const digits = asciiDigits(el.value).replace(/\D/g, '').slice(0, 4);
		if (digits !== el.value) el.value = digits;
		qtyDraft = digits;
		const n = Number(digits);
		if (n >= 1) onChange('quantity', n);
	}

	function commitQty() {
		if (qtyDraft === null) return;
		const n = Number(qtyDraft);
		qtyDraft = null;
		if (!(n >= 1)) onChange('quantity', 1);
	}

	function onQtyKeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
			e.preventDefault();
			bumpQty(e.key === 'ArrowUp' ? 1 : -1);
		} else if (e.key === 'Enter') {
			e.preventDefault();
			(e.target as HTMLInputElement).blur();
		}
	}

	// The last name this row wrote into the name box itself. A name still equal to
	// it is the warehouse's answer for the *previous* code and may be replaced;
	// anything else was typed or chosen by the operator and is left alone.
	let autoName = $state('');

	// Same idea for the picture: one we filled in for an earlier SKU is ours to
	// replace, one that came with a product picked from the menu is not.
	let autoImage = $state('');

	// And for the price, which matters most: it sets the order total and the COD
	// the carrier collects. A price filled in for one SKU (its retail tier, the
	// storefront's price, a tier picked for it) belongs to that SKU. Retyping the
	// code used to keep it, because the retail default only filled a zero —
	// 5-5's 22,000 rode along onto 5-22 (59,000) and went to Alwaseet that way.
	// A price the operator typed by hand is theirs and stays.
	let autoPrice = $state(0);
	let autoPriceSku = $state('');

	function setAutoPrice(price: number, forSku: string) {
		onChange('unitPrice', price);
		autoPrice = price;
		autoPriceSku = forSku;
	}

	// On a dropship order an auto-filled price is swapped for the wholesaler's,
	// unless the operator typed or picked one by hand meanwhile.
	async function applyResellerPrice(target: string) {
		if (!resellerPrice || !target) return;
		const r = await resellerPrice(target);
		if (!r || (item.sku ?? '').trim() !== target) return;
		if (autoPriceSku !== target || Number(item.unitPrice) !== autoPrice) return;
		setAutoPrice(r.cost, target);
		onChange('salePrice', r.retail);
	}

	// The row's price was filled in for some other SKU than `target` — by the
	// row, or with the line it opened as (that code's price, untouched since).
	function priceIsStale(target: string) {
		if (autoPriceSku !== '') return autoPriceSku !== target && Number(item.unitPrice) === autoPrice;
		return movedFrom(target) && Number(item.unitPrice) === savedPrice;
	}

	function nameIsOurs(target: string) {
		const current = (item.name ?? '').trim();
		return current === '' || current === autoName || (movedFrom(target) && current === savedName);
	}

	// Same for the picture.
	function imageIsOurs(target: string) {
		const current = (item.imageUrl ?? '').trim();
		return current === '' || current === autoImage || (movedFrom(target) && current === savedImage);
	}

	async function loadErp(target: string) {
		const wanted = target.trim();
		if (!wanted) return;
		// Same SKU, already answered — either with numbers or with a reason.
		if (erpSku === wanted && (stockTotal !== null || erpError)) return;

		erpSku = wanted;
		tiers = [];
		branches = [];
		stockTotal = null;
		erpError = '';
		erpName = '';
		erpLoading = true;
		try {
			const res = await api.erpProduct(wanted);
			// The SKU may have been retyped while the ERP was answering; that
			// request now describes a different product, so drop it.
			if (erpSku !== wanted) return;
			if (res.success && res.found) {
				tiers = res.prices ?? [];
				branches = res.branches ?? [];
				stockTotal = res.total ?? 0;
				erpName = res.erpName ?? '';
				// Default the price to the مفرد (retail) tier so a freshly-entered
				// item isn't left at zero — or at the previous code's price. A
				// storefront pick for this same SKU and a hand-set price are kept.
				if (!(Number(item.unitPrice) > 0) || priceIsStale(wanted)) {
					const retail = tiers.find((t) => (t.label ?? '').includes('مفرد')) ?? tiers[0];
					if (retail && retail.price > 0) setAutoPrice(retail.price, wanted);
					else if (priceIsStale(wanted)) setAutoPrice(0, '');
					void applyResellerPrice(wanted);
				} else if (level !== 'free' && autoPriceSku === wanted && Number(item.unitPrice) === autoPrice) {
					// A price this row filled in itself (the storefront's, from the
					// menu) that this operator could not have typed: not one of the
					// tiers, or under the cheapest. Retail instead. A saved line's
					// price is never touched here — it was not filled by the row.
					const p = Number(item.unitPrice);
					const prices = listedPrices(tiers);
					const allowed = level === 'locked' ? prices.includes(p) : prices.length === 0 || p >= Math.min(...prices);
					const retail = tiers.find((t) => (t.label ?? '').includes('مفرد')) ?? tiers[0];
					if (!allowed && retail && retail.price > 0) setAutoPrice(retail.price, wanted);
				}
				// Warehouse shorthand, but a named row beats an empty one — and it
				// is the only name a stock id outside the storefront has.
				if (erpName && nameIsOurs(wanted)) {
					onChange('name', erpName);
					autoName = erpName;
				}
				// The typed code found its product and the row is filled, so the
				// menu has nothing left to offer — and a search still in flight
				// for this same code must not open it again.
				if (searchSource === 'sku' && wanted === sku) {
					settledQuery = wanted;
					closeSuggestions();
				}
				// The ERP carries no images, so a hand-typed SKU would otherwise
				// save a picture-less line: take the storefront's, which the
				// backend matched on this exact code.
				if (res.imageUrl && imageIsOurs(wanted)) {
					onChange('imageUrl', res.imageUrl);
					autoImage = res.imageUrl;
				} else if (!res.imageUrl && movedFrom(wanted) && savedImage && (item.imageUrl ?? '').trim() === savedImage) {
					// The old product's picture on the new one is worse than none.
					onChange('imageUrl', undefined);
				}
			} else {
				erpError = res.error || 'غير موجود في المخزن';
				// The name we put there describes a different product now, and a
				// wrong name is worse than none: it is what prints on the label.
				const shownName = (item.name ?? '').trim();
				if ((autoName && shownName === autoName) || (movedFrom(wanted) && savedName && shownName === savedName)) {
					onChange('name', '');
					autoName = '';
				}
				const shownImage = (item.imageUrl ?? '').trim();
				if ((autoImage && shownImage === autoImage) || (movedFrom(wanted) && savedImage && shownImage === savedImage)) {
					onChange('imageUrl', undefined);
					autoImage = '';
				}
				// Same for the price: zero reads as unpriced and is caught before
				// sending; the old product's price would just be wrong.
				if (priceIsStale(wanted)) setAutoPrice(0, '');
			}
		} catch {
			if (erpSku === wanted) erpError = 'تعذر قراءة المخزن';
		} finally {
			if (erpSku === wanted) erpLoading = false;
		}
	}

	function openTiers() {
		// Nothing to ask the ERP about — the row is priced by hand.
		if (!sku) return;
		showSuggestions = false;
		showTiers = true;
		void loadErp(sku);
	}

	function pickTier(tier: ErpPriceTier) {
		setAutoPrice(tier.price, sku);
		showTiers = false;
	}

	function onNameInput(e: Event) {
		const value = (e.target as HTMLInputElement).value;
		showTiers = false;
		// Typed over — the name is the operator's from here on.
		autoName = '';
		onChange('name', value);
		searchSource = 'name';
		runSearch(value);
	}

	// The SKU is free text: ERP stock ids that aren't published in the storefront
	// never show up in the product search, so whatever is typed is kept as-is.
	// The search still runs on it as a convenience — picking a hit fills the row.
	function onSkuInput(e: Event) {
		const value = (e.target as HTMLInputElement).value;
		showTiers = false;
		onChange('sku', value);
		searchSource = 'sku';
		runSearch(value);
		scheduleErp(value);
	}

	// Typing stopping is the signal that actually arrives on a phone. Blur was
	// not enough on its own: tapping empty space does not blur an input on a
	// touch keyboard, so the lookup sat waiting for another field to be tapped.
	//
	// Longer than the storefront search's 400ms — a code is a few characters and
	// a pause inside one is common, and the wrong guess here costs an ERP read
	// rather than a local request.
	function scheduleErp(value: string) {
		if (erpTimer) clearTimeout(erpTimer);
		const wanted = value.trim();
		if (wanted.length < 2) return;
		erpTimer = setTimeout(() => void loadErp(wanted), 900);
	}

	// Enter, and leaving the field, both mean the code is finished — no reason to
	// sit out the rest of the timer. With a suggestion highlighted, Enter takes
	// that product instead.
	function onSkuKeydown(e: KeyboardEvent) {
		if (menuKeydown(e)) return;
		if (e.key !== 'Enter') return;
		e.preventDefault();
		closeSuggestions();
		settledQuery = sku;
		if (erpTimer) clearTimeout(erpTimer);
		void loadErp(sku);
	}

	// Leaving the field closes the menu: the code typed is the code meant. A
	// click on a suggestion does not blur the field (its mousedown is held), and
	// the short wait covers touch browsers that blur anyway, so the tap still
	// lands on the item before the menu goes.
	function onSkuBlur() {
		if (blurTimer) clearTimeout(blurTimer);
		blurTimer = setTimeout(() => {
			if (document.activeElement === skuEl) return;
			closeSuggestions();
			if (erpTimer) clearTimeout(erpTimer);
			void loadErp(sku);
		}, 150);
	}

	function onNameBlur() {
		if (blurTimer) clearTimeout(blurTimer);
		blurTimer = setTimeout(() => {
			if (document.activeElement === nameEl) return;
			closeSuggestions();
		}, 150);
	}

	// ↑/↓ walk the menu, Enter takes the highlighted product, Esc closes it.
	// Returns true when the key was the menu's.
	function menuKeydown(e: KeyboardEvent): boolean {
		if (!showSuggestions || !results.length) return false;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const step = e.key === 'ArrowDown' ? 1 : -1;
			highlight = (highlight + step + results.length) % results.length;
			return true;
		}
		if (e.key === 'Escape') {
			e.preventDefault();
			settledQuery = searchSource === 'sku' ? sku : (item.name ?? '').trim();
			closeSuggestions();
			return true;
		}
		if (e.key === 'Enter' && highlight >= 0 && results[highlight]) {
			e.preventDefault();
			pickProduct(results[highlight]);
			return true;
		}
		return false;
	}

	function onNameKeydown(e: KeyboardEvent) {
		if (menuKeydown(e)) return;
		if (e.key === 'Enter') {
			e.preventDefault();
			closeSuggestions();
		}
	}

	function closeSuggestions() {
		if (searchTimer) clearTimeout(searchTimer);
		showSuggestions = false;
		highlight = -1;
	}

	function runSearch(value: string) {
		if (searchTimer) clearTimeout(searchTimer);
		const query = value.trim();
		lastQuery = query;
		if (query !== settledQuery) settledQuery = '';
		if (!query || query.length < 2) {
			results = [];
			closeSuggestions();
			return;
		}
		searchTimer = setTimeout(async () => {
			try {
				const res = await api.searchProducts(value);
				// Typed on since this was asked, or the row settled meanwhile
				// (the ERP filled it, Enter, Esc, a pick): either way this
				// answer is no longer wanted on screen.
				if (query !== lastQuery || query === settledQuery) return;
				if (res.success && res.products?.length) {
					const q = value.toLowerCase().trim();
					results = [...res.products].sort((a, b) => {
						const an = (a.name || '').toLowerCase();
						const as_ = (a.sku || '').toLowerCase();
						const bn = (b.name || '').toLowerCase();
						const bs = (b.sku || '').toLowerCase();
						const aExact = an === q || as_ === q;
						const bExact = bn === q || bs === q;
						if (aExact && !bExact) return -1;
						if (!aExact && bExact) return 1;
						const aPref = an.startsWith(q) || as_.startsWith(q);
						const bPref = bn.startsWith(q) || bs.startsWith(q);
						if (aPref && !bPref) return -1;
						if (!aPref && bPref) return 1;
						return 0;
					});
					// An exact hit comes first and is pre-selected, so Enter takes it.
					const top = results[0];
					const exact =
						(top.sku || '').toLowerCase().trim() === q || (top.name || '').toLowerCase().trim() === q;
					highlight = exact ? 0 : -1;
					showSuggestions = true;
				} else {
					results = [];
					closeSuggestions();
				}
			} catch {
				if (query !== lastQuery) return;
				results = [];
				closeSuggestions();
			}
		}, 400);
	}

	function pickProduct(p: Product) {
		// A name chosen from the menu is deliberate; the ERP must not replace it.
		autoName = '';
		onChange('name', p.name);
		setAutoPrice(p.price, (p.sku || '').trim());
		onChange('sku', p.sku || '');
		onChange('imageUrl', p.imageUrl ?? undefined);
		settledQuery = (p.sku || p.name || '').trim();
		closeSuggestions();
		// The quantity is the next thing decided, so the cursor goes there.
		qtyEl?.focus();
		// A product chosen from the menu is a settled SKU, so this is the one
		// moment worth spending an ERP round trip on: the operator sees what the
		// warehouse holds before deciding the quantity.
		if (p.sku) void loadErp(p.sku);
		if (p.sku) void applyResellerPrice(p.sku.trim());
	}

	function handleClick(event: MouseEvent) {
		if (rowEl && !rowEl.contains(event.target as Node)) {
			showSuggestions = false;
			showTiers = false;
		}
	}

	// A row deleted mid-typing must not still go and ask the ERP about it.
	$effect(() => () => {
		if (erpTimer) clearTimeout(erpTimer);
		if (searchTimer) clearTimeout(searchTimer);
		if (blurTimer) clearTimeout(blurTimer);
	});

	$effect(() => {
		if (showSuggestions || showTiers) {
			document.addEventListener('click', handleClick);
			return () => document.removeEventListener('click', handleClick);
		}
	});
</script>

<div
	class={cn(
		'bg-muted/40 relative rounded-lg border border-s-4 p-1.5 transition-colors',
		(showSuggestions || showTiers) ? 'z-50' : 'z-0',
		stockState === 'in' && 'border-s-emerald-500',
		stockState === 'out' && 'border-s-red-500',
		stockState === 'unknown' && 'border-s-border'
	)}
	bind:this={rowEl}
>
	<!-- One line, reading right to left: image, code, name, quantity, price,
	     delete. Everything but the name is fixed-width and trimmed to the
	     narrowest that still shows its content, so the name keeps the remainder.
	     Where that remainder would fall under 7rem (a phone), quantity, price and
	     delete wrap to a second line instead of crushing the name to nothing. -->
	<div class="flex flex-wrap items-center gap-1.5">
		<div class="bg-muted flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md">
			{#if imgSrc}
				<img src={imgSrc} alt="" class="size-full object-cover" />
			{:else}
				<Package class="text-muted-foreground size-4" />
			{/if}
		</div>
		<!-- data-item-sku, not the placeholder, is what the page focuses after
		     adding a row — the placeholder text is copy and has changed once. -->
		<Input
			data-item-sku=""
			bind:ref={skuEl}
			value={item.sku ?? ''}
			oninput={onSkuInput}
			placeholder="الرمز"
			class="bg-background dark:bg-background h-9 w-16 shrink-0 px-1.5 text-center text-sm lg:w-20"
			onfocus={(e) => (e.target as HTMLInputElement).select()}
			onblur={onSkuBlur}
			onkeydown={onSkuKeydown}
		/>
		<Input
			bind:ref={nameEl}
			value={item.name ?? ''}
			oninput={onNameInput}
			class="bg-background dark:bg-background h-9 min-w-[7rem] flex-1 basis-[7rem] px-2 text-sm"
			placeholder="المنتج"
			onfocus={(e) => (e.target as HTMLInputElement).select()}
			onblur={onNameBlur}
			onkeydown={onNameKeydown}
		/>
		<!-- Qty: type the number, or step it with −/+ (and ↑/↓ from the keyboard). -->
		<div class="bg-background dark:bg-background flex h-9 shrink-0 items-center rounded-md border">
			<button
				type="button"
				class="text-muted-foreground hover:text-foreground grid h-full w-7 place-items-center active:scale-90 disabled:opacity-40"
				onclick={() => bumpQty(-1)}
				disabled={qty <= 1}
				aria-label="إنقاص"
				tabindex={-1}
			>
				<Minus class="size-3.5" />
			</button>
			<input
				bind:this={qtyEl}
				type="text"
				inputmode="numeric"
				autocomplete="off"
				aria-label="الكمية"
				class="h-full w-8 bg-transparent p-0 text-center text-sm font-bold tabular-nums outline-none focus:bg-primary/10 rounded-sm"
				value={qtyText}
				oninput={onQtyInput}
				onkeydown={onQtyKeydown}
				onfocus={(e) => (e.target as HTMLInputElement).select()}
				onblur={commitQty}
			/>
			<button
				type="button"
				class="text-muted-foreground hover:text-foreground grid h-full w-7 place-items-center active:scale-90"
				onclick={() => bumpQty(1)}
				aria-label="زيادة"
				tabindex={-1}
			>
				<Plus class="size-3.5" />
			</button>
		</div>
		<!-- Tapping the price opens the ERP's own tier list for this SKU, the way
		     the ERP's price box does. Typing over it still wins: a hand-agreed
		     price is not one of the tiers. The caret is a hint only — it never
		     takes the tap, so the field stays a plain number input. -->
		<div class="relative shrink-0">
			<Input
				type="number"
				inputmode="numeric"
				class={cn(
					'bg-background dark:bg-background h-9 w-16 px-1 text-center text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400 lg:w-24',
					NO_SPINNER,
					priceLocked && 'cursor-pointer caret-transparent',
					(belowFloor || offTier) && 'border-red-500 text-red-600 dark:text-red-400'
				)}
				value={item.unitPrice ?? 0}
				readonly={priceLocked}
				aria-invalid={belowFloor || offTier}
				onkeydown={(e) => {
					if (priceLocked && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown')) {
						e.preventDefault();
						openTiers();
					}
				}}
				oninput={(e) => {
					// Typed by hand: the operator's price, kept whatever the code becomes.
					autoPriceSku = '';
					// On a dropship order the line's customer price (salePrice)
					// stays: a new wholesaler price is not a new sale price.
					if (!resellerPrice) onChange('salePrice', undefined);
					onChange('unitPrice', Number((e.target as HTMLInputElement).value) || 0);
				}}
				placeholder={resellerPrice ? 'سعر الموزع' : 'السعر'}
				title={priceLocked
					? hasSku ? 'اختر السعر من أسعار المخزن' : 'اكتب رمز المنتج أولاً لاختيار سعره'
					: resellerPrice ? 'سعر الموزع: ما يدفعه لنا للقطعة' : undefined}
				onfocus={(e) => { if (!priceLocked) (e.target as HTMLInputElement).select(); }}
				onclick={() => (showTiers ? (showTiers = false) : openTiers())}
			/>
			{#if hasSku || priceLocked}
				<ChevronDown
					class="text-muted-foreground pointer-events-none absolute bottom-0.5 end-0.5 size-3"
				/>
			{/if}
		</div>
		<Button
			variant="ghost"
			size="icon"
			class="ms-auto size-8 shrink-0"
			onclick={onRemove}
			aria-label="حذف"
			tabindex={-1}
		>
			<X class="size-4" />
		</Button>
	</div>

	<!-- What the warehouse holds, once the row has a settled SKU. Appears only
	     after the ERP has actually been asked — a row nobody looked up stays a
	     single line, which is most of them on a phone. -->
	{#if erpFresh && (erpLoading || erpError || stockTotal !== null)}
		<div class="flex items-center gap-1.5 px-1 pb-0.5 pt-1 text-[11px]">
			{#if erpLoading}
				<span class="text-muted-foreground">جاري قراءة المخزن…</span>
			{:else if erpError}
				<span class="text-muted-foreground">{erpError}</span>
			{:else if stockState === 'out'}
				<span class="size-2 shrink-0 rounded-full bg-red-500"></span>
				<span class="font-bold text-red-600 dark:text-red-400">نفذ المخزون</span>
			{:else}
				<span class="size-2 shrink-0 rounded-full bg-emerald-500"></span>
				<Warehouse class="text-muted-foreground size-3 shrink-0" />
				<!-- Per branch only, no sum: an order ships from one branch, so where
				     the units are is the answer — the total never was. Empty branches
				     stay on the line in red; "0 in بابلون" is information. -->
				<span class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
					{#each branches as branch (branch.name)}
						<span class="whitespace-nowrap">
							<span class="text-muted-foreground">{branch.name}:</span>
							<span
								class={cn(
									'font-semibold tabular-nums',
									branch.qty > 0 ? 'text-emerald-600' : 'text-red-600'
								)}>{branch.qty}</span
							>
						</span>
					{/each}
				</span>
			{/if}
		</div>
	{/if}

	<!-- A price this operator may not save, said where it was typed, with the
	     fix one tap away. The backend refuses the same line on save. -->
	{#if belowFloor && minTier !== null}
		<div class="flex flex-wrap items-center gap-1.5 px-1 pb-0.5 pt-1 text-[11px] font-semibold text-red-600 dark:text-red-400">
			<span>أقل من أدنى سعر مسموح ({formatPrice(minTier)} د.ع)</span>
			<button type="button" class="underline underline-offset-2" onclick={() => setAutoPrice(minTier, sku)}>
				اجعله {formatPrice(minTier)}
			</button>
		</div>
	{:else if offTier}
		<div class="flex flex-wrap items-center gap-1.5 px-1 pb-0.5 pt-1 text-[11px] font-semibold text-red-600 dark:text-red-400">
			<span>السعر ليس من أسعار المخزن — اختر سعراً من القائمة</span>
			<button type="button" class="underline underline-offset-2" onclick={openTiers}>الأسعار</button>
		</div>
	{:else if priceLocked && !hasSku && (item.name ?? '').trim()}
		<div class="text-muted-foreground px-1 pb-0.5 pt-1 text-[11px]">
			اكتب رمز المنتج لاختيار سعره من المخزن
		</div>
	{/if}

	{#if showTiers}
		<div
			class="bg-popover absolute end-0 start-0 z-50 mt-1 max-h-64 overflow-y-auto rounded-xl border border-border/80 p-1 shadow-2xl backdrop-blur-2xl ring-1 ring-black/10 dark:ring-white/15"
		>
			{#if erpLoading}
				<div class="text-muted-foreground px-3 py-2 text-xs">جاري قراءة الأسعار…</div>
			{:else if erpError}
				<div class="text-muted-foreground px-3 py-2 text-xs">{erpError}</div>
			{:else if !tiers.length}
				<div class="text-muted-foreground px-3 py-2 text-xs">لا توجد أسعار في المخزن</div>
			{:else}
				{#if erpName}
					<!-- The warehouse's own name for the SKU: the operator's check that
					     the code they typed found the product they meant. -->
					<div class="text-muted-foreground truncate px-2 py-1 text-[11px]">{erpName}</div>
				{/if}
				<!-- Only tiers the ERP really prices: a 0 beside real prices is an unset
				     tier, and picking it would be refused on save. -->
				{#each tiers.filter((t) => listedPrices(tiers).includes(Number(t.price))) as tier (tier.label + tier.price)}
					{@const active = Number(item.unitPrice) === tier.price}
					<button
						type="button"
						class={cn(
							'hover:bg-accent flex w-full items-center justify-between gap-2 rounded px-3 py-2 text-right',
							active && 'bg-accent'
						)}
						onclick={() => pickTier(tier)}
					>
						<span class="truncate text-sm font-medium">{tier.label}</span>
						<span class={cn('shrink-0 text-sm tabular-nums', active && 'text-primary font-bold')}>
							{formatPrice(tier.price)} د.ع
						</span>
					</button>
				{/each}
			{/if}
		</div>
	{/if}

	{#if showSuggestions && results.length > 0}
		<div
			class="bg-popover absolute end-0 start-0 z-50 mt-1 max-h-64 overflow-y-auto rounded-xl border border-border/80 shadow-2xl backdrop-blur-2xl ring-1 ring-black/10 dark:ring-white/15"
		>
			{#each results as p, i (p.sku || p.name)}
				<!-- mousedown is held so the field keeps focus: the click picks the
				     product instead of the field's blur closing the menu under it. -->
				<button
					type="button"
					class={cn(
						'hover:bg-accent flex w-full items-center justify-between gap-2 px-3 py-2 text-right',
						i === highlight && 'bg-accent'
					)}
					onmousedown={(e) => e.preventDefault()}
					onmouseenter={() => (highlight = i)}
					onclick={() => pickProduct(p)}
				>
					<div class="min-w-0 flex-1">
						<div class="truncate text-sm font-medium">{p.name}</div>
						{#if p.sku}
							<div class="text-muted-foreground truncate text-xs">{p.sku}</div>
						{/if}
					</div>
					<div class="shrink-0 text-xs">
						{#if Number(p.price) > 0}
							{formatPrice(p.price)} د.ع
						{:else}
							<span class="inline-flex items-center gap-1 text-emerald-600">
								<Gift class="size-3" /> مجاني
							</span>
						{/if}
					</div>
				</button>
			{/each}
		</div>
	{/if}
</div>
