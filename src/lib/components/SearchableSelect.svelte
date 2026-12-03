<script lang="ts">
	import { tick } from 'svelte';
	import { Input } from '$lib/components/ui/input';
	import { Check, ChevronDown } from '@lucide/svelte';
	import { normalizeSearchText, searchByName } from '$lib/utils/arabic-search';
	import { cn } from '$lib/utils';
	import { floatLabelClass } from '$lib/utils/floatLabel';

	type Item = { id: number | string; name: string; nameAr?: string };

	type Props = {
		items: Item[];
		value: { id: number | string | null; name: string };
		placeholder?: string;
		disabled?: boolean;
		onSelect?: (item: Item) => void;
		/** Renders a floating label; the placeholder then shows only on focus. */
		label?: string;
		id?: string;
		bg?: string;
		/**
		 * Most rows the menu draws at once. Regions run to hundreds per city;
		 * a short list that should show whole (the 18 cities) passes Infinity.
		 */
		limit?: number;
		/** Drawn red: the value is not one of the items, or is still missing. */
		invalid?: boolean;
	};
	let {
		items,
		value = $bindable(),
		placeholder = 'ابحث…',
		disabled = false,
		onSelect,
		label,
		id,
		bg = 'bg-background',
		limit = 15,
		invalid = false
	}: Props = $props();

	/*
	 * Pick-only. The cities and regions here are Alwaseet's, and the carrier
	 * takes their ids, never a name — a region typed by hand used to save as
	 * {id: null, name: <text>} and the order was refused at sending. So the
	 * text is only ever a search: the value changes when an item is picked
	 * (a click, Enter on the highlighted row, or Tab on a name typed out in
	 * full), and text left over when the field is let go goes back to the
	 * value. The backend refuses a place that is not on the lists all the same
	 * (services/places.js); this is so an operator never meets that refusal.
	 */
	const uid = $props.id();
	const listId = `${uid}-list`;

	let query = $state(value.name ?? '');
	let open = $state(false);
	let focused = $state(false);
	let active = $state(0);
	let listEl: HTMLDivElement | undefined = $state();
	let inputEl = $state<HTMLInputElement | null>(null);
	// The list keeps the field focused through a click (below). A mouse then
	// Tabs on from here; a finger is done, and the keyboard should go away.
	let lastPointer = '';

	const floated = $derived(focused || Boolean(query));

	// A value set from outside (a saved address, a smart paste, a draft) shows
	// at once; the operator's own typing never touches the value.
	$effect(() => {
		query = value.name ?? '';
	});

	// searchByName wants both names; fill nameAr from name when the list has no
	// Arabic column. Derived from `items` (not per keystroke) so the identity
	// stays stable and searchByName's fold cache actually hits.
	const searchItems = $derived(items.map((i) => ({ ...i, nameAr: i.nameAr ?? i.name })));

	// Arabic/Kurdish-tolerant: folds alef/teh-marbuta/yeh variants, strips the
	// definite article and ranks hits, so «اعظميه» finds «الأعظمية». Nothing
	// typed yet (the field empties on focus) shows the list in its own order —
	// for the cities, the most-ordered first.
	const searching = $derived(query.trim() !== '' && query !== (value.name ?? ''));
	const filtered = $derived((searching ? searchByName(searchItems, query) : searchItems).slice(0, limit));

	const optionId = (i: number) => `${uid}-opt-${i}`;
	const isCurrent = (item: Item) => value.id !== null && String(item.id) === String(value.id);

	function pick(item: Item) {
		const changed = !isCurrent(item);
		const displayName = item.nameAr ?? item.name;
		value = { id: item.id, name: displayName };
		query = displayName;
		open = false;
		// Picking the city it already was must not reset the region under it
		if (changed) onSelect?.(item);
	}

	/** Back to the value: whatever was typed was only ever a search. */
	function revert() {
		query = value.name ?? '';
		open = false;
	}

	function openMenu() {
		open = true;
		const at = searchItems.findIndex(isCurrent);
		active = !searching && at >= 0 && at < limit ? at : 0;
	}

	// The field empties as it is entered, so the whole list shows and typing
	// starts a fresh search; the current value waits in the placeholder.
	function onfocus() {
		focused = true;
		query = '';
		openMenu();
	}

	// Let go without a pick: a name typed out in full, or a search down to one
	// row, counts as that row — what Tab out of a typed name should mean on a
	// desktop. Anything else goes back to the value.
	function onblur() {
		focused = false;
		if (searching) {
			const typed = normalizeSearchText(query);
			const exact = searchItems.filter(
				(i) => normalizeSearchText(i.nameAr) === typed || normalizeSearchText(i.name) === typed
			);
			const only = exact.length === 1 ? exact[0] : filtered.length === 1 ? filtered[0] : null;
			if (only) {
				pick(only);
				return;
			}
		}
		revert();
	}

	// A click on the field it already has focus in (after a pick, or Escape)
	// fires no focus event: reopen it here, the same way.
	function onclick() {
		if (open) return;
		query = '';
		openMenu();
	}

	function oninput() {
		open = true;
		active = 0;
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			if (!open) return openMenu();
			if (!filtered.length) return;
			const step = e.key === 'ArrowDown' ? 1 : -1;
			active = (active + step + filtered.length) % filtered.length;
		} else if (e.key === 'Enter') {
			if (!open || !filtered[active]) return;
			e.preventDefault();
			pick(filtered[active]);
		} else if (e.key === 'Escape' && open) {
			// Close the menu, not the sheet the field may sit in
			e.preventDefault();
			e.stopPropagation();
			revert();
		}
	}

	// Keep the highlighted row in sight while the arrows walk the list, and
	// bring the current value into view when the menu opens.
	$effect(() => {
		if (!open) return;
		const i = active;
		void tick().then(() => listEl?.children[i]?.scrollIntoView({ block: 'nearest' }));
	});

	// Disabled under the operator's hands (the region list reloading for a new
	// city): a disabled field gets no blur event, so close it here.
	$effect(() => {
		if (!disabled) return;
		focused = false;
		revert();
	});
</script>

<div class={cn('relative', open ? 'z-50' : 'z-0')}>
	<div class="relative">
		<Input
			{id}
			bind:ref={inputEl}
			bind:value={query}
			{oninput}
			{onclick}
			{onfocus}
			{onblur}
			{onkeydown}
			role="combobox"
			aria-expanded={open}
			aria-controls={listId}
			aria-autocomplete="list"
			aria-activedescendant={open && filtered[active] ? optionId(active) : undefined}
			aria-invalid={invalid || undefined}
			placeholder={focused ? value.name || placeholder : label ? '' : placeholder}
			{disabled}
			autocomplete="off"
			class={cn(
				'bg-background dark:bg-background',
				focused && value.name && 'placeholder:text-foreground/55',
				label && 'h-11 pe-8 text-base'
			)}
		/>
		{#if label}
			<label for={id} class={floatLabelClass({ floated, focused, bg, invalid })}>{label}</label>
		{/if}
		<ChevronDown
			class={cn(
				'text-muted-foreground pointer-events-none absolute end-2 top-1/2 size-4 -translate-y-1/2 transition-transform',
				open && 'rotate-180'
			)}
		/>
	</div>

	{#if open}
		<!-- mousedown would blur the field before the click lands, and the blur
		     settles the field: kept from happening, the click is the pick. -->
		<div
			bind:this={listEl}
			id={listId}
			role="listbox"
			tabindex="-1"
			onmousedown={(e) => e.preventDefault()}
			onpointerdown={(e) => (lastPointer = e.pointerType)}
			class="bg-popover absolute z-50 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-border/80 shadow-2xl backdrop-blur-2xl ring-1 ring-black/10 dark:ring-white/15"
		>
			{#each filtered as item, i (item.id)}
				<button
					type="button"
					id={optionId(i)}
					role="option"
					tabindex="-1"
					aria-selected={i === active}
					onpointermove={() => (active = i)}
					onclick={() => {
						pick(item);
						if (lastPointer === 'touch') inputEl?.blur();
					}}
					class={cn(
						'flex w-full items-center gap-2 px-3 py-2 text-right text-sm',
						i === active && 'bg-accent',
						isCurrent(item) && 'text-primary font-bold'
					)}
				>
					<span class="min-w-0 flex-1 truncate">{item.nameAr ?? item.name}</span>
					{#if isCurrent(item)}<Check class="size-3.5 shrink-0" />{/if}
				</button>
			{:else}
				<div class="text-muted-foreground px-3 py-2 text-right text-sm">
					{searching ? 'لا يوجد في القائمة — اختر منها' : 'القائمة فارغة'}
				</div>
			{/each}
		</div>
	{/if}
</div>
