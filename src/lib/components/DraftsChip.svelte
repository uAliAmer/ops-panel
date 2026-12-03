<script lang="ts">
	/*
	 * «المسودات» — the branch's unfinished orders. Hidden while there are none;
	 * otherwise a chip with the count that opens the list. Each card says who it
	 * is for, what it holds, and what it still lacks, so the operator can pick
	 * up the one whose customer just wrote back.
	 *
	 * Deleting is delete-with-undo: gone from the list at once, «تراجع» for six
	 * seconds, and the backend erases it for good a minute later — there is no
	 * hidden bin (drafts.js). Kept current by a poll, window focus and the tab
	 * becoming visible; drafts have no socket event.
	 */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { FileText, MapPin, Package, Trash2, Clock, X } from '@lucide/svelte';
	import { Sheet, SheetContent, SheetTitle } from '$lib/components/ui/sheet';
	import { api, type DraftSummary } from '$lib/api';
	import { cn } from '$lib/utils';
	import { haptic } from '$lib/utils/haptic';
	import { formatPrice, formatStockRelative } from '$lib/utils/format';

	type Props = { surface: 'desktop' | 'mobile'; class?: string };
	let { surface, class: className }: Props = $props();

	let count = $state(0);
	let open = $state(false);
	let drafts = $state<DraftSummary[]>([]);
	let loading = $state(false);

	// Fresh first; the ones nobody has touched for a week sink to the bottom
	const sorted = $derived(
		[...drafts].sort((a, b) => Number(a.stale) - Number(b.stale) || +new Date(b.updatedAt) - +new Date(a.updatedAt))
	);

	async function loadCount() {
		try {
			const r = await api.draftCount();
			if (r.success) count = r.count;
		} catch {
			/* header chip is best-effort */
		}
	}

	async function loadList() {
		loading = true;
		try {
			const r = await api.listDrafts();
			drafts = r.data ?? [];
			count = drafts.length;
		} catch {
			toast.error('تعذّر تحميل المسودات');
		} finally {
			loading = false;
		}
	}

	function show() {
		haptic(8);
		open = true;
		void loadList();
	}

	function openDraft(d: DraftSummary) {
		haptic(8);
		open = false;
		void goto(`${base}/new?draft=${d.id}`);
	}

	async function remove(d: DraftSummary) {
		haptic(20);
		try {
			await api.deleteDraft(d.id);
		} catch (err) {
			toast.error((err as Error).message || 'تعذّر الحذف');
			return;
		}
		drafts = drafts.filter((x) => x.id !== d.id);
		count = drafts.length;
		toast('حُذفت المسودة', {
			description: d.customerName || d.customerPhone || `${d.itemsCount} منتج`,
			duration: 6000,
			action: {
				label: 'تراجع',
				onClick: async () => {
					try {
						await api.restoreDraft(d.id);
						await loadList();
						toast.success('استُعيدت المسودة');
					} catch (err) {
						toast.error((err as Error).message || 'تعذّر الاسترجاع');
					}
				}
			}
		});
	}

	const isMine = () =>
		surface === (window.matchMedia('(min-width: 1024px)').matches ? 'desktop' : 'mobile');

	onMount(() => {
		void loadCount();
		// A draft that failed to open sends the operator here with ?drafts=1.
		// Both header copies are mounted; only the visible one answers.
		if (page.url.searchParams.get('drafts') === '1' && isMine()) show();
		const refresh = () => {
			if (document.visibilityState === 'visible') void loadCount();
		};
		const t = setInterval(refresh, 30_000);
		window.addEventListener('focus', refresh);
		document.addEventListener('visibilitychange', refresh);
		// The draft page saving, deleting or restoring one says so right away
		window.addEventListener('ops:drafts-changed', refresh);
		return () => {
			clearInterval(t);
			window.removeEventListener('focus', refresh);
			window.removeEventListener('ops:drafts-changed', refresh);
			document.removeEventListener('visibilitychange', refresh);
		};
	});
</script>

{#if count > 0}
	<button
		type="button"
		class={cn(
			'apple-press relative inline-flex shrink-0 items-center justify-center gap-1.5 border border-amber-500/40 bg-amber-500/12 font-bold text-amber-800 backdrop-blur-2xl hover:bg-amber-500/20 dark:text-amber-300',
			className
		)}
		aria-label="المسودات: {count}"
		onclick={show}
	>
		<FileText class="size-[1.1rem]" />
		{#if surface === 'desktop'}<span class="text-sm">مسودات</span>{/if}
		<span
			class={cn(
				'min-w-5 rounded-full bg-amber-500 px-1.5 text-center text-[11px] leading-5 font-black text-white tabular-nums',
				surface === 'mobile' && 'absolute -top-1 -right-1'
			)}>{count}</span
		>
	</button>
{/if}

<Sheet bind:open>
	<SheetContent
		side={surface === 'desktop' ? 'left' : 'bottom'}
		class={cn('gap-0 p-0', surface === 'mobile' ? 'max-h-[85dvh] rounded-t-3xl' : 'w-[26rem] sm:max-w-[26rem]')}
		dir="rtl"
		showCloseButton={false}
	>
		<div class="flex items-center gap-2.5 border-b border-border/60 p-4">
			<span class="flex size-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
				<FileText class="size-5" />
			</span>
			<div class="min-w-0">
				<SheetTitle class="text-base font-extrabold">المسودات</SheetTitle>
				<p class="text-xs text-muted-foreground">طلبات لم تكتمل بعد — اضغط على مسودة لإكمالها</p>
			</div>
			<button
				type="button"
				class="ms-auto rounded-full p-2 text-muted-foreground hover:bg-muted"
				aria-label="إغلاق"
				onclick={() => (open = false)}
			>
				<X class="size-5" />
			</button>
		</div>

		<ul class="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
			{#if loading && !drafts.length}
				{#each [0, 1, 2] as i (i)}
					<li class="h-28 animate-pulse rounded-2xl bg-muted/60"></li>
				{/each}
			{:else}
				{#each sorted as d (d.id)}
					<li
						class={cn(
							'group relative rounded-2xl border bg-card transition-colors',
							d.stale ? 'border-border/50 opacity-75' : 'border-border/80'
						)}
					>
						<button type="button" class="w-full space-y-1.5 p-3.5 text-start" onclick={() => openDraft(d)}>
							<div class="flex items-center justify-between gap-2 pl-8">
								<span class="truncate text-[15px] font-extrabold">
									{d.customerName || (d.customerPhone ? 'زبون' : 'بدون زبون بعد')}
								</span>
								{#if d.customerPhone}
									<span class="shrink-0 text-xs text-muted-foreground tabular-nums" dir="ltr">{d.customerPhone}</span>
								{/if}
							</div>
							{#if d.cityName}
								<p class="flex items-center gap-1 text-xs text-muted-foreground">
									<MapPin class="size-3 shrink-0" />
									{d.cityName}{d.regionName ? ` — ${d.regionName}` : ''}
								</p>
							{/if}
							<p class="flex items-center gap-1 text-xs font-semibold">
								<Package class="size-3 shrink-0 text-muted-foreground" />
								{d.itemsCount ? `${d.itemsCount} منتج` : 'بدون منتجات'}
								{#if d.total}<span class="text-muted-foreground">·</span> <span class="tabular-nums">{formatPrice(d.total)} د.ع</span>{/if}
							</p>
							{#if d.missing.length}
								<div class="flex flex-wrap gap-1">
									<span class="text-[11px] font-bold text-amber-700 dark:text-amber-300">ينقص:</span>
									{#each d.missing as m (m)}
										<span class="rounded-md bg-amber-500/12 px-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">{m}</span>
									{/each}
								</div>
							{:else}
								<span class="inline-block rounded-md bg-emerald-500/12 px-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">جاهزة للتحويل إلى طلب</span>
							{/if}
							<p class="flex items-center gap-1 text-[11px] text-muted-foreground">
								<Clock class="size-3" />
								{d.updatedBy?.name ?? d.createdBy?.name ?? ''} · {formatStockRelative(d.updatedAt)}
								{#if d.stale}<span class="rounded bg-muted px-1 font-bold">قديمة</span>{/if}
							</p>
						</button>
						<button
							type="button"
							class="absolute top-2.5 left-2.5 rounded-lg p-1.5 text-muted-foreground hover:bg-red-500/10 hover:text-red-600"
							aria-label="حذف المسودة"
							onclick={() => remove(d)}
						>
							<Trash2 class="size-4" />
						</button>
					</li>
				{:else}
					<li class="px-4 py-10 text-center text-sm text-muted-foreground">لا توجد مسودات</li>
				{/each}
			{/if}
		</ul>
	</SheetContent>
</Sheet>
