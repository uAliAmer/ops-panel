<!--
  The alert tray: what waits for a person (stores/alerts), drawn as Bencho's
  toast stack at the foot of the screen.

  Where it sits, and why:
  · Bottom, beside svelte-sonner's toasts rather than in a corner of its own:
    on a desktop that is the detail pane's corner (the left, in RTL), which the
    passing toasts already use because the list's cards carry ✓ / ✗ under
    their right edge; on a phone it is centred, as they are.
  · Above whatever bar is pinned to the bottom (--toast-clear, utils/
    toastClearance), and it hands its own height on as --alert-tray, which the
    sonner wrapper adds to its offset — so a passing toast stands on the tray
    instead of landing on it.
  · Under every sheet and dialog (z-40; they are z-50). The packing sheet's
    main button runs the full width of the screen's foot, and a tray that
    waits all day must not sit on it; it comes back when the sheet closes.
-->
<script lang="ts">
	import ToastStack from './ToastStack.svelte';
	import { alerts } from '$lib/stores/alerts.svelte';
	import { DEMO } from '$lib/config';

	const H = 64;
	const PEEK = 14;

	let vw = $state(typeof window !== 'undefined' ? window.innerWidth : 1280);
	const width = $derived(Math.min(340, vw - 24));

	// The shut stack's height, not the open list's: a passing toast stands on
	// what is drawn, and the tray only opens under a hand.
	$effect(() => {
		const n = Math.min(3, alerts.list.length);
		const h = n ? H + (n - 1) * PEEK + 8 : 0;
		document.documentElement.style.setProperty('--alert-tray', `${h}px`);
		return () => document.documentElement.style.setProperty('--alert-tray', '0px');
	});

	// The demo has no socket, so nothing would ever arrive: hand the store to the
	// console there, to show the tray working (`__opsAlerts.push({...})`).
	$effect(() => {
		if (DEMO) (window as unknown as { __opsAlerts?: typeof alerts }).__opsAlerts = alerts;
	});
</script>

<svelte:window bind:innerWidth={vw} />

<div class="alert-tray" dir="rtl">
	<ToastStack
		toasts={alerts.list}
		{width}
		corner={18}
		onDismiss={(id) => alerts.dismiss(id)}
		onAction={(id) => alerts.run(id)}
	/>
</div>

<style>
	.alert-tray {
		position: fixed;
		z-index: 40;
		bottom: calc(var(--toast-clear, 0px) + 12px);
		left: 50%;
		translate: -50% 0;
		pointer-events: none;
	}
	@media (min-width: 1024px) {
		.alert-tray {
			left: 16px;
			translate: none;
		}
	}
</style>
