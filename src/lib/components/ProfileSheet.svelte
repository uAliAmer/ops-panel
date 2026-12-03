<script lang="ts">
	/**
	 * A colleague's card: their face large, who they are, when they were last
	 * around, their orders today, this month and all time (drawn as a level),
	 * and a way to message them. Opened by
	 * profile.show() from any face in chat; mounted once in the layout.
	 */
	import { api, type ChatProfile } from '$lib/api';
	import { auth } from '$lib/stores/auth.svelte';
	import { profile } from '$lib/stores/profile.svelte';
	import { avatarFor } from '$lib/utils/avatar.svelte';
	import { formatStockRelative } from '$lib/utils/format';
	import { orderLevel } from '$lib/utils/orderLevel';
	import { haptic, copyText } from '$lib/utils/haptic';
	import { Dialog, DialogContent, DialogTitle, DialogDescription } from '$lib/components/ui/dialog';
	import { Button } from '$lib/components/ui/button';
	import { MessageCircle, Mail, Loader2, ChevronLeft } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Switch } from '$lib/components/ui/switch';
	import { team } from '$lib/stores/team.svelte';
	import { assignFilter } from '$lib/stores/assignFilter.svelte';
	import { faceOf } from '$lib/utils/avatar.svelte';
	import { holdsText } from '$lib/utils/assign';

	const ROLE: Record<string, string> = { ADMIN: 'مدير', OPERATOR: 'موظف', VIEWER: 'مشاهد' };

	let data = $state<ChatProfile | null>(null);
	let failed = $state(false);
	let loadedFor = '';

	$effect(() => {
		const id = profile.id;
		if (!id || id === loadedFor) return;
		loadedFor = id;
		data = null;
		failed = false;
		haptic(8);
		api
			.chatProfile(id)
			.then((res) => {
				if (profile.id !== id) return;
				if (res.success && res.data) data = res.data;
				else failed = true;
			})
			.catch(() => {
				if (profile.id === id) failed = true;
			});
	});

	const name = $derived(data?.name ?? profile.name);
	const lv = $derived(data ? orderLevel(data.ordersAll) : null);
	const mine = $derived(!!profile.id && profile.id === auth.user?.id);

	// Order assignment: where they stand in the turn and what they hold. The
	// team store is fresher than the card's own read (it follows the socket), so
	// it wins where it knows the person.
	const as = $derived(data?.assign ?? null);
	const member = $derived(team.person(profile.id));
	const holding = $derived(member?.open ?? as?.open ?? 0);
	const onNow = $derived(as ? team.inBranch(as.branch).filter((p) => p.on) : []);
	let paused = $state(false);
	$effect(() => {
		paused = member?.paused ?? as?.paused ?? false;
	});

	async function setPaused(next: boolean) {
		paused = next;
		team.setMyPaused(next);
		try {
			await api.setAssignPaused(next);
			toast.success(next ? 'أوقفت التوزيع عليك — الطلبات الجديدة تذهب لزملائك' : `عدت إلى دور ${as?.branchName ?? ''}`);
		} catch (err) {
			paused = !next;
			team.setMyPaused(!next);
			toast.error((err as Error).message || 'تعذّر الحفظ');
		}
	}

	function showMine() {
		assignFilter.set('mine');
		profile.close();
		loadedFor = '';
	}

	function onOpenChange(o: boolean) {
		if (!o) {
			profile.close();
			loadedFor = '';
		}
	}
</script>

<Dialog open={!!profile.id} {onOpenChange}>
	<DialogContent class="max-w-xs gap-0 overflow-hidden p-0" dir="rtl">
		<div class="flex flex-col items-center gap-2 px-5 pt-7 pb-4 text-center">
			<img src={data?.avatarSeed ? faceOf(data) : avatarFor(name)} alt="" class="ring-border/60 size-24 rounded-full ring-1" />
			<DialogTitle class="mt-1 text-lg font-black">{name || '…'}</DialogTitle>
			<DialogDescription class="text-muted-foreground flex items-center gap-1.5 text-xs font-semibold">
				{#if data}
					<span class="bg-secondary text-secondary-foreground rounded-full px-2 py-0.5">{ROLE[data.role] ?? data.role}</span>
					{#if data.lastActiveAt}<span>· آخر نشاط {formatStockRelative(data.lastActiveAt)}</span>{/if}
				{:else if failed}
					تعذّر تحميل الملف
				{:else}
					<Loader2 class="size-3.5 animate-spin" />
				{/if}
			</DialogDescription>
		</div>

		{#if as?.canHold}
			<!-- Order assignment: my switch (or where they stand), what they hold,
			     and who is at the panel in that branch now. -->
			<div class="border-border/60 mx-4 mb-4 overflow-hidden rounded-2xl border">
				{#if mine && as.rotation}
					<div class="flex min-h-[52px] items-center gap-3 px-3.5 py-2">
						<div class="min-w-0 flex-1 text-start">
							<div class="text-[13.5px] font-bold">أستلم الطلبات تلقائياً</div>
							<div class="text-muted-foreground text-[11.5px] font-medium">
								{paused ? 'موقوف: لن تصلك طلبات جديدة تلقائياً' : `أنت في دور ${as.branchName}`}
							</div>
						</div>
						<Switch checked={!paused} onCheckedChange={(v) => void setPaused(!v)} aria-label="أستلم الطلبات تلقائياً" />
					</div>
				{:else if !mine}
					<div class="flex min-h-[44px] items-center px-3.5 py-2 text-start text-[13px] font-bold">
						{!as.rotation ? 'خارج التوزيع التلقائي' : as.paused ? 'أوقف التوزيع على نفسه' : `في دور ${as.branchName}`}
					</div>
				{/if}
				<button
					type="button"
					class="border-border/60 hover:bg-secondary/60 flex min-h-[48px] w-full items-center gap-3 border-t px-3.5 py-2 text-start transition-colors first:border-t-0 disabled:cursor-default disabled:hover:bg-transparent"
					disabled={!mine}
					onclick={showMine}
				>
					<span class="flex-1 text-[13.5px] font-bold">{mine ? 'عندي الآن' : 'عنده الآن'}</span>
					<span class="text-lg font-black tabular-nums">{holding}</span>
					{#if mine}<ChevronLeft class="text-muted-foreground size-4" />{/if}
				</button>
				<div class="border-border/60 flex min-h-[48px] items-center gap-3 border-t px-3.5 py-2">
					<span class="flex-1 text-start text-[13px] font-bold">متصل الآن في {as.branchName}</span>
					{#if onNow.length}
						<span class="flex">
							{#each onNow as p (p.id)}
								<span class="on-face" tabindex="-1" aria-label={p.name}>
									<img src={faceOf(p)} alt="" />
									<span class="on-name" aria-hidden="true">{p.id === auth.user?.id ? 'أنت' : p.name}</span>
								</span>
							{/each}
						</span>
					{:else}
						<span class="text-muted-foreground text-xs">لا أحد</span>
					{/if}
				</div>
			</div>
			<span class="sr-only">{holdsText(holding, mine)}</span>
		{/if}

		{#if data && lv}
			{@const Icon = lv.level.icon}
			<!-- All-time orders as a level: the badge, then the bar to the next one. -->
			<div class="mx-4 mb-4 rounded-2xl p-3" style="background: color-mix(in oklab, {lv.level.tone} 10%, transparent)">
				<div class="flex items-center gap-3">
					<span class="grid size-11 shrink-0 place-items-center rounded-full text-white shadow-md" style="background: {lv.level.tone}">
						<Icon class="size-5" />
					</span>
					<div class="min-w-0 flex-1 text-right">
						<div class="text-sm font-black">المستوى {lv.level.n} · {lv.level.name}</div>
						<div class="text-muted-foreground text-[11px] font-semibold tabular-nums">{data.ordersAll} طلباً منذ البداية</div>
					</div>
				</div>
				<div class="bg-background/70 mt-2.5 h-2 overflow-hidden rounded-full">
					<div class="level-bar h-full rounded-full" style="width: {Math.round(lv.progress * 100)}%; background: {lv.level.tone}"></div>
				</div>
				<div class="text-muted-foreground mt-1 text-[11px] font-semibold">
					{#if lv.next}{lv.toNext === 1 ? 'طلب واحد' : `${lv.toNext} طلباً`} إلى «{lv.next.name}»{:else}أعلى مستوى 👑{/if}
				</div>
			</div>
			<div class="border-border/60 grid grid-cols-2 border-y">
				<div class="flex flex-col items-center py-3">
					<span class="text-xl font-black tabular-nums">{data.ordersToday}</span>
					<span class="text-muted-foreground text-[11px] font-semibold">طلبات اليوم</span>
				</div>
				<div class="border-border/60 flex flex-col items-center border-s py-3">
					<span class="text-xl font-black tabular-nums">{data.ordersMonth}</span>
					<span class="text-muted-foreground text-[11px] font-semibold">طلبات هذا الشهر</span>
				</div>
			</div>
			<div class="flex flex-col gap-2 p-4">
				<button
					type="button"
					class="hover:bg-secondary/60 text-muted-foreground flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs transition-colors"
					onclick={() => copyText(data!.email).then(() => toast.success('نُسخ البريد'))}
				>
					<Mail class="size-3.5" /><bdi dir="ltr">{data.email}</bdi>
				</button>
				{#if !mine}
					<Button class="w-full gap-2" onclick={() => profile.message(data!.id, data!.name)}>
						<MessageCircle class="size-4" />رسالة خاصة
					</Button>
				{/if}
			</div>
		{/if}
	</DialogContent>
</Dialog>

<style>
	/* Who is on, stacked; a name floats up out of the face it belongs to. */
	.on-face {
		position: relative;
		display: inline-grid;
		border-radius: 9999px;
	}
	.on-face + .on-face {
		margin-inline-start: -7px;
	}
	.on-face img {
		width: 26px;
		height: 26px;
		border-radius: 9999px;
		object-fit: cover;
		box-shadow: 0 0 0 2px var(--background);
	}
	.on-name {
		position: absolute;
		bottom: calc(100% + 5px);
		left: 50%;
		z-index: 3;
		padding: 3px 9px;
		border-radius: 9px;
		white-space: nowrap;
		pointer-events: none;
		font-size: 12px;
		font-weight: 700;
		background: var(--popover);
		border: 1px solid color-mix(in oklch, var(--foreground) 9%, transparent);
		box-shadow: 0 6px 16px -8px rgb(0 0 0 / 0.3);
		opacity: 0;
		transform: translate(-50%, 5px) scale(0.88);
		transform-origin: 50% 100%;
		transition:
			opacity 140ms ease,
			transform 240ms cubic-bezier(0.34, 1.36, 0.64, 1);
	}
	.on-face:hover .on-name,
	.on-face:focus-visible .on-name {
		opacity: 1;
		transform: translate(-50%, 0) scale(1);
	}
	.level-bar {
		animation: grow 0.7s cubic-bezier(0.22, 1, 0.36, 1) both;
		transform-origin: right;
	}
	@keyframes grow {
		from {
			transform: scaleX(0);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.level-bar {
			animation: none;
		}
	}
</style>
