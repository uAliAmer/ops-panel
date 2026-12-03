<script lang="ts">
	import '../app.css';
	import { lowSpecDevice } from '$lib/utils/device';
	import { onDestroy } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { browser } from '$app/environment';
	import { onNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { fly } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { auth } from '$lib/stores/auth.svelte';
	import { socketStore } from '$lib/stores/socket.svelte';
	import { redirectToPortal, isLoggingOut } from '$lib/ssoRedirect';
	import { DEMO } from '$lib/config';
	import { uiSound, installSoundCues } from '$lib/utils/uiSound.svelte';
	import UpdatePrompt from '$lib/components/UpdatePrompt.svelte';
	import InstallPrompt from '$lib/components/InstallPrompt.svelte';
	import PushPrompt from '$lib/components/PushPrompt.svelte';
	import ChatTour from '$lib/components/ChatTour.svelte';
	import DomainNotice from '$lib/components/DomainNotice.svelte';
	import ReminderAlertHost from '$lib/components/ReminderAlertHost.svelte';
	import ClosingCheck from '$lib/components/ClosingCheck.svelte';
	import ProfileSheet from '$lib/components/ProfileSheet.svelte';
	import ContextMenuHost from '$lib/components/ContextMenuHost.svelte';
	import AlertTray from '$lib/components/AlertTray.svelte';
	import { watchErpFailures } from '$lib/utils/erpFailureWatch';
	import { watchStaleLocalOrders } from '$lib/utils/localStaleWatch';
	import HandoverPopover from '$lib/components/HandoverPopover.svelte';
	import { team } from '$lib/stores/team.svelte';
	import { startPresence } from '$lib/utils/presence';
	import { playNewOrderSound } from '$lib/utils/notifier';
	import { openOrderBySlug } from '$lib/utils/openOrder';

	let { children } = $props();

	// Order assignment (docs/ORDER_ASSIGNMENT_PLAN.md): the team for the faces,
	// and the heartbeat that tells the auto-assigner who is at the panel.
	$effect(() => {
		if (!auth.isAuthenticated) return;
		const stopTeam = team.start();
		const stopBeat = startPresence();
		return () => {
			stopTeam();
			stopBeat();
		};
	});

	// An order landed on me — by the turn or from a colleague: the chime, and a
	// toast that opens it. One I held went to someone else: a quiet toast, no
	// sound. A take-back («تراجع») says nothing at all.
	$effect(() => {
		if (!auth.isAuthenticated) return;
		const offIn = socketStore.onAssigned((e) => {
			void team.load();
			if (e.quiet) return;
			playNewOrderSound();
			const from = e.by ? ` — من ${e.by.name}` : '';
			toast(`طلب لك — ${e.customer ?? ''}${e.city ? ` · ${e.city}` : ''}${from}`, {
				duration: 8000,
				action: e.slug ? { label: 'فتح', onClick: () => openOrderBySlug(e.slug!) } : undefined
			});
		});
		// The one reminder per assignment: an order given to me sat untouched.
		// No sound — it is a reminder, not news; the toast stays until read.
		const offNudge = socketStore.onNudge((e) => {
			toast.warning(`طلب ${e.customer ?? ''} ينتظرك منذ ${e.waited ?? 'مدة'}`, {
				duration: Infinity,
				action: e.slug ? { label: 'فتح', onClick: () => openOrderBySlug(e.slug!) } : undefined
			});
		});
		const offOut = socketStore.onUnassigned((e) => {
			void team.load();
			if (e.quiet || e.undo) return;
			const by = e.by?.name ?? 'زميل';
			toast(
				e.via === 'TAKE' || e.via === 'LOCK'
					? `أخذ ${by} طلب ${e.customer ?? ''}`
					: `حوّل ${by} طلب ${e.customer ?? ''} إلى ${e.to?.name ?? 'فرع آخر'}`,
				{ duration: 5000 }
			);
		});
		// A push about an order, tapped while the panel was already open.
		const onSw = (ev: MessageEvent) => {
			if (ev.data?.type === 'order:open' && ev.data.slug) openOrderBySlug(String(ev.data.slug));
		};
		navigator.serviceWorker?.addEventListener('message', onSw);
		return () => {
			offIn();
			offOut();
			offNudge();
			navigator.serviceWorker?.removeEventListener('message', onSw);
		};
	});

	// Respect the OS "reduce motion" setting — skip the slide entirely there.
	const reduceMotion =
		browser && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

	// Navigation direction drives the slide: going deeper (list → detail) pushes
	// forward, going back pulls the other way. Deeper path = more segments.
	let direction = $state(1);
	onNavigate((nav) => {
		const depth = (u: URL | null | undefined) =>
			u ? u.pathname.replace(/\/+$/, '').split('/').length : 0;
		direction = depth(nav.to?.url) < depth(nav.from?.url) ? -1 : 1;
		// Sounds with the slide, so only when the slide runs: the {#key} below is
		// on the pathname, and a query-string change (a filter, a tab) stays put.
		const path = (u: URL | null | undefined) => u?.pathname.replace(/\/+$/, '');
		if (path(nav.to?.url) !== path(nav.from?.url)) uiSound.nav(direction);
	});

	// Press sounds for every button, link and tab in the app — see uiSound.svelte.ts.
	$effect(() => installSoundCues());

	// Transform + opacity only → GPU-composited, cheap on phones. RTL: forward
	// screens enter from the leading (left) edge.
	const flyParams = $derived(
		reduceMotion || lowSpecDevice ? { duration: 0 } : { x: direction * -24, duration: 200, easing: cubicOut }
	);

	// SSO portal only: an unauthenticated visitor is always sent to the Genelog
	// login portal (local login is disabled). Skip on the callback route and
	// while logging out.
	$effect(() => {
		if (!browser) return;
		// Demo mode has no IdP. Sign in against the fixtures instead of sending
		// the visitor to a portal URL that does not exist.
		if (DEMO) {
			if (!auth.isAuthenticated) void auth.demoLogin();
			return;
		}
		const onCallback = page.url.pathname.replace(/\/+$/, '').endsWith('/sso-callback');
		if (!auth.isAuthenticated && !onCallback && !isLoggingOut()) {
			redirectToPortal();
		}
	});

	// Persist the socket across route changes — listeners are added per page,
	// but the underlying connection lives at the layout level so navigating
	// list ↔ detail doesn't tear it down.
	$effect(() => {
		if (auth.isAuthenticated) socketStore.connect();
	});

	// Refresh the cached user once on load so sessions that predate erpAccount
	// (and other added fields) pick it up without re-login.
	$effect(() => {
		if (auth.isAuthenticated) void auth.refreshUser();
	});

	// An admin broke a lock this operator was holding. It is told here rather
	// than on the order screen because the operator is almost never looking at
	// that order when it happens — the whole point of the claim was that they
	// had gone home. Ten seconds and a name: who took it, and which order.
	$effect(() => {
		if (!auth.isAuthenticated) return;
		return socketStore.onLockBroken((data) => {
			uiSound.cue('lockBroken');
			toast.warning(`فُك حجزك على الطلب بواسطة ${data.by}`, { duration: 10_000 });
		});
	});

	// An ERP invoice that failed in the background goes to the alert tray, on
	// every screen, for the branch that sent the order — see erpFailureWatch.
	$effect(() => {
		if (!auth.isAuthenticated) return;
		return watchErpFailures();
	});

	// An own-driver order still «في الطريق» after a couple of days — usually
	// delivered and never marked, because it owed no cash to settle. Same tray,
	// same branch rule — see localStaleWatch.
	$effect(() => {
		if (!auth.isAuthenticated) return;
		return watchStaleLocalOrders();
	});

	// Live updates stopping is otherwise silent. The transport is long-polling
	// and blips constantly, so only a drop that lasts is announced, only to a
	// visible panel (a backgrounded window disconnects as a matter of course),
	// and «back» only answers a «gone» the operator actually heard.
	let offlineTimer: ReturnType<typeof setTimeout> | undefined;
	let saidOffline = false;
	$effect(() => {
		// Demo mode has no server, so it is never connected.
		if (DEMO || !auth.isAuthenticated) return;
		const up = socketStore.connected;
		clearTimeout(offlineTimer);
		if (up) {
			if (saidOffline) uiSound.cue('online');
			saidOffline = false;
		} else {
			offlineTimer = setTimeout(() => {
				if (document.visibilityState !== 'visible') return;
				saidOffline = true;
				uiSound.cue('offline');
			}, 8_000);
		}
		return () => clearTimeout(offlineTimer);
	});

	onDestroy(() => {
		socketStore.disconnect();
	});
</script>

<DomainNotice />
{#key page.url.pathname}
	<div class:light-effects={lowSpecDevice} in:fly={flyParams}>
		{@render children()}
	</div>
{/key}
{#if auth.isAuthenticated}
	<ReminderAlertHost />
	<ClosingCheck />
	<ContextMenuHost />
	<AlertTray />
	<HandoverPopover />
{/if}
<UpdatePrompt />
<InstallPrompt />
<PushPrompt />
<ChatTour />
<ProfileSheet />
