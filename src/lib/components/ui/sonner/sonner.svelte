<script lang="ts">
	import { Toaster as Sonner, type ToasterProps as SonnerProps } from "svelte-sonner";
	import { mode } from "mode-watcher";
	import Loader2Icon from '@lucide/svelte/icons/loader-2';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import OctagonXIcon from '@lucide/svelte/icons/octagon-x';
	import InfoIcon from '@lucide/svelte/icons/info';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';

	let { ...restProps }: SonnerProps = $props();
</script>

<!-- Every toast can be closed (×, or a swipe), on every page. The bottom
     offset adds --toast-clear, the height of whatever bar is pinned to the
     bottom of the screen (see utils/toastClearance), so a bottom toast never
     lands on the tab capsule or the order's action dock — and --alert-tray,
     the height of the alert tray standing on that bar (AlertTray), so a
     passing toast lands on top of the alerts rather than over them. -->
<Sonner
	theme={mode.current}
	class="toaster group"
	closeButton
	closeButtonAriaLabel="إغلاق"
	offset={{ bottom: 'calc(var(--toast-clear, 0px) + var(--alert-tray, 0px) + 12px)' }}
	mobileOffset={{ bottom: 'calc(var(--toast-clear, 0px) + var(--alert-tray, 0px) + 12px)' }}
	style="--normal-bg: var(--color-popover); --normal-text: var(--color-popover-foreground); --normal-border: var(--color-border);"
	toastOptions={{
		classes: {
			actionButton:
				'!bg-primary !text-primary-foreground !rounded-md !h-7 !px-3 !text-xs !font-bold !shrink-0'
		}
	}}
	{...restProps}
>
	{#snippet loadingIcon()}
		<Loader2Icon class="size-4 animate-spin" />
	{/snippet}
	{#snippet successIcon()}
		<CircleCheckIcon class="size-4" />
	{/snippet}
	{#snippet errorIcon()}
		<OctagonXIcon class="size-4" />
	{/snippet}
	{#snippet infoIcon()}
		<InfoIcon class="size-4" />
	{/snippet}
	{#snippet warningIcon()}
		<TriangleAlertIcon class="size-4" />
	{/snippet}
</Sonner>
