<script lang="ts">
	/**
	 * Draws the shared right-click menu, and answers a right-click that nothing
	 * else claimed — empty space, a page background, a gap between cards — with
	 * what the app can do from here.
	 *
	 * Runs on the window's bubble phase, so anything with a menu of its own (an
	 * order card) has already called preventDefault and is left alone. Inside an
	 * open dialog or sheet the browser keeps its menu: that is somebody else's
	 * focus trap, and a menu drawn outside it could not be clicked.
	 */
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { Plus, MessageCircle, Moon, Sun, Volume2, VolumeX, RotateCw, Link2, ArrowRight, Home } from '@lucide/svelte';
	import ContextMenu from './ContextMenu.svelte';
	import { contextMenu, keepNative, type MenuItem } from '$lib/stores/contextMenu.svelte';
	import { theme } from '$lib/stores/theme.svelte';
	import { uiSound } from '$lib/utils/uiSound.svelte';
	import { copyText } from '$lib/utils/haptic';

	const onHome = $derived(page.url.pathname.replace(/\/+$/, '') === base.replace(/\/+$/, ''));

	function background(): MenuItem[] {
		return [
			{ label: 'طلب جديد', icon: Plus, onSelect: () => goto(`${base}/new`) },
			{
				label: 'المحادثات',
				icon: MessageCircle,
				onSelect: () => window.dispatchEvent(new CustomEvent('ops:open-chat'))
			},
			...(!onHome
				? [{ label: 'قائمة الطلبات', icon: Home, onSelect: () => goto(`${base}/`) }]
				: []),
			{ separator: true },
			...contextMenu.pageItems(),
			{ separator: true },
			{
				label: theme.effective === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي',
				icon: theme.effective === 'dark' ? Sun : Moon,
				onSelect: () => theme.toggle()
			},
			{
				label: uiSound.enabled ? 'إيقاف الأصوات' : 'تشغيل الأصوات',
				icon: uiSound.enabled ? VolumeX : Volume2,
				onSelect: () => uiSound.toggle()
			},
			{ separator: true },
			...(history.length > 1 && !onHome
				? [{ label: 'رجوع', icon: ArrowRight, onSelect: () => history.back() }]
				: []),
			{
				label: 'نسخ رابط الصفحة',
				icon: Link2,
				onSelect: async () => {
					if (await copyText(location.href)) toast.success('نُسخ الرابط');
				}
			},
			{ label: 'إعادة تحميل', icon: RotateCw, hint: 'F5', onSelect: () => location.reload() },
			{ separator: true },
			{ note: 'Shift + زر يمين ← قائمة المتصفح' }
		];
	}

	function onContext(e: MouseEvent) {
		if (e.defaultPrevented || keepNative(e)) return;
		const t = e.target as HTMLElement | null;
		if (t?.closest('[role="dialog"], [data-dialog-content], [data-sheet-content]')) return;
		contextMenu.open(e, background());
	}
</script>

<svelte:window oncontextmenu={onContext} />

{#if contextMenu.current}
	{@const m = contextMenu.current}
	<ContextMenu x={m.x} y={m.y} items={m.items} onClose={() => contextMenu.close()} />
{/if}
