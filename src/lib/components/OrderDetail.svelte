<script lang="ts">
	import { uiSound } from '$lib/utils/uiSound.svelte';
	import { onMount, onDestroy, tick } from 'svelte';
	import { slide, fly } from 'svelte/transition';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { DEMO } from '$lib/config';
	import { orderSlug } from '$lib/utils/orderSlug';
	import { useRefresh } from '$lib/utils/refresh.svelte';
	import { Toaster } from '$lib/components/ui/sonner';
	import OrderProgressRail from '$lib/components/OrderProgressRail.svelte';
	import HolderLine from '$lib/components/HolderLine.svelte';
	import { canLinkManualInvoice, SYSTEM_INVOICE_LIVE } from '$lib/utils/erpInvoiceUrl';
	import StockPills from './StockPills.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Textarea } from '$lib/components/ui/textarea';
	import { Separator } from '$lib/components/ui/separator';
	import { Switch } from '$lib/components/ui/switch';
	import {
		Phone,
		BellRing,
		ChevronDown,
		Building2,
		Store,
		User,
		MapPin,
		Pin,
		CircleDollarSign,
		Package,
		FileText,
		Hash,
		Link as LinkIcon,
		StickyNote,
		MessageCircleOff,
		CircleCheck,
		CircleX,
		Hourglass,
		Copy,
		Check,
		X,
		Edit3,
		Printer,
		Gift,
		Tag,
		Box,
		PackageOpen,
		Plus,
		Truck,
		Wallet,
		ChevronRight,
		Share2,
		Loader2,
		AlertTriangle,
		Receipt,
		RefreshCw,
		Trash2,
		Warehouse,
		ArrowDown,
		ScanLine,
		Lock,
		LockOpen
	} from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { toastClearance } from '$lib/utils/toastClearance';
	import {
		Dialog,
		DialogContent,
		DialogHeader,
		DialogTitle,
		DialogFooter
	} from '$lib/components/ui/dialog';
	import EditPanel from '$lib/components/EditPanel.svelte';
	import PackingPanel from '$lib/components/PackingPanel.svelte';
	import OrderThread from '$lib/components/OrderThread.svelte';
	import LoginScreen from '$lib/components/LoginScreen.svelte';
	import AnimatedNumber from '$lib/components/AnimatedNumber.svelte';
	import { auth } from '$lib/stores/auth.svelte';
	import { invoicePoint } from '$lib/stores/invoicePoint.svelte';
	import {
		api,
		pathPrefix,
		PUBLIC_ORDER_ORIGIN,
		OPS_APP_BASE,
		type Order,
		type CityOrRegion,
		type ErpStockItem,
		type ErpStockSuggestion,
		type ErpCheck,
		type CustomerHistoryResponse,
		type Reminder,
		type LocalDriver
	} from '$lib/api';
	import { MessageSquarePlus, UserCheck, UserX, History, Pencil, Bell, Camera } from '@lucide/svelte';
	import { lockedByOther, lockedByMe, lockHides, lockAge, LOCK_FILLER } from '$lib/utils/lock';
	import ReminderComposer from '$lib/components/ReminderComposer.svelte';
	import ReminderRow from '$lib/components/ReminderRow.svelte';
	import { orderLabel } from '$lib/utils/orderSlug';
	import { isWholesaleOrder, orderSource } from '$lib/utils/source';
	import { customerTier, prevOrdersLabel } from '$lib/utils/customerTier';
	import { resolveImage } from '$lib/utils/image';
	import ImageViewer from '$lib/components/ImageViewer.svelte';
	import StickerScanner from '$lib/components/StickerScanner.svelte';
	import PackPhotoPicker from '$lib/components/PackPhotoPicker.svelte';
	import DriverPicker from '$lib/components/DriverPicker.svelte';
	import { driverFeeFor, loadDeliveryFees } from '$lib/stores/delivery.svelte';
	import WhatsAppIcon from '$lib/components/WhatsAppIcon.svelte';

	let viewerSrc = $state<string | null>(null);
	// Screen rect of the thumbnail the operator tapped, so the viewer can grow
	// the photo out of it instead of fading a panel in over the top.
	let viewerOrigin = $state<DOMRect | null>(null);

	/** Open the photo, measuring whichever thumbnail sits inside the tapped row. */
	function openViewer(e: Event, src: string) {
		const host = e.currentTarget as HTMLElement | null;
		const thumb = host?.querySelector('img') ?? host;
		viewerOrigin = thumb?.getBoundingClientRect() ?? null;
		viewerSrc = src;
	}
	import { formatPrice, formatPieces, formatDateTime, formatCardDate, formatCheckedAt, formatStockRelative, formatDiscountLabel, displayNotes, displayOpNotes, formatHistoryChanges, stripEmoji, parseOpNotes, serializeOpNotes } from '$lib/utils/format';
	import { statusBadgeProps, getStatusLabel, isFulfillable } from '$lib/utils/status';
	import { whatsappHref } from '$lib/utils/phone';
	import { driverAvatar } from '$lib/utils/driverAvatar';
	import { isVagueRegion } from '$lib/utils/region';
	import { branchStyle, sortByBranch } from '$lib/utils/branch';
	import { copyText, haptic } from '$lib/utils/haptic';
	import { cn } from '$lib/utils';

	type ListTab = 'pending' | 'approved' | 'history';

	interface Props {
		orderId: string;
		/** 'page' = full-screen route (mobile / deep link); 'pane' = embedded in the desktop split. */
		mode?: 'page' | 'pane';
		/** Called in pane mode to close/clear the selection (e.g. after an action). */
		onClose?: () => void;
		/** Called whenever the order changes so the parent list can refresh. */
		onChanged?: () => void;
		/** Called when an action moved the order to another tab (pane mode: pulses it). */
		onMoved?: (tab: ListTab) => void;
		/** Jump the parent list to a tab (toast "عرض" action). */
		onGoToTab?: (tab: ListTab) => void;
	}
	let { orderId, mode = 'page', onClose, onChanged, onMoved, onGoToTab }: Props = $props();

	// Toast "عرض" action: in the desktop pane the parent switches tabs; in page
	// mode (mobile) persist the tab choice and navigate back to the list.
	function jumpTo(tab: ListTab) {
		markListTab(tab);
		if (!onGoToTab) void goto(`${base}/`);
	}

	// Point the list at a tab without leaving the order: the desktop pane's
	// parent switches immediately, and page mode leaves the choice where the
	// list reads it on mount, so a later back lands on the right tab.
	function markListTab(tab: ListTab) {
		if (onGoToTab) {
			onGoToTab(tab);
			return;
		}
		try {
			sessionStorage.setItem('opsActiveTab', tab);
		} catch {
			/* ignore */
		}
	}

	// Which tab a status lands in — mirrors the list's tabForStatus.
	function tabForStatus(s: string): ListTab {
		if (s === 'PENDING_REVIEW' || s === 'FAILED') return 'pending';
		if (s === 'APPROVED' || s === 'PACKED') return 'approved';
		return 'history';
	}
	const TAB_LABELS: Record<ListTab, string> = {
		pending: 'بانتظار',
		approved: 'للتجهيز',
		history: 'سابقة'
	};

	let order = $state<Order | null>(null);
	let loading = $state(true);
	let loadError = $state<string | null>(null);
	let cities = $state<CityOrRegion[]>([]);

	let rejectOpen = $state(false);
	let rejectReason = $state('');
	let rejectInputEl = $state<HTMLTextAreaElement | null>(null);
	let submitting = $state(false);

	function toggleReject() {
		haptic(12);
		rejectOpen = !rejectOpen;
		if (rejectOpen) {
			tick().then(() => {
				rejectInputEl?.focus();
			});
		}
	}

	let editOpen = $state(false);
	let packOpen = $state(false);

	// Approve keeps the order open, so the change has to be visible where it
	// happened rather than on a screen the operator gets sent to: the status badge
	// pops to its new label, the action dock rises carrying the buttons that
	// replaced موافقة, and تجهيز beats a few times. The swap lands under the
	// operator's own cursor — without it an instant approve reads as nothing
	// having happened at all.
	let justApproved = $state(false);
	let justApprovedTimer: ReturnType<typeof setTimeout> | null = null;
	function flashNextStep() {
		justApproved = true;
		if (justApprovedTimer) clearTimeout(justApprovedTimer);
		justApprovedTimer = setTimeout(() => (justApproved = false), 2800);
	}

	// Operator note dialog
	let noteOpen = $state(false);
	let noteDraft = $state('');
	let noteSaving = $state(false);
	let noteEditIndex = $state<number | null>(null); // null = append a new note

	const opNotes = $derived(parseOpNotes(order?.operatorNote));
	// Raw note text minus the legacy machine-written WhatsApp line — used for the
	// "has notes" highlight and the previous-notes preview, which both read the
	// blob directly rather than the parsed entries.
	const opNoteText = $derived(displayOpNotes(order?.operatorNote));

	function openNoteDialog() {
		noteEditIndex = null; // append mode — draft starts empty
		noteDraft = '';
		noteOpen = true;
	}

	function editNote(i: number) {
		noteEditIndex = i;
		noteDraft = opNotes[i]?.body ?? '';
		noteOpen = true;
	}

	async function persistNotes(combined: string, okMsg: string) {
		if (!order) return;
		const res = await api.addOperatorNote(order.id, combined);
		if (res.success && res.data) {
			order = { ...order, operatorNote: (res.data as Order).operatorNote };
		}
		toast.success(okMsg);
	}

	async function saveNote() {
		if (!order) return;
		noteSaving = true;
		try {
			const body = noteDraft.trim();
			if (noteEditIndex !== null) {
				// Edit an existing entry in place — keep its author/stamp.
				const notes = parseOpNotes(order.operatorNote);
				if (notes[noteEditIndex]) notes[noteEditIndex].body = body;
				const filtered = notes.filter((n) => n.body.trim());
				await persistNotes(serializeOpNotes(filtered), 'تم تعديل الملاحظة');
			} else {
				// Append a new entry: name + Baghdad timestamp header.
				const user = auth.user;
				const stamp = new Date().toLocaleString('en-GB', {
					timeZone: 'Asia/Baghdad',
					day: '2-digit', month: '2-digit', year: 'numeric',
					hour: '2-digit', minute: '2-digit', hour12: true
				});
				const prefix = user ? `${user.name} (${stamp}):\n` : '';
				const existing = order.operatorNote ?? '';
				const separator = existing ? '\n\n' : '';
				const combined = body ? `${existing}${separator}${prefix}${body}` : existing;
				await persistNotes(combined, 'تم حفظ الملاحظة');
			}
			noteOpen = false;
		} catch (err) {
			toast.error((err as Error).message);
		} finally {
			noteSaving = false;
		}
	}

	async function deleteNote(i: number) {
		if (!order) return;
		const notes = parseOpNotes(order.operatorNote);
		notes.splice(i, 1);
		try {
			await persistNotes(serializeOpNotes(notes), 'تم حذف الملاحظة');
		} catch (err) {
			toast.error((err as Error).message);
		}
	}

	// Manual carrier tracking-status override (ADMIN). Values match the tracking
	// page step titles exactly so the customer stepper advances to the right stage.
	const TRACK_OVERRIDE_PRESETS = [
		'قيد المعالجة والتجهيز',
		'بانتظار استلام شركة الشحن',
		'التوجه الى المحافظة',
		'في مكتب المحافظة',
		'جاري استلام من قبل مندوب التوصيل',
		'بانتظار التسليم',
		'تم التسليم بنجاح'
	];
	let trackOverrideOpen = $state(false);
	let trackOverrideDraft = $state('');
	let trackOverrideSaving = $state(false);

	function openTrackOverride() {
		trackOverrideDraft = order?.shipment?.trackingStatusOverride ?? '';
		trackOverrideOpen = true;
	}

	async function saveTrackOverride(value: string | null) {
		if (!order) return;
		trackOverrideSaving = true;
		try {
			const res = await api.setTrackingOverride(order.id, value);
			if (res.success) {
				const next = value && value.trim() ? value.trim() : null;
				order = { ...order, shipment: { ...order.shipment, trackingStatusOverride: next } };
				toast.success(next ? 'تم تعيين حالة التتبع' : 'تم إلغاء التعيين اليدوي');
				trackOverrideOpen = false;
			} else {
				toast.error(res.error || 'تعذّر الحفظ');
			}
		} catch (err) {
			toast.error((err as Error).message);
		} finally {
			trackOverrideSaving = false;
		}
	}

	const isAdmin = $derived(auth.user?.role === 'ADMIN');

	// After an action: in page mode return to the list; in pane mode tell the
	// parent to refresh and clear the selection.
	function finishAction() {
		onChanged?.();
		if (mode === 'page') void goto(`${base}/`);
		else onClose?.();
	}

	// ADMIN-only manual status override — safe subset only.
	const MANUAL_STATUSES = ['PENDING_REVIEW', 'CANCELLED', 'FAILED', 'SUCCESS', 'COMPLETED_MANUAL'];
	let statusOpen = $state(false);
	let statusSaving = $state(false);

	// Hard delete (ADMIN, from the status dialog). Type-to-confirm gate.
	const DELETE_WORD = 'تأكيد';
	let deleteOpen = $state(false);
	let deleteWordInput = $state('');
	let deleting = $state(false);

	async function doDelete() {
		if (!order || deleteWordInput.trim() !== DELETE_WORD) return;
		deleting = true;
		const t = toast.loading('جاري الحذف…');
		try {
			await api.deleteOrder(order.id);
			toast.success('تم حذف الطلب نهائياً', { id: t });
			deleteOpen = false;
			onChanged?.();
			if (mode === 'page') void goto(`${base}/`);
			else onClose?.();
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			deleting = false;
		}
	}

	async function doSetStatus(target: string) {
		if (!order || target === order.status) {
			statusOpen = false;
			return;
		}
		statusSaving = true;
		const t = toast.loading('جاري تغيير الحالة…');
		try {
			const res = await api.setStatus(order.id, target);
			if (res.success && res.data) {
				order = { ...order, status: (res.data as Order).status };
			}
			const destTab = tabForStatus(target);
			// Skip the destination suffix when it would just repeat the status
			// label (e.g. «بانتظار» → tab «بانتظار»).
			const statusLabel = getStatusLabel(target);
			const suffix = TAB_LABELS[destTab] === statusLabel ? '' : ` — الطلب الآن في «${TAB_LABELS[destTab]}»`;
			toast.success(`تم تغيير الحالة إلى «${statusLabel}»${suffix}`, {
				id: t,
				action: { label: 'عرض', onClick: () => jumpTo(destTab) }
			});
			onMoved?.(destTab);
			onChanged?.();
			statusOpen = false;
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			statusSaving = false;
		}
	}

	// A region with no Alwaseet id — typed by hand before the pickers were
	// strict, or a storefront order Genelog could not match. The carrier takes
	// ids only, so the server refuses to send it (services/places.js); said
	// here, at review, rather than at the end of packing.
	const regionUnlisted = $derived(
		Boolean(order) &&
			!order?.regionId &&
			!order?.shipment?.trackingNumber &&
			!['REJECTED', 'CANCELLED', 'SUCCESS'].includes(order?.status ?? '')
	);

	// Only worth flagging while the order can still be fixed — once it is at the
	// carrier the region is already baked into the shipment.
	const vagueRegion = $derived(
		isVagueRegion(order?.regionName) && !order?.shipment?.trackingNumber && !regionUnlisted
	);

	const contactNumbers = $derived(
		[order?.customerPhone, order?.customerPhone2].filter((p): p is string => Boolean(p))
	);

	const isPending = $derived(order?.status === 'PENDING_REVIEW' || order?.status === 'FAILED');
	const hasTracking = $derived(Boolean(order?.shipment?.trackingNumber));

	// Preprinted-sticker orders (printerless branches) can be re-linked to a fresh
	// sticker when the original label is damaged or the order was cancelled by
	// mistake — see doRelink / the relink dialog.
	const printerless = $derived(auth.user?.printerless === true);
	const isStickerOrder = $derived(order?.shipment?.carrierMethod === 'APP_STICKER');
	// Own-driver (LOCAL) delivery — operator-driven stages, no Alwaseet.
	const isLocalOrder = $derived(order?.shipment?.carrierMethod === 'LOCAL');
	const localDelivered = $derived(order?.status === 'SUCCESS');
	// LOCAL return/replacement: the old item comes back to us. Tracked with a
	// separate manual flag, independent of delivery/money.
	const returnReceived = $derived(Boolean(order?.shipment?.returnReceivedAt));
	let returnBusy = $state(false);
	let localBusy = $state(false);
	// The driver's running balance owed (fetched for a LOCAL order). `driverOwed`
	// is everything they hold; `driverSettleable` is the delivered slice — the
	// only part a settle actually clears, so it is the figure the dialog quotes.
	let driverOwed = $state<number | null>(null);
	let driverSettleable = $state(0);
	let driverSettleableCount = $state(0);
	// What stays with the driver after settling THIS order.
	const driverPending = $derived(Math.max(0, (driverOwed ?? 0) - driverSettleable));
	let settling = $state(false);
	// This screen settles THIS order only — the operator is looking at one parcel
	// and one amount. A settle that reached across the driver's whole book from
	// here is what let a 40,000 balance be "settled" for 0 (see driverBalances on
	// the server). The drivers sheet is where a multi-order settlement is picked.
	const orderSettled = $derived(Boolean(order?.shipment?.settledAt));
	const canSettleOrder = $derived(
		isLocalOrder &&
			!orderSettled &&
			Boolean(order?.shipment?.id) &&
			Boolean(order?.shipment?.localDriverId) &&
			(order?.status === 'SUCCESS' || order?.status === 'SENT_TO_CARRIER') &&
			order?.shipment?.carrierClass !== 'RETURNING'
	);

	$effect(() => {
		const driverId = order?.shipment?.localDriverId;
		if (!isLocalOrder || !driverId) {
			driverOwed = null;
			driverSettleable = 0;
			driverSettleableCount = 0;
			return;
		}
		api.listLocalDrivers()
			.then((res) => {
				if (!res.success) return;
				const d = res.data?.find((x) => x.id === driverId);
				driverOwed = d?.outstanding ?? null;
				driverSettleable = d?.settleable ?? 0;
				driverSettleableCount = d?.settleableCount ?? 0;
			})
			.catch(() => {});
	});

	// Settling hands cash back across EVERY unsettled order the driver holds, not
	// just this one, and it is not undone by tapping again — so it asks first, with
	// the figure it is about to close on screen.
	let settleConfirmOpen = $state(false);

	// "Come to the shop." The operator has the driver's name in front of them here
	// as often as anywhere else, and chasing them is a phone call otherwise.
	let paging = $state(false);
	// Third-party image on a shop's network — fall back to the badge if it fails.
	let driverAvatarBroken = $state(false);
	async function pageDriver() {
		const driverId = order?.shipment?.localDriverId;
		if (!driverId || paging) return;
		paging = true;
		haptic(12);
		const t = toast.loading('جاري الاستدعاء…');
		try {
			const res = await api.pageDriver(driverId);
			if (res.success) toast.success(res.message || 'تم الاستدعاء', { id: t });
			else toast.error(res.error || 'تعذّر الاستدعاء', { id: t });
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			paging = false;
		}
	}

	async function settleDriver() {
		const driverId = order?.shipment?.localDriverId;
		const shipmentId = order?.shipment?.id;
		if (!driverId || !shipmentId || settling || !canSettleOrder) return;
		settleConfirmOpen = false;
		settling = true;
		const t = toast.loading('جاري تسوية الحساب…');
		try {
			// One order, by id. Still out for delivery? The server marks it
			// delivered as part of the settlement — cash back IS the delivery.
			const res = await api.settleDriver(driverId, [shipmentId]);
			if (res.success) {
				const total = res.data?.total ?? 0;
				const remaining = res.data?.remaining ?? 0;
				const delivered = (res.data?.autoDeliveredIds ?? []).length > 0;
				toast.success(
					`تمت تسوية الطلب — ${total.toLocaleString()} د.ع` +
						(delivered ? ' · عُلِّم مُسلَّماً' : '') +
						(remaining ? ` · بذمة المندوب ${remaining.toLocaleString()} د.ع` : ''),
					{ id: t }
				);
				// Trust what the server actually cleared, not an assumed zero.
				driverOwed = remaining;
				driverSettleable = 0;
				driverSettleableCount = 0;
				haptic(15);
				onChanged?.(); // the order is now delivered and settled — reload it
			} else {
				toast.error(res.error ?? 'فشلت التسوية', { id: t });
			}
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			settling = false;
		}
	}

	async function toggleReturnReceived() {
		if (!order || returnBusy) return;
		returnBusy = true;
		const next = !returnReceived;
		const t = toast.loading('جاري التحديث…');
		try {
			const res = await api.setReturnReceived(order.id, next);
			if (res.success) {
				toast.success(next ? 'تم استلام الراجع' : 'تم التراجع', { id: t });
				haptic(12);
				onChanged?.();
			} else {
				toast.error(res.error ?? 'تعذّر التحديث', { id: t });
			}
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			returnBusy = false;
		}
	}

	// The own-driver card asks one question at a time: where is this parcel now,
	// and what is the single next thing to do with it. The other stages are still
	// reachable, folded away, because they are corrections rather than the path.
	const LOCAL_FLOW: Record<
		string,
		{ tone: string; next?: { key: 'OUT' | 'DELIVERED'; label: string } }
	> = {
		'تم الاستلام من قبل المندوب': {
			tone: 'bg-cyan-500/15 text-cyan-800 dark:text-cyan-200 ring-cyan-500/30',
			next: { key: 'OUT', label: 'خرج للتوصيل' }
		},
		'خرج للتوصيل': {
			tone: 'bg-sky-500/15 text-sky-800 dark:text-sky-200 ring-sky-500/30',
			next: { key: 'DELIVERED', label: 'تم التسليم للزبون' }
		},
		'تعذّر التسليم': {
			tone: 'bg-amber-500/15 text-amber-800 dark:text-amber-200 ring-amber-500/30',
			next: { key: 'OUT', label: 'إعادة المحاولة' }
		},
		// Both spellings: orders delivered before the rename still carry the short one.
		'تم التسليم للزبون': { tone: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 ring-emerald-500/30' },
		'تم التسليم': { tone: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 ring-emerald-500/30' },
		'راجع للتاجر': { tone: 'bg-rose-500/15 text-rose-800 dark:text-rose-200 ring-rose-500/30' }
	};
	const localStageName = $derived(order?.shipment?.alwaseetStatusName || '');
	const localFlow = $derived(
		LOCAL_FLOW[localStageName] ?? { tone: 'bg-muted text-foreground ring-border' }
	);
	// This order's own money, which is not the same question as the driver's
	// balance: the fee is theirs to keep, the rest comes back to us.
	const localFee = $derived(Number(order?.shipment?.localDeliveryFee) || 0);
	const localNet = $derived(Math.max(0, (Number(order?.price) || 0) - localFee));

	// What the lines themselves add up to. The order total is entered separately
	// (it carries delivery, or a hand-set price), so the two can legitimately
	// differ — the gap is shown rather than hidden, because an unexplained one is
	// exactly what the operator needs to catch before the ERP invoice.
	const itemsSubtotal = $derived(
		(order?.items ?? []).reduce(
			(sum, it) => sum + (Number(it.unitPrice) || 0) * (Number(it.quantity) || 1),
			0
		)
	);
	const discountSaved = $derived(Math.round(Number(order?.discountAmount) || 0));
	const itemsGap = $derived(Math.round((Number(order?.price) || 0) - itemsSubtotal));
	// What the gap is once the storefront's discount is accounted for — delivery,
	// or a hand-edited total. Zero for the ordinary order, and only then silent.
	const itemsResidual = $derived(itemsGap + discountSaved);
	/** Stages other than the obvious next one — corrections, folded by default. */
	const localOtherStages = $derived(
		(
			[
				{ key: 'OUT', label: 'خرج للتوصيل' },
				{ key: 'DELIVERED', label: 'تم التسليم للزبون' },
				{ key: 'FAILED', label: 'تعذّر التسليم' },
				{ key: 'RETURNED', label: 'راجع للتاجر' }
			] as const
		).filter((st) => st.key !== localFlow.next?.key)
	);
	let localMoreOpen = $state(false);

	async function doLocalStatus(status: 'OUT' | 'DELIVERED' | 'FAILED' | 'RETURNED') {
		if (!order || localBusy) return;
		localBusy = true;
		const t = toast.loading('جاري تحديث الحالة…');
		try {
			const res = await api.localStatus(order.id, status);
			if (res.success) {
				toast.success(res.message || 'تم تحديث الحالة', { id: t });
				haptic(12);
				onChanged?.();
			} else {
				toast.error(res.error ?? 'فشل التحديث', { id: t });
			}
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			localBusy = false;
		}
	}
	// A replacement label is ONE action per branch type. Printerless: «ملصق بديل»,
	// on a sticker order or a printed one (they have no printer to re-print it),
	// which retires the old carrier order before binding the new sticker. Printer
	// branches: «انشاء وصل جديد مكرر» below. Showing both to a printerless
	// operator offered a second, worse way to do the same thing — one that left
	// the old order live.
	const canRelink = $derived(
		printerless &&
			hasTracking &&
			auth.user?.role !== 'VIEWER' &&
			(isStickerOrder || order?.shipment?.carrierMethod === 'OFFICIAL')
	);
	let relinkOpen = $state(false);
	let relinkId = $state('');
	let relinking = $state(false);
	// Live state of the CURRENT bound order — checked when the dialog opens so the
	// operator sees whether the old label is still an active order before replacing.
	let oldCheck = $state<{ loading: boolean; active?: boolean; found?: boolean; status?: string | null }>({ loading: false });

	async function openRelink() {
		relinkId = '';
		oldCheck = { loading: true };
		relinkOpen = true;
		if (!order) return;
		try {
			const res = await api.stickerLiveStatus(order.id);
			oldCheck = res.success
				? { loading: false, active: res.active, found: res.found, status: res.status }
				: { loading: false };
		} catch {
			oldCheck = { loading: false };
		}
	}

	async function doRelink() {
		if (!order || !relinkId) return;
		relinking = true;
		const t = toast.loading('جاري الربط بالملصق الجديد…');
		try {
			const res = await api.relinkSticker(order.id, relinkId);
			if (res.success) {
				toast.success(res.message || `تم الربط — تتبع: ${res.trackingNumber}`, { id: t });
				relinkOpen = false;
				relinkId = '';
				onChanged?.();
			} else {
				toast.error(res.error ?? 'فشل الربط', { id: t });
			}
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			relinking = false;
		}
	}

	// Has the carrier already received the parcel (picked up)? From then on a
	// carrier delete no longer works — cancelling becomes local-only. Read straight
	// from the fields the poller already saves each cycle (status id / pickedUpAt)
	// — no per-open API call. status_id 2 = تم الاستلام من قبل المندوب.
	const carrierReceived = $derived.by(() => {
		const s = order?.shipment;
		if (!s || s.carrierArchivedAt) return false;
		// LOCAL delivery never involves Alwaseet, but it stamps pickedUpAt at
		// assignment like a carrier pickup would.
		if (s.carrierMethod === 'LOCAL') return false;
		if (s.pickedUpAt) return true;
		const id = parseInt(String(s.alwaseetStatusId ?? ''), 10);
		if (!Number.isNaN(id) && id >= 2) return true;
		return ['DELIVERED', 'RETURNING', 'ATTENTION'].includes(s.carrierClass ?? '');
	});

	// Delete this order at Alwaseet only (works for OFFICIAL + app/sticker, since
	// an official order lands in the same app account). Leaves the local status
	// untouched — a pure carrier-side pull, distinct from local cancel.
	const canCarrierCancel = $derived(
		hasTracking &&
			Boolean(order?.shipment?.alwaseetOrderId) &&
			!order?.shipment?.carrierArchivedAt &&
			!carrierReceived
	);
	let carrierCancelOpen = $state(false);
	let carrierCancelling = $state(false);

	async function doCarrierCancel() {
		if (!order) return;
		carrierCancelling = true;
		const t = toast.loading('جاري الحذف من الوسيط…');
		try {
			const res = await api.carrierCancel(order.id);
			if (res.success) {
				toast.success(res.message || 'تم حذف الطلب من الوسيط', { id: t });
				carrierCancelOpen = false;
				// Reflect the retirement immediately so the button hides without a reload.
				if (order.shipment) {
					order = {
						...order,
						shipment: { ...order.shipment, carrierArchivedAt: new Date().toISOString() }
					};
				}
				onChanged?.();
			} else {
				toast.error(res.error ?? 'فشل الحذف من الوسيط', { id: t });
			}
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			carrierCancelling = false;
		}
	}

	// Send again as a new Alwaseet order. Once the carrier order is deleted the
	// old number is gone for good — its receipt cannot be fetched and «تجهيز»
	// stays hidden while a tracking number exists — so this is the only way the
	// order leaves again. Also covers a send that FAILED. Not for sticker orders
	// (re-link instead) or our own drivers.
	const canResend = $derived(
		!!order &&
			auth.user?.role !== 'VIEWER' &&
			order.shipment?.carrierMethod !== 'LOCAL' &&
			// A sticker order resends only onto a new sticker, which only a
			// printerless branch scans; a printer branch re-links it instead.
			(printerless || order.shipment?.carrierMethod !== 'APP_STICKER') &&
			(order.status === 'FAILED' ||
				(order.status === 'SENT_TO_CARRIER' &&
					Boolean(order.shipment?.alwaseetOrderId) &&
					Boolean(order.shipment?.carrierArchivedAt)))
	);
	// The rare case: send a second carrier order while the first is still live
	// at Alwaseet (to be deleted there by hand later). Three confirmations,
	// because a mis-tap here puts two drivers on one parcel.
	// Printer branches only — a printerless one replaces the label via canRelink.
	const canDuplicate = $derived(
		!!order &&
			!printerless &&
			auth.user?.role !== 'VIEWER' &&
			order.status === 'SENT_TO_CARRIER' &&
			order.shipment?.carrierMethod === 'OFFICIAL' &&
			Boolean(order.shipment?.alwaseetOrderId) &&
			!order.shipment?.carrierArchivedAt
	);
	let resendOpen = $state(false);
	let resending = $state(false);
	let resendDuplicate = $state(false);
	// Printerless branch: the new order is bound to a scanned preprinted sticker.
	let resendSticker = $state('');
	const opFirstName = $derived((auth.user?.name ?? '').trim().split(/\s+/)[0] || '');
	const opCall = $derived(opFirstName ? `يا ${opFirstName}، ` : '');
	// 1..3 for a duplicate; a plain resend asks once.
	let resendStep = $state(1);

	function openResend(duplicate: boolean) {
		resendDuplicate = duplicate;
		resendSticker = '';
		resendStep = 1;
		resendOpen = true;
	}

	// A beat between steps: the button has just moved, and a fast second tap
	// must not land on whatever now sits where it was.
	let resendStepLocked = $state(false);

	function confirmResend() {
		if (resendDuplicate && resendStep < 3) {
			haptic(10);
			resendStep += 1;
			resendStepLocked = true;
			setTimeout(() => (resendStepLocked = false), 600);
			return;
		}
		haptic(15);
		void doResend();
	}

	async function doResend() {
		if (!order) return;
		resending = true;
		const t = toast.loading('جاري الإرسال إلى الوسيط…');
		try {
			const res = await api.resendToCarrier(order.id, resendDuplicate, printerless ? resendSticker : null);
			if (res.success) {
				toast.success(res.message || 'تم الإرسال برقم جديد', { id: t });
				resendOpen = false;
				onChanged?.();
				await loadOrder();
			} else {
				toast.error(res.error ?? 'فشل الإرسال إلى الوسيط', { id: t });
			}
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			resending = false;
		}
	}

	// Changed our mind after sending: the parcel is still on our shelf and one of
	// our riders is going that way. The server deletes the Alwaseet order first
	// (unless already deleted) and refuses once their driver has picked it up.
	const canMoveToLocal = $derived(
		!!order &&
			auth.user?.role !== 'VIEWER' &&
			['OFFICIAL', 'APP_STICKER'].includes(order.shipment?.carrierMethod ?? '') &&
			(order.status === 'SENT_TO_CARRIER' || order.status === 'FAILED') &&
			!carrierReceived
	);
	let toLocalOpen = $state(false);
	let toLocalDrivers = $state<LocalDriver[]>([]);
	let toLocalDriverId = $state<string | null>(null);
	let toLocalFee = $state<string | number>('');
	let movingToLocal = $state(false);

	function openToLocal() {
		toLocalDriverId = null;
		// Starts where packing does: the delivery the order form charged, else the
		// standing fee. Empty used to save no fee, and the driver's message then
		// said nothing about what they keep.
		const guess = String(driverFeeFor(order));
		toLocalFee = guess;
		void loadDeliveryFees().then(() => {
			if (toLocalFee === guess) toLocalFee = String(driverFeeFor(order));
		});
		toLocalOpen = true;
		api.listLocalDrivers()
			.then((res) => {
				if (res.success) toLocalDrivers = (res.data ?? []).filter((d) => d.active);
			})
			.catch(() => {});
	}

	async function doMoveToLocal() {
		if (!order || !toLocalDriverId) return;
		movingToLocal = true;
		const t = toast.loading('جاري التحويل…');
		try {
			const raw = String(toLocalFee ?? '').trim();
			const fee = raw === '' ? null : Number(raw) || 0;
			const res = await api.moveToLocalDriver(order.id, toLocalDriverId, fee);
			if (res.success) {
				toast.success(res.message || 'تم التحويل إلى المندوب', { id: t });
				toLocalOpen = false;
				onChanged?.();
				await loadOrder();
			} else {
				toast.error(res.error ?? 'فشل التحويل', { id: t });
			}
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			movingToLocal = false;
		}
	}

	// And back: our driver cannot take it after all, so it goes with Alwaseet.
	// Not once settled (the cash is counted under the driver) or delivered.
	const canMoveToCarrier = $derived(
		!!order &&
			auth.user?.role !== 'VIEWER' &&
			order.shipment?.carrierMethod === 'LOCAL' &&
			order.status === 'SENT_TO_CARRIER' &&
			!order.shipment?.settledAt &&
			!['DELIVERED', 'RETURNING'].includes(order.shipment?.carrierClass ?? '')
	);
	let toCarrierOpen = $state(false);
	let movingToCarrier = $state(false);
	// Printerless branch: the parcel leaves on a scanned preprinted sticker.
	let toCarrierSticker = $state('');

	async function doMoveToCarrier() {
		if (!order) return;
		movingToCarrier = true;
		const t = toast.loading('جاري الإرسال إلى الوسيط…');
		try {
			const res = await api.moveToCarrier(order.id, printerless ? toCarrierSticker : null);
			if (res.success) {
				toast.success(res.message || 'تم التحويل إلى الوسيط', { id: t });
				toCarrierOpen = false;
				onChanged?.();
				await loadOrder();
			} else {
				toast.error(res.error ?? 'فشل التحويل', { id: t });
			}
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			movingToCarrier = false;
		}
	}

	// Returns and replacements are one queue: both leave here as Alwaseet's
	// single `replacement=1` flag, whatever we called them on the way in.
	const isExchange = $derived(Boolean(order?.returnOrder || order?.replacement));
	// A one-way order the carrier is bringing back (refused, unreachable) is a
	// return from that moment. It used to need an operator to flag it as one
	// first, and the ones nobody flagged went unwatched.
	const carrierReturning = $derived(
		!isLocalOrder &&
			(Boolean(order?.shipment?.carrierReturnAt) || order?.shipment?.carrierClass === 'RETURNING')
	);
	const isReturn = $derived(isExchange || carrierReturning);
	const carrierNow = $derived(order?.shipment?.alwaseetStatusName ?? null);
	const carrierEvents = $derived(order?.shipment?.carrierEvents ?? []);
	// An operator has closed the book on this return. Needed because Alwaseet
	// archives old orders and answers [] for them forever, so for some returns
	// the carrier never reports the parcel back even once it is on our shelf.
	// A LOCAL return has no carrier to report the item back — the op confirms it by
	// hand (returnReceivedAt). A carrier return closes on the order's own status.
	const returnClosed = $derived(
		isLocalOrder
			? returnReceived
			: ['SUCCESS', 'COMPLETED_MANUAL', 'REJECTED', 'CANCELLED'].includes(String(order?.status))
	);
	// Back in our hands, or written off. Either way nobody needs to chase it,
	// so the blink stops — a signal that never turns off is not a signal.
	const carrierSettled = $derived(
		returnClosed ||
			order?.shipment?.carrierClass === 'DELIVERED' ||
			(order?.shipment?.alwaseetStatusId != null &&
				['15', '17', '12', '13'].includes(String(order.shipment.alwaseetStatusId)))
	);
	const carrierToneClass = $derived(
		order?.shipment?.carrierClass === 'ATTENTION'
			? 'border-red-500 bg-red-500/15 text-red-600 dark:text-red-400'
			: order?.shipment?.carrierClass === 'DELIVERED'
				? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
				: 'border-orange-500 bg-orange-500/15 text-orange-600 dark:text-orange-400'
	);

	// How old the order is decides how urgent it is, so the age leads and the
	// exact timestamp follows it. Same helper the card uses — one relative-day
	// rule for both screens.
	// Past a week the helper switches to a short date ("29 July"), which the
	// exact timestamp beside it already says — so keep counting days instead.
	const createdAge = $derived.by(() => {
		if (!order?.createdAt) return '';
		const rel = formatCardDate(order.createdAt).relDay;
		const days = Math.floor((Date.now() - new Date(order.createdAt).getTime()) / 86_400_000);
		if (days <= 6) return rel;
		return days <= 10 ? `منذ ${days} أيام` : `منذ ${days} يوماً`;
	});

	// Background ERP invoice job progress
	const erpUrl = $derived(order?.erpInvoiceUrl || order?.shipment?.erpInvoiceUrl || null);
	// SUCCESS with no link is an order with no items: the job raised nothing.
	// Read it as no invoice, so the strip offers a hand-made link instead of
	// «فاتورة ERP جاهزة — فتح» over nothing.
	const erpStatus = $derived(
		order?.erpInvoiceStatus === 'SUCCESS' && !erpUrl ? null : (order?.erpInvoiceStatus ?? null)
	);

	// An invoice raised by hand in the ERP (toggle off at packing, a failed job,
	// another branch): the operator pastes its link here. Offered from review
	// on — an invoice is often raised before the order is approved, and a link
	// in place means packing raises no second one (its ERP card says so, and
	// the server refuses to anyway). Optional. It may also REPLACE the system's own
	// invoice — which stays in the ERP, so the strip then asks for it to be
	// cancelled (the replaced-invoice note below) until it is. Never while the
	// job is still running: the worker would write its own link over this one.
	const canLinkInvoice = $derived(canLinkManualInvoice(order));

	// Keep the chosen retail account visible after the invoice fixes its debtor.
	const invoicedCustomer = $derived(
		SYSTEM_INVOICE_LIVE.includes(erpStatus ?? '') && order?.erpCustomerId &&
		!order.erpBilledToBranch && !order.erpCustomerRef && !order.resellerName &&
		!['Dropship', 'Wholesale'].includes(order.storeName ?? '')
			? order.erpCustomerName || order.erpCustomerId
			: null
	);

	// The system invoice a hand-made link replaced, until it is cancelled.
	const replacedInvoiceUrl = $derived(order?.erpReplacedInvoiceUrl ?? null);
	const replacedInvoicePending = $derived(Boolean(replacedInvoiceUrl) && !order?.erpReplacedCancelledAt);
	// Legacy serial invoice: no API id, so the operator cancels it in the ERP
	// and confirms here instead.
	const replacedInvoiceLegacy = $derived(replacedInvoicePending && !order?.erpReplacedInvoiceId);
	let replacedCancelArmed = $state(false);
	let replacedCancelling = $state(false);

	async function cancelReplacedInvoice() {
		if (!order) return;
		// Two taps: the first arms, the second cancels — a cancel in the ERP has no undo.
		if (!replacedCancelArmed) {
			haptic(10);
			replacedCancelArmed = true;
			setTimeout(() => (replacedCancelArmed = false), 4000);
			return;
		}
		replacedCancelArmed = false;
		replacedCancelling = true;
		try {
			const res = await api.cancelReplacedErpInvoice(order.id, replacedInvoiceLegacy);
			order = {
				...order,
				erpReplacedInvoiceId: res.data?.erpReplacedInvoiceId ?? null,
				erpReplacedInvoiceUrl: res.data?.erpReplacedInvoiceUrl ?? null,
				erpReplacedCancelledAt: res.data?.erpReplacedCancelledAt ?? null
			};
			toast.success(
				replacedInvoiceLegacy
					? 'سُجّل إلغاء فاتورة النظام القديمة'
					: res.data?.alreadyCancelled
						? 'فاتورة النظام القديمة كانت ملغاة في الـERP'
						: 'أُلغيت فاتورة النظام القديمة في الـERP'
			);
		} catch (err) {
			toast.error((err as Error).message);
		} finally {
			replacedCancelling = false;
		}
	}

	function openReplacedInvoice() {
		if (replacedInvoiceUrl) window.open(replacedInvoiceUrl, '_blank');
	}

	/**
	 * A hand-made invoice's link is typed in the edit panel since 2026-11-17 —
	 * the order page only shows the invoice. Every «تعديل» / «رابط يدوي» here,
	 * and the dock's «رابط فاتورة», opens the panel on that field.
	 */
	/** Chat caught an invoice link: open the panel pointing at its field. */
	let pointInvoice = $state(false);
	function pointAtInvoice() {
		pointInvoice = true;
		editInvoiceLink();
	}
	// Asked for from the chat sheet, which got here by navigating to this order.
	$effect(() => {
		if (order && invoicePoint.pending === order.id && invoicePoint.take(order.id)) {
			if (canLinkInvoice && !lockedOther) pointAtInvoice();
			else toast.error('حقل رابط الفاتورة غير متاح لهذا الطلب الآن');
		}
	});

	function editInvoiceLink() {
		haptic(12);
		editOpen = true;
		// After the sheet has slid in: before that the field is not laid out.
		setTimeout(() => {
			const el = document.getElementById('edit-invoice-link');
			el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
			el?.focus();
		}, 350);
	}

	async function retryErp() {
		if (!order) return;
		const t = toast.loading('إعادة جدولة الفاتورة…');
		try {
			await api.erpRetry(order.id);
			order = { ...order, erpInvoiceStatus: 'QUEUED', erpInvoiceUrl: null };
			toast.success('تمت إعادة جدولة إنشاء الفاتورة', { id: t });
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		}
	}
	// Manual customer confirmation: the customer confirmed out-of-band (phone
	// call, plain WhatsApp reply). Marking it stops the retry worker from
	// resending the confirmation message.
	let confirmCustomerOpen = $state(false);
	let confirmingCustomer = $state(false);

	// null = unchecked → assume it has WhatsApp (same convention as the card).
	const hasWhatsapp = $derived(
		Boolean(order?.customerPhone && order.customerPhoneHasWa !== false) ||
		Boolean(order?.customerPhone2 && order.customerPhone2HasWa !== false)
	);

	// A dropship order's customer belongs to the reseller and hears nothing from
	// us — no confirmation, no tracking, no acknowledgement. The backend refuses
	// these sends outright (409), so the buttons are hidden rather than left to
	// fail: an action that cannot succeed should not be offered.
	const noCustomerContact = $derived(Boolean(order?.suppressCustomerContact));

	// Pack photo — the reseller's proof of what went in the box. Normally taken
	// in the packing wizard; here it can be viewed, and attached to an order that
	// already left (one packed before this step existed, or shot on another
	// phone). Once sent, replacing an existing photo is an ADMIN's call.
	const PHOTO_SENT = ['SENT_TO_CARRIER', 'SUCCESS', 'FAILED', 'COMPLETED_MANUAL'];
	const PHOTO_BENCH = ['APPROVED', 'PACKED'];
	let packPhotoSrc = $state<string | null>(null);
	let packPhotoFor = $state<string | null>(null);
	// Same rule as the server (packPhotoService.photoRefusal): after sending, a
	// retake is anyone's for 30 minutes from the last photo — the blurry shot
	// fixed on the spot — and an ADMIN's after that. `photoClock` ticks so the
	// button goes away when the window closes, without a reload.
	const RETAKE_MS = 30 * 60 * 1000;
	let photoClock = $state(Date.now());
	$effect(() => {
		const t = setInterval(() => (photoClock = Date.now()), 30_000);
		return () => clearInterval(t);
	});
	const photoFresh = $derived(
		!!order?.packPhotoAt && photoClock - Date.parse(order.packPhotoAt) < RETAKE_MS
	);
	const retakeMinutesLeft = $derived(
		order?.packPhotoAt
			? Math.max(0, Math.ceil((Date.parse(order.packPhotoAt) + RETAKE_MS - photoClock) / 60_000))
			: 0
	);
	const canAttachPhoto = $derived(
		!!order && noCustomerContact && (
			PHOTO_BENCH.includes(order.status) ||
			(PHOTO_SENT.includes(order.status) && (!order.packPhotoAt || photoFresh || isAdmin))
		)
	);

	$effect(() => {
		const id = order?.id;
		const at = order?.packPhotoAt;
		if (!id || !at || !noCustomerContact) return;
		const key = `${id}@${at}`;
		if (packPhotoFor === key) return;
		packPhotoFor = key;
		void api.packPhotoUrl(id, at).then((url) => {
			if (packPhotoFor !== key) {
				if (url) URL.revokeObjectURL(url);
				return;
			}
			if (packPhotoSrc) URL.revokeObjectURL(packPhotoSrc);
			packPhotoSrc = url;
		});
	});

	async function uploadPackPhoto(blob: Blob) {
		if (!order) return;
		await api.uploadPackPhoto(order.id, blob);
		toast.success('أُرفقت الصورة — تظهر للموزع في بوابته');
		await loadOrder();
	}

	/**
	 * A dropship order's two figures are not on the same ledger, so they must not
	 * be subtracted from each other.
	 *
	 * Genelog sends the line prices at OUR wholesale rate — they exist to raise
	 * the ERP invoice against the reseller (checkout_service.py: item prices feed
	 * the invoice XLSX and nothing else). The order total is `amount_to_collect`:
	 * the reseller's own retail price plus their delivery charge, which is what
	 * the driver takes from THEIR customer at the door. The gap between the two
	 * is the reseller's margin, not our delivery, and calling it "توصيل / فرق"
	 * tells an operator something false about money that is not ours.
	 *
	 * A wholesale restock is the opposite case and keeps the ordinary treatment:
	 * the recipient IS the wholesaler, the lines are what they owe us, and the
	 * difference really is the delivery.
	 */
	const splitLedger = $derived(noCustomerContact);
	/** Prepaid — from the reseller's balance, or online by their customer. The
	 *  driver collects nothing, and a bare 0 reads as a missing price. */
	const noCollection = $derived((Number(order?.price) || 0) === 0 && itemsSubtotal > 0);
	/** «على الحساب»: the goods are on the distributor's monthly ERP account and
	 *  `price` is only the delivery collected at their office. Two ledgers, like
	 *  dropship: the subtotal and the total must not be subtracted. */
	const onAccount = $derived(Boolean(order?.onAccount));
	/** The dropship customer paid the reseller online; `price` is what is left. */
	const prepaidOnline = $derived(Number(order?.prepaidOnline) || 0);
	// The wholesaler's own restock: ships to THEM, so unlike dropship there is
	// no contact suppression to key on. Purple where dropship is teal.
	const isWholesale = $derived(order ? isWholesaleOrder(order) : false);
	// Tap-to-open for the "لا تتصل" explainer. Hover handles a desk with no
	// delay and no state; touch has no hover, and that is where the operators are.
	let noCallOpen = $state(false);

	// Nothing to mark when the confirmation flow can't run at all: with no
	// WhatsApp number no message was ever sent, so there is no resend to stop.
	// Orders that already have a confirmation state keep the action (to correct it).
	const canMarkConfirmed = $derived(
		Boolean(order) &&
		!noCustomerContact &&
		order?.customerConfirmation !== 'CONFIRMED' &&
		(Boolean(order?.customerConfirmation) || hasWhatsapp)
	);

	// --- What this customer ordered before -----------------------------------
	// Loaded per order and rendered collapsed: it is context, not the order, and
	// must not push the order's own details down the screen.
	let custHistory = $state<CustomerHistoryResponse | null>(null);
	let historyOpen = $state(false);
	/** «سجل الطلب» — the audit trail, closed until asked for. */
	let auditOpen = $state(false);
	let auditToggleEl = $state<HTMLButtonElement | null>(null);

	/** Opening it reveals the page's last section, under the dock: without a
	 *  scroll the tap looked like it did nothing. Bring the heading up to just
	 *  under the sticky header so the entries unfold into view. */
	async function toggleAudit() {
		haptic(8);
		auditOpen = !auditOpen;
		if (!auditOpen) return;
		await tick(); // the list is laid out at full height here, so there is room to scroll
		const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
		auditToggleEl?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
	}
	let historyLoadedFor = '';

	async function loadCustomerHistory(id: string) {
		try {
			const res = await api.customerHistory(id);
			custHistory = res.success ? res : null;
		} catch {
			custHistory = null; // context only — a failure must not disturb the order
		}
	}

	$effect(() => {
		const id = order?.id;
		if (!id || id === historyLoadedFor) return;
		historyLoadedFor = id;
		custHistory = null;
		historyOpen = false;
		void loadCustomerHistory(id);
	});

	// Resending needs a WhatsApp number to send to. Offered whatever the current
	// answer is: the common case is an edit AFTER the customer already replied,
	// and that reply is exactly what is now out of date.
	const canResendConfirmation = $derived(
		Boolean(order) && !noCustomerContact && (hasWhatsapp || Boolean(order?.customerConfirmation))
	);
	let resendConfirmOpen = $state(false);
	let resendingConfirmation = $state(false);

	async function resendConfirmation() {
		if (!order) return;
		resendingConfirmation = true;
		try {
			const res = await api.resendConfirmation(order.id);
			if (res.success) {
				toast.success('تم إرسال رسالة التأكيد بالتفاصيل الجديدة');
				// The customer is being asked again, so the order is awaiting a reply
				// regardless of what it said before.
				order = { ...order, customerConfirmation: 'PENDING' };
				await loadOrder();
			} else {
				toast.error(res.error ?? 'تعذر إرسال رسالة التأكيد');
			}
		} catch (err) {
			toast.error((err as Error).message);
		} finally {
			resendingConfirmation = false;
			resendConfirmOpen = false;
		}
	}

	async function markCustomerConfirmed() {
		if (!order) return;
		confirmingCustomer = true;
		const t = toast.loading('جاري تسجيل التأكيد…');
		try {
			await api.confirmCustomer(order.id);
			order = {
				...order,
				customerConfirmation: 'CONFIRMED',
				confirmationRespondedAt: new Date().toISOString()
			};
			toast.success('تم تسجيل تأكيد الزبون — لن تُرسل رسالة التأكيد مجدداً', { id: t });
			confirmCustomerOpen = false;
			onChanged?.();
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			confirmingCustomer = false;
		}
	}

	// Packing is the gate before carrier/ERP: available once approved (or packed
	// but not yet sent). Hidden once a carrier order exists.
	// An order closed «فاتورة ERP فقط» (COMPLETED_MANUAL, never handed to anyone)
	// can still go out with a driver or Alwaseet — the same packing flow, without
	// an admin first setting its status back by hand.
	const canSendOn = $derived(
		!!order &&
			order.status === 'COMPLETED_MANUAL' &&
			!hasTracking &&
			!order.shipment?.carrierMethod
	);
	const canPack = $derived(
		!!order &&
			(order.status === 'APPROVED' || order.status === 'PACKED' || canSendOn) &&
			!hasTracking &&
			(order.items?.length ?? 0) > 0
	);
	// No items → nothing to pack, but the order still needs fulfillment.
	// Opens the same confirm dialog packing ends with (carrier / ERP choice).
	const canSendNoItems = $derived(
		!!order &&
			(order.status === 'APPROVED' || order.status === 'PACKED' || canSendOn) &&
			!hasTracking &&
			(order.items?.length ?? 0) === 0
	);
	let packConfirmDirect = $state(false);

	/**
	 * Order lock — «حجز الطلب».
	 *
	 * The order is claimed by one operator and nobody else may move it. This
	 * screen is where both sides of that are read: the holder gets an ordinary,
	 * complete order with a release button, and everybody else gets the products
	 * and the price with the phone and the address blurred out, no action dock,
	 * and the holder's name to go and ask.
	 *
	 * The blur is not the enforcement — the server never sent those values, and
	 * refuses every mutating call on the order with 423. This is only the part
	 * that explains it.
	 */
	const lockedOther = $derived(lockedByOther(order));

	const lockedMine = $derived(lockedByMe(order));
	/** The amount to collect is withheld with the address — see LOCK_REDACTED_FIELDS. */
	const priceHidden = $derived(lockHides(order, 'price'));
	/** The lines too — names, quantities, prices — and with them the subtotal. */
	const itemsHidden = $derived(lockHides(order, 'items'));
	// Only an order still being worked can be claimed; past the carrier there is
	// nothing left to protect (the server keeps the same list).
	const canLock = $derived(
		!!order &&
			!order.lock &&
			['PENDING_REVIEW', 'PENDING', 'PROCESSING', 'APPROVED', 'PACKED', 'FAILED'].includes(
				order.status
			)
	);
	// An admin can break somebody else's claim. Deliberately not silent: it lands
	// in the order's history under their name and is pushed to the holder.
	const canBreakLock = $derived(lockedOther && auth.user?.role === 'ADMIN');
	let lockBusy = $state(false);

	async function doLock() {
		if (!order || lockBusy) return;
		lockBusy = true;
		haptic(15);
		const t = toast.loading('جاري الحجز…');
		try {
			const res = await api.lockOrder(order.id);
			uiSound.cue('lock');
			toast.success(res.message || 'تم حجز الطلب لك', { id: t });
			await loadOrder();
			onChanged?.();
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			lockBusy = false;
		}
	}

	async function doUnlock() {
		if (!order || lockBusy) return;
		lockBusy = true;
		haptic(12);
		const t = toast.loading('جاري فك الحجز…');
		try {
			const res = await api.unlockOrder(order.id);
			uiSound.cue('unlock');
			toast.success(res.message || 'تم فك الحجز', { id: t });
			await loadOrder();
			onChanged?.();
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			lockBusy = false;
		}
	}

	// Cancel: pre-carrier (APPROVED/PACKED) or a late customer cancel on a SENT
	// order — the latter also deletes it at Alwaseet.
	const canCancel = $derived(
		!!order && ['APPROVED', 'PACKED', 'SENT_TO_CARRIER'].includes(order.status)
	);
	// A sent order still at the carrier (not yet received) → the cancel reaches it.
	const cancelHitsCarrier = $derived(
		order?.status === 'SENT_TO_CARRIER' && hasTracking && !carrierReceived
	);
	// Common cancellation reasons — one tap fills the box (Iraqi ops vocabulary).
	const CANCEL_REASONS = [
		'الزبون ألغى الطلب',
		'الزبون لا يرد',
		'تغيّر رأي الزبون',
		'رقم غير صحيح',
		'العنوان غير صحيح',
		'طلب مكرر',
		'السعر غالي',
		'المنتج غير متوفر'
	];
	let cancelOpen = $state(false);
	let cancelReason = $state('');
	let cancelSaving = $state(false);
	let cancelInvoiceToo = $state(true);
	// Nothing to offer cancelling when no invoice is actually live in the ERP —
	// same status set the ERP progress strip below already understands.
	const hasCancellableInvoice = $derived(
		['SETTLED', 'SUCCESS', 'UNSETTLED', 'PARTIAL'].includes(erpStatus ?? '')
	);

	function openCancel() {
		cancelReason = '';
		cancelInvoiceToo = true;
		cancelOpen = true;
		haptic(12);
	}

	async function doCancel() {
		if (!order) return;
		cancelSaving = true;
		const t = toast.loading('جاري الإلغاء…');
		try {
			const res = await api.cancel(order.id, cancelReason.trim(), hasCancellableInvoice && cancelInvoiceToo);
			// The local order always cancels; the carrier delete may not have (the
			// carrier already received the parcel) — surface that as a warning.
			const c = res.carrier;
			const inv = res.invoice;
			if (c?.attempted && !c.deleted) {
				toast.warning(
					'أُلغي محلياً — لكن الوسيط استلم الطلب، احذفه يدوياً من تطبيق الوسيط',
					{ id: t, duration: 9000, action: { label: 'عرض', onClick: () => jumpTo('history') } }
				);
			} else if (inv?.attempted && !inv.cancelled) {
				toast.warning(
					`تم إلغاء الطلب — لكن تعذّر إلغاء فاتورة الـERP (${inv.reason ?? 'خطأ غير معروف'})`,
					{ id: t, duration: 9000, action: { label: 'عرض', onClick: () => jumpTo('history') } }
				);
			} else {
				toast.success(
					c?.deleted
						? 'تم إلغاء الطلب وحذفه من الوسيط'
						: inv?.cancelled
							? 'تم إلغاء الطلب وفاتورة الـERP'
							: 'تم إلغاء الطلب — انتقل إلى «سابقة»',
					{ id: t, action: { label: 'عرض', onClick: () => jumpTo('history') } }
				);
			}
			cancelOpen = false;
			onMoved?.('history');
			finishAction();
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			cancelSaving = false;
		}
	}
	const badge = $derived(statusBadgeProps(order?.status));
	// The header carries identity now — one bar instead of a title pill plus a
	// second strip repeating it — so these are resolved here rather than as
	// {@const}s inside the row that used to hold them.
	const source = $derived(order ? orderSource(order) : null);
	const tier = $derived(order ? customerTier(order) : null);
	const orderRef = $derived(order ? orderLabel(order) : '');

	async function loadOrder() {
		if (!auth.isAuthenticated || !orderId) return;
		loading = true;
		loadError = null;
		try {
			const res = await api.getOrder(orderId);
			if (res.success && res.data) order = res.data;
			else loadError = res.error ?? 'تعذر تحميل الطلب';
		} catch (err) {
			loadError = (err as Error).message;
		} finally {
			loading = false;
		}
	}

	// Reminders scheduled for this order — shown to every operator who opens it,
	// not just whoever created them (see routes/reminders.js). Loaded once per
	// order; composer/row actions update the local list directly afterwards.
	let orderReminders = $state<Reminder[]>([]);
	let remindComposing = $state(false);
	async function loadOrderReminders() {
		// order.id is the real DB uuid; orderId (the route param) can be a
		// short slug/idempotency key instead — see getOrder's slug resolution.
		if (!order?.id) return;
		try {
			const res = await api.listReminders({ submissionId: order.id });
			if (res.success && res.data) orderReminders = res.data;
		} catch {
			/* best-effort */
		}
	}

	async function loadCities() {
		try {
			const res = await api.getCities();
			cities = res.data ?? [];
		} catch {
			cities = [];
		}
	}

	// --- Live ERP stock per warehouse ------------------------------------------
	// Read on demand from the Gini ERP (one round trip per product), so it is
	// deliberately NOT part of loadOrder: a slow or down ERP must never delay or
	// break the order screen. Loads once per order, refreshable by hand.
	let stock = $state<Record<string, ErpStockItem>>({});
	let stockSuggestion = $state<ErpStockSuggestion | null>(null);
	let stockLoading = $state(false);
	let stockError = $state<string | null>(null);
	let stockCheckedAt = $state<string | null>(null);
	let stockScheduled = $state(false);
	let stockRequest = 0;

	// Hover previews every line; activating any row pins or releases the whole list.
	let linesPinned = $state(false);
	let linesPreview = $state(false);
	let animateDetails = $state(false);
	const linesOpen = $derived(linesPinned || linesPreview);
	let linesTimer: ReturnType<typeof setTimeout> | null = null;

	function linesShow(animate: boolean) {
		if (linesTimer) clearTimeout(linesTimer);
		animateDetails = animate;
		linesPreview = true;
	}
	function linesHideSoon() {
		if (linesPinned) return;
		if (linesTimer) clearTimeout(linesTimer);
		linesTimer = setTimeout(() => (linesPreview = false), 1000);
	}
	function toggleLinePin(e: MouseEvent) {
		if (linesTimer) clearTimeout(linesTimer);
		animateDetails = e.detail !== 0;
		linesPreview = false;
		linesPinned = !linesPinned;
	}

	// Does the ERP invoice say what the order says (GET /:id/erp-check)? Read once
	// per open, and again past the server's minute when the order changes, since
	// a save can rewrite the invoice. Only a mismatch is drawn: a hand edit in the
	// ERP (ORD-2026-000678) or a line that never reached it, caught here rather
	// than at settlement.
	let erpCheck = $state<ErpCheck | null>(null);
	let erpCheckKey = '';
	const erpCheckFor = $derived(
		order && !itemsHidden && auth.user?.role !== 'VIEWER' && (order.erpInvoiceUrl || order.shipment?.erpInvoiceUrl)
			? `${order.id}|${order.erpInvoiceStatus ?? ''}|${order.updatedAt ?? ''}`
			: null
	);
	$effect(() => {
		const key = erpCheckFor;
		if (!key) {
			erpCheck = null;
			erpCheckKey = '';
			return;
		}
		if (key === erpCheckKey) return;
		const id = key.split('|')[0];
		const sameOrder = erpCheckKey.startsWith(`${id}|`);
		if (!sameOrder) erpCheck = null;
		erpCheckKey = key;
		api.erpCheck(id, sameOrder)
			.then((res) => {
				if (erpCheckKey === key) erpCheck = res.success ? (res.data ?? null) : null;
			})
			.catch(() => {
				/* the ERP being down is not an order problem */
			});
	});
	const erpSide = (s: { qty: number; amount: number } | null) =>
		s ? `${s.qty} × ${formatPrice(s.qty ? s.amount / s.qty : 0)}` : 'غير موجود';

	async function loadStock(fresh = false) {
		if (!order || itemsHidden || stockLoading) return;
		const request = ++stockRequest;
		stockScheduled = false;
		stockLoading = true;
		stockError = null;
		try {
			const res = await api.erpStock(order.id, fresh);
			if (request !== stockRequest) return;
			const next: Record<string, ErpStockItem> = {};
			for (const item of res.items ?? []) next[item.sku] = item;
			stock = next;
			stockSuggestion = res.suggestion ?? null;
			stockCheckedAt = res.checkedAt ?? null;
		} catch (err) {
			if (request === stockRequest) stockError = (err as Error).message;
		} finally {
			if (request === stockRequest) stockLoading = false;
		}
	}

	// Auto-check only where the answer can still change a decision: new orders and
	// orders being packed. A past order (sent, delivered, cancelled, rejected)
	// opens without touching the ERP — the operator can still press the button,
	// which says so.
	const stockAuto = $derived(isFulfillable(order?.status));

	const stockOrderId = $derived(!itemsHidden && order?.items?.length ? order.id : null);
	$effect(() => {
		const id = stockOrderId;
		const auto = stockAuto;
		stock = {};
		stockLoading = false;
		stockSuggestion = null;
		stockError = null;
		stockCheckedAt = null;
		stockScheduled = Boolean(id && auto);
		// Give the order its first paint. Start in the next idle slot, with a
		// bounded wait on a busy main thread. A manual check claims the slot early.
		let idle: number | undefined;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const start = () => {
			if (stockScheduled && stockOrderId === id) void loadStock();
		};
		const frame = id && auto ? requestAnimationFrame(() => {
			if (typeof window.requestIdleCallback === 'function') {
				idle = window.requestIdleCallback(start, { timeout: 1000 });
			} else {
				timer = setTimeout(start, 0);
			}
		}) : undefined;
		return () => {
			stockRequest++;
			if (frame !== undefined) cancelAnimationFrame(frame);
			if (idle !== undefined) window.cancelIdleCallback(idle);
			clearTimeout(timer);
		};
	});

	// Per-number WhatsApp existence. true/false = checked; null = unknown (check
	// failed or unavailable) → render WhatsApp neutrally without a negative state.
	let waStatus = $state<Record<string, boolean | null>>({});
	let waCheckedKey = '';

	// Legacy backfill: orders created before ingest-time checking have null
	// flags. Resolve + PERSIST once via the order endpoint, then mirror the
	// stored result locally so the next open reads it straight from the order.
	async function backfillWhatsapp(o: Order) {
		try {
			const res = await api.recheckWhatsapp(o.id);
			if (!res.enabled) return; // checking unavailable — keep neutral
			const next = { ...waStatus };
			if (o.customerPhone) next[o.customerPhone] = res.customerPhoneHasWa;
			if (o.customerPhone2) next[o.customerPhone2] = res.customerPhone2HasWa;
			waStatus = next;
			// keep the in-memory order in sync so a background reload won't re-trigger
			order = { ...o, customerPhoneHasWa: res.customerPhoneHasWa, customerPhone2HasWa: res.customerPhone2HasWa };
		} catch {
			/* leave neutral */
		}
	}

	// Prefer the per-number flags stored at ingest; only hit the backfill
	// endpoint when a number is still unknown (null). Runs once per number set.
	$effect(() => {
		if (!order) return;
		// Never look up a number we are not allowed to message. The backend
		// refuses this too; skipping here means opening a dropship order makes no
		// request about the reseller's customer at all.
		if (order.suppressCustomerContact) return;
		const entries: Array<[string, boolean | null]> = [];
		if (order.customerPhone) entries.push([order.customerPhone, order.customerPhoneHasWa ?? null]);
		if (order.customerPhone2)
			entries.push([order.customerPhone2, order.customerPhone2HasWa ?? null]);

		const key = entries.map(([p]) => p).join('|');
		if (!entries.length || key === waCheckedKey) return;
		waCheckedKey = key;

		const seed: Record<string, boolean | null> = {};
		for (const [p, v] of entries) seed[p] = v;
		waStatus = seed;

		if (entries.some(([, v]) => v === null)) void backfillWhatsapp(order);
	});

	let nowMs = $state(Date.now());
	let timerInterval: ReturnType<typeof setInterval> | null = null;

	onMount(() => {
		void loadCities();
		timerInterval = setInterval(() => {
			nowMs = Date.now();
		}, 1000);
	});

	let stopRefresh: (() => void) | null = null;

	$effect(() => {
		if (auth.isAuthenticated && orderId) {
			void loadOrder();
			stopRefresh?.();
			stopRefresh = useRefresh({
				reload: loadOrder,
				// Only react to events for the order currently on screen
				shouldReload: (data) => {
					if (!order) return true;
					return (
						data.submissionId === order.submissionId ||
						data.submissionId === order.id
					);
				}
			});
		}
	});

	onDestroy(() => {
		if (linesTimer) clearTimeout(linesTimer);
		stopRefresh?.();
		if (timerInterval) clearInterval(timerInterval);
		if (reprintTimer) clearTimeout(reprintTimer);
		if (justApprovedTimer) clearTimeout(justApprovedTimer);
	});

	// Runs once per order switch (order.id, not the useRefresh polling above) —
	// the reminders list only needs to follow the order itself, not every field
	// refresh, since composer/row actions already update it locally.
	let remindersLoadedFor = '';
	$effect(() => {
		if (order?.id && order.id !== remindersLoadedFor) {
			remindersLoadedFor = order.id;
			void loadOrderReminders();
		}
	});

	async function doCopy(text: string | undefined | null) {
		if (!text) return;
		if (await copyText(text)) toast.success('تم النسخ');
	}

	async function shareLink() {
		// Canonical order URL — correct even when embedded in the desktop pane
		// (where window.location is the list, not /order/…).
		const url = order
			? `${OPS_APP_BASE}/order/${orderSlug(order)}/`
			: window.location.href;
		const title = order?.customerName ? `طلب ${order.customerName}` : 'طلب';
		try {
			if (navigator.share) {
				await navigator.share({ title, url });
				return;
			}
		} catch {
			/* user cancelled or unavailable */
		}
		if (await copyText(url)) toast.success('تم نسخ الرابط');
	}

	// The one thing an approved order needs next is packing, and this screen
	// already does it. Returning to the list made the operator hunt «للتجهيز» at
	// the far corner of the screen and re-open the order they were looking at a
	// second ago, so the order stays put instead: the status flips under them and
	// the dock replaces موافقة with تجهيز in the same spot, under the same finger.
	async function doApprove() {
		if (!order) return;
		submitting = true;
		// Approve is now a pure greenlight — carrier + ERP happen at pack time.
		const t = toast.loading('جاري الموافقة…');
		try {
			await api.approve(order.id);
			// Flip locally so the dock swaps on this frame — the approve response
			// is a summary, not an Order. loadOrder then fills in what the server
			// owns (history, approvedAt); it does not blank a loaded order.
			order = { ...order, status: 'APPROVED' };
			uiSound.cue('success');
			flashNextStep();
			toast.success('تمت الموافقة — التالي: التجهيز', {
				id: t,
				action: { label: 'تجهيز الآن', onClick: startNextStep }
			});
			onChanged?.();
			onMoved?.('approved');
			// The card left «بانتظار», so move the list with it — otherwise the
			// pane beside it shows an order that list no longer holds.
			markListTab('approved');
			void loadOrder();
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		} finally {
			submitting = false;
		}
	}

	// What the dock's highlighted button does, reachable from the toast too.
	function startNextStep() {
		haptic(12);
		if (canPack) packOpen = true;
		else if (canSendNoItems) packConfirmDirect = true;
	}

	async function doReject() {
		if (!order) return;
		const reason = rejectReason.trim();
		if (!reason) {
			toast.error('يرجى كتابة سبب الرفض (إجباري)');
			rejectInputEl?.focus();
			return;
		}
		submitting = true;
		try {
			await api.reject(order.id, reason);
			toast.success('تم الرفض — انتقل الطلب إلى «سابقة»', {
				action: { label: 'عرض', onClick: () => jumpTo('history') }
			});
			onMoved?.('history');
			finishAction();
		} catch (err) {
			toast.error((err as Error).message);
		} finally {
			submitting = false;
		}
	}

	function printReceipt() {
		if (!order?.id) return;
		// Demo mode has no carrier session to fetch a receipt over, so it opens
		// the drawn one instead, built from this order. A real receipt is not
		// shipped with the demo: it carries the recipient's name and address in
		// the clear, and its QR resolves to the rest of their details.
		if (DEMO) {
			const q = new URLSearchParams({
				merchant: auth.user?.name ?? '',
				city: order.cityName ?? '',
				region: order.regionName ?? '',
				address: order.fullAddress ?? '',
				customer: order.customerName ?? '',
				items: String(order.itemsNumber ?? ''),
				price: String(order.price ?? ''),
				notes: order.notes ?? '',
				tracking: order.shipment?.trackingNumber ?? order.idempotencyKey ?? ''
			});
			window.open(`${base}/demo/receipt.html?${q}`, '_blank');
			return;
		}
		// Ask the backend for the receipt rather than opening the stored qrLink:
		// that URL carries the merchant token from the day the order was created,
		// and Alwaseet has rotated it — every one of them now returns the merchant
		// login page, which is what «عرض الوصل» was showing. The endpoint fetches
		// it over a live web session and caches the PDF by tracking number.
		//
		// A new-tab GET can't send the Authorization header, so the token goes in
		// the query (the auth middleware accepts ?token=). pathPrefix keeps it on
		// the shipping backend when the app runs at genelog.nixflow.xyz/ops.
		const token = api.getToken() || '';
		window.open(
			`${pathPrefix()}/api/admin/shipments/${order.id}/receipt?token=${encodeURIComponent(token)}`,
			'_blank'
		);
	}

	function openTracking() {
		// Open the customer-facing tracking page (same URL the customer gets via WhatsApp).
		// Uses the first 13 chars of trackingToken (e.g. "fb40a712-ab2c"); the backend
		// resolves by prefix in /api/public/track/:token.
		const tok = order?.shipment?.trackingToken;
		if (tok) window.open(`${PUBLIC_ORDER_ORIGIN}/track/${tok.slice(0, 13)}`, '_blank');
	}

	// Printing is the one action on this screen that reaches into the physical
	// world the moment it is tapped — paper comes out of a machine in another
	// room, and there is no undo. It sits in a row of otherwise harmless buttons
	// on a phone screen, and a mis-tap was spending labels. So it arms first, the
	// same two-tap the order card uses for quick-approve: one tap asks, the
	// second prints, and the question withdraws itself after three seconds so a
	// forgotten armed button cannot be completed by a later stray tap.
	let reprintArmed = $state(false);
	let reprintTimer: ReturnType<typeof setTimeout> | null = null;

	function disarmReprint() {
		if (reprintTimer) clearTimeout(reprintTimer);
		reprintTimer = null;
		reprintArmed = false;
	}

	async function doReprint() {
		if (!order) return;
		if (!reprintArmed) {
			reprintArmed = true;
			haptic(15);
			if (reprintTimer) clearTimeout(reprintTimer);
			reprintTimer = setTimeout(() => (reprintArmed = false), 3000);
			return;
		}
		disarmReprint();
		haptic([30, 50, 30]);
		const t = toast.loading('جاري إرسال أمر الطباعة…');
		try {
			// An own-driver order has no carrier receipt; its label is ours.
			if (isLocalOrder) await api.printLocalLabel(order.id);
			else await api.reprint(order.id);
			toast.success('تم إرسال أمر الطباعة إلى الطابعة', { id: t });
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		}
	}

	// The action dock's buttons: one size, a handful of tones (see the dock).
	// Built on the secondary variant, which carries no dark-mode background of
	// its own to outrank these (outline's dark:bg-input/30 did, once).
	const dockBtn =
		'apple-press h-10 gap-1.5 rounded-xl border px-3.5 text-[13px] font-bold transition-colors max-sm:flex-1 sm:h-9 [&_svg]:size-4';
	const dockTone = {
		neutral: 'border-border/60 bg-secondary/70 text-foreground hover:bg-secondary active:bg-secondary',
		primary:
			'border-emerald-500/40 bg-emerald-600 text-white shadow-[0_2px_10px_rgba(16,185,129,0.3)] hover:bg-emerald-500 active:bg-emerald-700',
		danger: 'border-rose-500/30 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 active:bg-rose-500/25 dark:text-rose-300',
		warn: 'border-amber-500/40 bg-amber-500/10 text-amber-800 hover:bg-amber-500/20 active:bg-amber-500/25 dark:text-amber-300',
		waiting: 'animate-wait-pulse border-sky-500/40 bg-sky-500/10 text-sky-700 disabled:opacity-90 dark:text-sky-300',
		armed: 'border-sky-600 bg-sky-600 text-white hover:bg-sky-600 active:bg-sky-700'
	};

	function openErpInvoice() {
		const link = order?.erpInvoiceUrl || order?.shipment?.erpInvoiceUrl;
		if (link) window.open(link, '_blank');
	}


	function back() {
		if (history.length > 1) history.back();
		else void goto(`${base}/`);
	}


	function handleSavedFromEdit() {
		void loadOrder();
		onChanged?.();
	}

	function handlePacked() {
		void loadOrder();
		// Packing always ends in the history tab (sent to carrier or completed manually).
		onMoved?.('history');
		onChanged?.();
	}
</script>



<svelte:head>
	{#if mode === 'page'}
		<title>{order?.customerName ? `${order.customerName} — طلبات` : 'طلب — طلبات'}</title>
	{/if}
</svelte:head>

{#if mode === 'page'}
	<Toaster richColors position="top-center" dir="rtl" />
{/if}

{#if mode === 'page' && !auth.isAuthenticated}
	<LoginScreen />
{:else}
	<!-- h-dvh (not min-h-dvh) so the body scrolls internally and the actions
	     footer stays pinned to the bottom of the screen -->
	<!-- A dropship order is Elak Alsafi teal end to end, not just badged as one,
	     so the amber warnings on this screen stand clear of it. -->
	<div
		class={cn(
			'flex flex-col',
			noCustomerContact
				? 'bg-elak-mint/25 dark:bg-elak-mint/[0.10]'
				: isWholesale
					? 'bg-violet-400/20 dark:bg-violet-400/[0.10]'
					: 'bg-background',
			mode === 'page' ? 'h-dvh overflow-hidden' : 'h-full'
		)}
	>
		<!-- ONE bar.
		     It was two: a floating pill reading "تفاصيل الطلب" with the order number
		     and status stacked under it, and a strip below repeating that same number
		     and that same status beside the customer's name. Four facts said twice,
		     and the screen opened with furniture instead of with the order. Now one
		     line answers who, which order, how old, and what state — and the title is
		     gone, because a screen showing one order need not announce that it is a
		     screen showing one order.
		     Two rows inside it where it is too narrow for one: name and channel,
		     then number and status. Sized by the bar, not the screen, because the
		     same bar sits in the desktop side panel. On one row at 390px the number
		     and channel, which cannot shrink, squeezed the name to nothing and ran
		     under the status pill. -->
		<header
			class="@container sticky top-2 z-30 mx-3 my-2 flex shrink-0 items-center gap-2 rounded-3xl border px-2.5 py-2 shadow-[0_4px_20px_rgba(0,0,0,0.06),inset_0_1px_0_0_rgba(255,255,255,0.95)] ring-1 ring-inset dark:backdrop-blur-3xl dark:backdrop-saturate-200 transition-all dark:shadow-[0_8px_30px_rgba(0,0,0,0.4),inset_0_1px_0_0_rgba(255,255,255,0.12)] {noCustomerContact
				? 'border-elak/30 bg-elak-mint/95 ring-elak/25 dark:border-elak-mint/20 dark:bg-elak-mint/[0.12] dark:ring-elak-mint/20'
				: isWholesale
					? 'border-violet-500/30 bg-violet-100/95 ring-violet-500/25 dark:border-violet-400/20 dark:bg-violet-400/[0.12] dark:ring-violet-400/20'
					: 'border-black/[0.08] bg-white/95 ring-white/80 dark:border-white/[0.12] dark:bg-[#18181c]/85 dark:ring-white/[0.08]'}"
		>
			{#if mode === 'page'}
				<Button variant="ghost" class="apple-press h-9 shrink-0 rounded-full bg-black/5 px-2.5 text-sm font-bold text-foreground hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15 [&_svg]:size-4.5" onclick={back}>
					<ChevronRight class="rotate-180" />
				</Button>
			{:else}
				<Button
					variant="ghost"
					size="icon"
					class="apple-press size-9 shrink-0 rounded-full bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15 [&_svg]:size-4.5"
					aria-label="إغلاق"
					onclick={() => onClose?.()}
				>
					<X />
				</Button>
			{/if}

			{#if order}
				<div class="flex min-w-0 flex-1 flex-col gap-0.5 @xl:flex-row @xl:items-center @xl:gap-2">
				<div class="flex min-w-0 items-center gap-2">
					<!-- No name up here (2026-11-17). The bar is the ORDER — its number,
					     its channel, its age, its state and who holds it. The customer is
					     named in the shipping card, beside the phone and address that are
					     theirs; on a dropship order the reseller is named there too. -->
					{#if noCustomerContact || isWholesale}
						<!-- The channel, still shouted, in one line's worth of room. It was a
						     display-face headline where the title used to be; it outranks
						     everything on this bar except the name, so it keeps the gradient
						     and the face. Latin on purpose — --font-display is a Latin face
						     and must never be handed Arabic (see app.css). -->
						<span
							class="shrink-0 bg-gradient-to-b bg-clip-text font-extrabold whitespace-nowrap uppercase text-transparent {noCustomerContact
								? 'from-elak/75 to-elak dark:from-elak-mint dark:to-elak-mint/75'
								: 'from-violet-500 to-violet-700 dark:from-violet-200 dark:to-violet-400'}"
							style="font-family: var(--font-display); font-size: 0.72rem; letter-spacing: 0.06em;"
						>
							{noCustomerContact ? 'Dropshipping' : 'Wholesale'}
						</span>
					{:else if source}
						<span
							class="shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold tracking-wide whitespace-nowrap {source.class}"
							title="مصدر الطلب"
						>
							{source.label}
						</span>
					{/if}
				</div>

				<div class="flex min-w-0 items-center gap-2 @xl:shrink-0 @xl:grow">
					<span class="bg-border/70 hidden h-4 w-px shrink-0 @xl:block" aria-hidden="true"></span>

					<!-- The reference and copying it are one control now. An operator
					     quoting the number on the phone or pasting it into the ERP taps the
					     number, which is what they were aiming at when they hit the icon
					     beside it anyway. -->
					<button
						type="button"
						class="group inline-flex shrink-0 items-center gap-1 rounded-lg px-1 py-0.5 transition-colors hover:bg-black/5 dark:hover:bg-white/10"
						title="نسخ رقم الطلب"
						aria-label="نسخ رقم الطلب"
						onclick={() => doCopy(orderRef)}
					>
						<Hash class="text-primary size-3.5 shrink-0" />
						<span class="font-mono text-sm font-extrabold tracking-tight tabular-nums">{orderRef}</span>
						<Copy class="hidden size-3 shrink-0 opacity-40 transition-opacity group-hover:opacity-90 @sm:block" />
					</button>

					<!-- Age and date drop on a narrow bar: the same pair is on the order
					     card the operator arrived from. -->
					<span class="text-muted-foreground hidden shrink-0 items-baseline gap-1.5 text-[11px] @4xl:flex">
						<span class="text-foreground text-xs font-bold">{createdAge}</span>
						<span dir="ltr">{formatDateTime(order.createdAt)}</span>
					</span>

					<!-- The one thing here that may shorten: the number cannot. -->
					{#if isAdmin}
						<button
							type="button"
							onclick={() => { haptic(10); statusOpen = true; }}
							title="تغيير الحالة"
							class={cn(
								'ms-auto inline-flex min-w-0 items-center gap-1 rounded-full border-2 px-2.5 py-1 text-xs font-bold whitespace-nowrap transition-opacity active:opacity-70',
								badge.class,
								justApproved && 'animate-status-swap'
							)}
						>
							<span class="min-w-0 truncate">{badge.label}</span>
							<Pencil class="size-3 shrink-0 opacity-60" />
						</button>
					{:else}
						<span
							class={cn(
								'ms-auto min-w-0 truncate rounded-full border-2 px-2.5 py-1 text-xs font-bold whitespace-nowrap',
								badge.class,
								justApproved && 'animate-status-swap'
							)}
						>
							{badge.label}
						</span>
					{/if}
				</div>
				</div>
			{:else}
				<!-- Nothing to identify yet. The title only appears while the order is
				     still loading or failed to. -->
				<h1 class="flex-1 truncate text-center text-sm font-black tracking-tight">تفاصيل الطلب</h1>
			{/if}

			<!-- Who owns it (order assignment): beside the lock, the softer of the
			     two — a mark anyone may move. -->
			{#if order}
				<HolderLine {order} />
			{/if}

			<!-- «حجز الطلب», as a control on the bar rather than a strip across the
			     page: claiming an order is a small act most orders never need, and
			     the state of a claim is a fact about the order, like its status.
			     Free → a lock to press. Mine → «محجوز لك», pressing releases it.
			     Someone else's → their name; an admin may break it, after asking,
			     because that is written into the history and pushed to the holder. -->
			{#if order && (lockedOther || lockedMine || canLock)}
				{#if lockedOther}
					<button
						type="button"
						disabled={!canBreakLock || lockBusy}
						onclick={() => {
							if (confirm(`فك حجز ${order?.lock?.by.name ?? ''}؟ يُسجَّل باسمك ويصله إشعار.`)) void doUnlock();
						}}
						title={`محجوز لدى ${order.lock?.by.name} · ${lockAge(order.lock)}${order.lock?.note ? ` — ${order.lock.note}` : ''}\nالعنوان والهاتف مخفيان ولا يمكن تعديله أو تجهيزه حتى يفك الحجز.${canBreakLock ? '\nاضغط لفك الحجز (إدارة).' : ''}`}
						class="inline-flex h-8 max-w-44 shrink-0 items-center gap-1 rounded-full border-2 border-dashed border-slate-400/70 bg-slate-500/10 px-2.5 text-xs font-bold text-slate-700 disabled:cursor-default dark:border-slate-500/60 dark:text-slate-300"
					>
						{#if lockBusy}<Loader2 class="size-3.5 shrink-0 animate-spin" />{:else}<Lock class="size-3.5 shrink-0" />{/if}
						<span class="min-w-0 truncate">{order.lock?.by.name}</span>
					</button>
				{:else if lockedMine}
					<button
						type="button"
						disabled={lockBusy}
						onclick={doUnlock}
						title={`محجوز لك · ${lockAge(order.lock)}${order.lock?.note ? ` — ${order.lock.note}` : ''}\nلا يوافق عليه أو يجهّزه غيرك، ويُفك تلقائياً عند التجهيز. اضغط لفك الحجز.`}
						class="group inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 text-xs font-bold text-sky-800 transition-colors hover:bg-sky-500/25 dark:text-sky-300"
					>
						{#if lockBusy}<Loader2 class="size-3.5 shrink-0 animate-spin" />{:else}<Lock class="size-3.5 shrink-0 group-hover:hidden" /><LockOpen class="hidden size-3.5 shrink-0 group-hover:block" />{/if}
						<span class="hidden @md:inline">محجوز لك</span>
					</button>
				{:else}
					<Button
						variant="ghost"
						size="icon"
						class="apple-press size-9 shrink-0 rounded-full bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15 [&_svg]:size-4"
						aria-label="احجز الطلب لك"
						title="احجز الطلب لك — لا يجهّزه غيرك حتى تفك الحجز"
						disabled={lockBusy}
						onclick={doLock}
					>
						{#if lockBusy}<Loader2 class="animate-spin" />{:else}<Lock />{/if}
					</Button>
				{/if}
			{/if}

			<Button
				variant="ghost"
				size="icon"
				class="apple-press size-9 shrink-0 rounded-full bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15 [&_svg]:size-4.5"
				aria-label="مشاركة"
				onclick={shareLink}
			>
				<Share2 />
			</Button>
		</header>

		{#if loading && !order}
			<div class="text-muted-foreground flex flex-1 items-center justify-center gap-2 text-sm">
				<Loader2 class="size-4 animate-spin" />
				جاري التحميل…
			</div>
		{:else if loadError}
			<div class="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 p-6">
				<AlertTriangle class="size-12 opacity-30" />
				<p class="text-sm">{loadError}</p>
				<Button variant="outline" onclick={loadOrder}>إعادة المحاولة</Button>
			</div>
		{:else if order}
			<!-- Details. Neutral backdrop wash on the scroll area (lg+ only) — soft
			     monochrome slate radials, no colour, so the frosted panels still read
			     as glass without pulling the eye off the order. An ops screen is a
			     focus tool; the depth is subtle on purpose. -->
			<div
				class="flex-1 overflow-y-auto px-4 py-3 lg:[background-image:radial-gradient(45%_45%_at_88%_8%,rgb(148_163_184/0.12),transparent_70%),radial-gradient(48%_48%_at_8%_92%,rgb(100_116_139/0.10),transparent_70%)] [&_.row]:flex [&_.row]:items-start [&_.row]:gap-2.5 [&_.row]:py-2"
			>
				<!-- Where the order is, on one line, with the customer's WhatsApp
				     answer as a chip at its end. The answer was a full-width band of
				     its own near the bottom; it is a fact about where the order stands,
				     so it sits with the stages. See OrderProgressRail.svelte. -->
				<OrderProgressRail {order}>
					{#if noCustomerContact}
						<!-- Dropship: we never message the reseller's customer. Said, so the
						     missing confirmation does not read as something broken. -->
						<span
							class="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-bold border-elak/40 bg-elak/10 text-elak dark:border-elak-mint/40 dark:bg-elak-mint/10 dark:text-elak-mint"
							title="لا تُرسل أي رسالة إلى هذا الزبون — طلب دروبشيبنغ، والزبون يخص الموزع. يتابع الموزع حالة الطلب من حسابه."
						>
							<MessageCircleOff class="size-3.5" /> لا رسائل للزبون
						</span>
					{:else if order.customerConfirmation === 'CONFIRMED'}
						<span class="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-bold border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" title="أكد الزبون الطلب عبر واتساب">
							<CircleCheck class="animate-approve-beat size-3.5" /> أكد الزبون
						</span>
					{:else if order.customerConfirmation === 'CANCELLED'}
						<span class="animate-reject-shake inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-bold border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-400" title="ألغى الزبون الطلب عبر واتساب">
							<CircleX class="size-3.5" /> ألغى الزبون
						</span>
					{:else if order.customerConfirmation === 'NO_RESPONSE'}
						<span class="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-bold border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400" title="لم يرد الزبون على رسالة التأكيد">
							<Hourglass class="size-3.5" /> لم يرد الزبون
						</span>
					{:else if order.customerConfirmation}
						<span class="animate-wait-pulse inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-bold border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300" title="بانتظار تأكيد الزبون عبر واتساب">
							<Hourglass class="size-3.5" /> بانتظار التأكيد
						</span>
						{#if canResendConfirmation}
							<button
								type="button"
								onclick={() => { haptic(10); resendConfirmOpen = true; }}
								disabled={resendingConfirmation}
								title="إعادة إرسال رسالة التأكيد"
								class="apple-press inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-bold transition-all active:opacity-80 disabled:opacity-50 border-sky-500/40 bg-sky-500/15 text-sky-800 hover:bg-sky-500/25 dark:text-sky-200"
							>
								{#if resendingConfirmation}<Loader2 class="size-3.5 animate-spin" />{:else}<MessageSquarePlus class="size-3.5" />{/if}
								إعادة إرسال
							</button>
						{/if}
					{/if}
					{#if !noCustomerContact && canMarkConfirmed && order.customerConfirmation !== 'CONFIRMED' && order.customerConfirmation !== 'CANCELLED'}
						<button
							type="button"
							onclick={() => { haptic(10); confirmCustomerOpen = true; }}
							title="تأكيد الزبون يدوياً"
							class="apple-press inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-bold transition-all active:opacity-80 disabled:opacity-50 border-emerald-500/40 bg-emerald-600 text-white hover:bg-emerald-500"
						>
							<UserCheck class="size-3.5" /> تأكيد يدوي
						</button>
					{/if}
				</OrderProgressRail>

				<!-- The ERP invoice, right under the stages since 2026-11-17. It lived
				     after the products, so on an order with long lines the invoice — and
				     the field for pasting a hand-made one — sat below the fold, and some
				     operators never found it. Up here it is on screen however many items
				     the order has. -->
				<div class="mb-3 flex flex-wrap items-center gap-2 empty:hidden [&>*]:max-w-full">
				<!-- The pack's send to Alwaseet failed: the order stayed packed and in
				     the packing tab (lifecycle.js failStatus), and packing it again is
				     the retry. The carrier's own words, so nobody guesses. -->
				{#if order.status === 'PACKED' && order.shipment?.status === 'FAILED'}
					<div class="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/[0.06] px-3 py-2 text-sm" role="alert">
						<AlertTriangle class="mt-0.5 size-4 shrink-0 text-rose-600 dark:text-rose-400" />
						<div class="min-w-0 flex-1">
							<div class="font-bold">لم يُرسل إلى الوسيط — بقي في التجهيز</div>
							<div class="text-muted-foreground text-xs">
								{String((order.shipment.apiResponse as { error?: string } | null)?.error || 'فشل الإرسال إلى الوسيط')}
							</div>
						</div>
					</div>
				{/if}
				<!-- ERP invoice (background job) progress -->
				{#if erpStatus || canLinkInvoice}
					{#if erpStatus === 'MANUAL' || erpStatus === 'SUCCESS' || erpStatus === 'SETTLED'}
						<!-- An invoice that is simply there: nothing up here. The dock's
						     «فاتورة ERP» opens it, and the edit panel's ERP section says
						     whether it was posted and holds the link that replaces it.
						     A hand-made one went first (2026-11-17), the system's own
						     followed (2026-11-18): a green «جاهزة — فتح» row atop every
						     shipped order said nothing the dock did not. -->
					{:else if erpStatus === 'QUEUED' || erpStatus === 'PROCESSING'}
						<div class="flex items-center gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-sm text-blue-700 dark:text-blue-400">
							<Loader2 class="size-4 animate-spin" />
							<span class="font-semibold">جاري إنشاء فاتورة ERP في الخلفية…</span>
						</div>
					{:else if erpStatus === 'PARTIAL'}
						<!-- The invoice EXISTS but carries no line items. Amber, not red:
						     red reads as "nothing happened", and something did — there is a
						     live empty invoice that has to be filled or voided. No retry
						     button here on purpose: re-running creation would make a second
						     invoice, since nothing keys on the reference. -->
						<div class="flex items-center gap-2">
							<button
								type="button"
								onclick={openErpInvoice}
								class="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-sm font-semibold text-amber-700 active:opacity-90 dark:text-amber-400"
							>
								<AlertTriangle class="size-4 shrink-0" />
								<span class="min-w-0 flex-1 text-right">فاتورة أُنشئت بدون أصناف — الفاتورة فارغة</span>
								<Receipt class="size-4 shrink-0" />
							</button>
							{#if canLinkInvoice && erpUrl}
								<Button variant="outline" size="sm" class="h-8 shrink-0 text-xs" onclick={editInvoiceLink}>تعديل</Button>
							{/if}
						</div>
					{:else if erpStatus === 'UNSETTLED'}
						<!-- Invoice created and filled correctly; only the print/settle step
						     did not run, so the ERP has not marked it packed. Links to the
						     invoice edit page — the operator settles it from there. -->
						<div class="flex items-center gap-2">
							<button
								type="button"
								onclick={openErpInvoice}
								class="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-sm font-semibold text-sky-700 active:opacity-90 dark:text-sky-400"
							>
								<AlertTriangle class="size-4 shrink-0" />
								<span class="min-w-0 flex-1 text-right">الفاتورة جاهزة لكن غير مرحّلة — افتحها ورحلها</span>
								<Receipt class="size-4 shrink-0" />
							</button>
							{#if canLinkInvoice && erpUrl}
								<Button variant="outline" size="sm" class="h-8 shrink-0 text-xs" onclick={editInvoiceLink}>تعديل</Button>
							{/if}
						</div>
					{:else if erpStatus === 'FAILED'}
						<div class="flex items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-700 dark:text-rose-400">
							<span class="flex items-center gap-2 font-semibold"><AlertTriangle class="size-4" /> فشل إنشاء فاتورة ERP</span>
							<div class="flex shrink-0 gap-1.5">
								{#if canLinkInvoice}
									<Button variant="outline" size="sm" class="h-8 text-xs" onclick={editInvoiceLink}>رابط يدوي</Button>
								{/if}
								<Button variant="outline" size="sm" class="h-8 gap-1.5 text-xs" onclick={retryErp}>
									<RefreshCw class="size-3.5" /> إعادة
								</Button>
							</div>
						</div>
					{:else if erpStatus === 'CANCELLED'}
						<div class="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/40 px-3 py-1.5 text-sm text-muted-foreground">
							<Receipt class="size-4 shrink-0" />
							<span class="flex-1 font-semibold">فاتورة الـERP أُلغيت</span>
							{#if canLinkInvoice}
								<Button variant="outline" size="sm" class="h-8 text-xs" onclick={editInvoiceLink}>رابط يدوي</Button>
							{/if}
						</div>
					{/if}

					{#if invoicedCustomer}
						<div class="text-muted-foreground mt-1.5 flex items-center gap-1.5 text-xs">
							<Receipt class="size-3.5 shrink-0" />
							حساب الزبون في الـERP
							<span class="text-foreground font-bold">{invoicedCustomer}</span>
						</div>
					{/if}

					<!-- The invoice is real but sits on the wrong debtor: it went to the
					     branch instead of this reseller. Said here rather than left to
					     bookkeeping, because from the ERP side it looks like an ordinary
					     branch invoice. Two causes, and they do not have the same fix: with
					     no ref on the order nobody linked this reseller in Genelog, while a
					     ref that IS there means the link exists on our side and the ERP
					     account no longer carries that mark — telling an operator to link an
					     account they can already see linked sends them nowhere. -->
					{#if order.erpBilledToBranch}
						<div class="mt-2 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
							<AlertTriangle class="mt-0.5 size-3.5 shrink-0" />
							<span>
								{#if order.erpCustomerRef}
									سُجّلت الفاتورة على حساب الفرع لا على حساب {order.resellerName || 'الموزع'} —
									حسابه مربوط في Genelog لكن الـERP لا يعرف علامة الربط ({order.erpCustomerRef})،
									غالباً لأن حساباً آخر أخذها. أعد ربط حسابه من صفحة الموزعين في Genelog.
								{:else}
									سُجّلت الفاتورة على حساب الفرع لا على حساب {order.resellerName || 'الموزع'} —
									اربط حسابه في الـERP من صفحة الموزعين في Genelog لتذهب فواتيره القادمة إليه.
								{/if}
							</span>
						</div>
					{/if}
				{/if}
				</div>


				<!-- Column split at lg+: details, products and the conversation side by
				     side to use the horizontal room a desktop/tablet has. In RTL the
				     first grid child sits at the start (right), so details land right,
				     products next, conversation left.

				     Two columns at lg, three at xl. At 1024px a third column would
				     squeeze all three; the conversation instead spans the full width
				     under the other two until there is real room for it. Below lg the
				     grid collapses and the children stack exactly as before — phones
				     stay a single scroll column, in the same order. Carrier, ERP,
				     confirmation and the actions footer live AFTER this grid, so they
				     keep the full width. -->
				<div class="lg:grid lg:grid-cols-2 lg:items-start lg:gap-5 xl:grid-cols-3">
				<!-- Order details column (right at lg+). Frosted-glass panel on mobile and desktop. -->
				<div class="mb-4 order-surface rounded-2xl border border-border/60 bg-card/95 dark:bg-card/65 p-4 shadow-lg ring-1 ring-white/15 ring-inset dark:backdrop-blur-xl dark:backdrop-saturate-200 lg:mb-0">
				{#if order.duplicateOf}
					{@const dup = order.duplicateOf}
					{@const exactDup = dup.type === 'exact'}
					<div
						class={cn(
							'mb-2 rounded-lg border-2 px-3 py-2.5',
							exactDup
								? 'border-rose-500/60 bg-rose-500/10 text-rose-700 dark:text-rose-300'
								: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
						)}
					>
						<p class="flex items-center gap-1.5 text-sm font-bold">
							<AlertTriangle class="size-4 shrink-0" />
							{exactDup
								? 'طلب مكرر — نفس معلومات طلب سابق خلال 24 ساعة'
								: 'للزبون طلب آخر خلال اليومين الماضيين'}
						</p>
						<div class="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
							<span>الطلب السابق: {getStatusLabel(dup.status)} · <span dir="ltr">{formatDateTime(dup.createdAt)}</span></span>
							<a
								href="{base}/order/{dup.orderKey || dup.id}/"
								class={cn(
									'rounded-md border px-2 py-1 font-bold underline-offset-2 hover:underline',
									exactDup ? 'border-rose-500/50' : 'border-amber-500/50'
								)}
							>
								فتح الطلب السابق
							</a>
						</div>
					</div>
				{/if}

				<!-- A region off the list cannot ship at all: red, and one tap to
				     the edit panel, whose picker takes only the list's regions. -->
				{#if regionUnlisted}
					<div class="mb-3 rounded-lg border border-red-500/50 bg-red-500/10 p-3">
						<p class="flex items-center gap-2 text-sm font-bold text-red-700 dark:text-red-400">
							<AlertTriangle class="size-4 shrink-0" />
							{#if order.regionName}
								المنطقة «{order.regionName}» مكتوبة يدوياً وليست من قائمة الوسيط
							{:else}
								الطلب بلا منطقة من قائمة الوسيط
							{/if}
						</p>
						<p class="mt-1 text-xs leading-relaxed text-red-700/90 dark:text-red-400/90">
							لن يُرسل الطلب إلى الوسيط حتى تُختار المنطقة من القائمة.
						</p>
						<button
							type="button"
							onclick={() => { haptic(12); editOpen = true; }}
							class="mt-2 rounded-md border border-red-500/50 px-2 py-1 text-xs font-bold text-red-700 hover:bg-red-500/10 dark:text-red-400"
						>
							اختيار المنطقة
						</button>
					</div>
				{/if}

				<!-- Vague region («اخرى») — Alwaseet mis-routes these, so push the
				     operator to fix it or call the customer before sending. -->
				{#if vagueRegion}
					<div class="mb-3 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3">
						<p class="flex items-center gap-2 text-sm font-bold text-amber-700 dark:text-amber-400">
							<AlertTriangle class="size-4 shrink-0" />
							المنطقة «{order.regionName}» تسبب مشاكل مع الوسيط
						</p>
						<p class="mt-1 text-xs leading-relaxed text-amber-700/90 dark:text-amber-400/90">
							يرجى تعديلها إلى المنطقة الصحيحة أو الأقرب لها، أو التواصل مع الزبون لمعرفة منطقته.
						</p>
						<div class="mt-2 flex flex-wrap items-center gap-2 text-xs">
							<button
								type="button"
								onclick={() => { haptic(12); editOpen = true; }}
								class="rounded-md border border-amber-500/50 px-2 py-1 font-bold text-amber-700 hover:bg-amber-500/10 dark:text-amber-400"
							>
								تعديل المنطقة
							</button>
							<!-- WhatsApp only for numbers known to have it (waStatus); a
							     number without WhatsApp gets a tel: link to call instead. -->
							{#each contactNumbers as num (num)}
								{#if waStatus[num] === false}
									<a
										href="tel:{num}"
										class="flex items-center gap-1 rounded-md border border-sky-500/50 px-2 py-1 font-bold text-sky-700 hover:bg-sky-500/10 dark:text-sky-400"
									>
										<Phone class="size-3" /> اتصال <span dir="ltr">{num}</span>
									</a>
								{:else}
									<a
										href={whatsappHref(num)}
										target="_blank"
										rel="noopener"
										class="flex items-center gap-1 rounded-md border border-emerald-500/50 px-2 py-1 font-bold text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-400"
									>
										<WhatsAppIcon class="size-3" /> <span dir="ltr">{num}</span>
									</a>
								{/if}
							{/each}
						</div>
					</div>
				{/if}

				<!-- Notes are READ-ONLY now, and the card is absent when there are
				     none.
				     Writing about an order happens in its conversation: two places to
				     write meant the two drifted, and on a dropship order the note is
				     the RESELLER's sentence, so an operator adding their own beside it
				     put two different voices under one rose heading. What survives is
				     what arrives with the order — and pinning a message in the thread
				     is how the team now puts something on the card. -->
				{#if opNotes.length}
				<div class="mb-3 rounded-lg border border-rose-500/50 bg-rose-500/10 p-3">
					<div class="flex items-center justify-between gap-2">
						<div
							class={cn(
								'flex items-center gap-2 text-sm font-bold',
								opNoteText && 'text-rose-600 dark:text-rose-400'
							)}
						>
							<StickyNote class="size-4" /> ملاحظات الموظفين
						</div>
						<span class="text-muted-foreground text-[11px] font-bold">من الطلب</span>
					</div>
					{#if opNotes.length}
						<div class="mt-2 space-y-2">
							{#each opNotes as note, i (i)}
								<div class="rounded-md border border-rose-500/30 bg-rose-500/5 p-2">
									{#if note.author}
										<div class="mb-1 flex items-center justify-between gap-2">
											<span class="text-[11px] font-bold text-rose-600/80 dark:text-rose-400/80">{note.author} · {note.stamp}</span>
										</div>
									{/if}
									<div class="whitespace-pre-wrap text-sm font-semibold leading-relaxed text-rose-700 dark:text-rose-300">{note.body}</div>
								</div>
							{/each}
						</div>
					{/if}
				</div>
				{/if}

				<!-- Reminders on this order — visible to every operator, not just whoever
				     set them (a follow-up is a team question: "does this need a callback"). -->
				<div class="mb-3 rounded-lg border border-border bg-muted/30 p-3">
					<div class="flex items-center justify-between gap-2">
						<div class="flex items-center gap-2 text-sm font-bold">
							<Bell class="size-4" /> تذكير
						</div>
						<Button
							variant={orderReminders.length ? 'outline' : 'default'}
							size="sm"
							class="h-8 gap-1.5 text-xs"
							onclick={() => {
								haptic(10);
								remindComposing = !remindComposing;
							}}
						>
							<MessageSquarePlus class="size-3.5" /> {remindComposing ? 'إلغاء' : 'إضافة'}
						</Button>
					</div>
					{#if remindComposing && order}
						<div class="mt-2">
							<ReminderComposer
								submissionId={order.id}
								onCreated={(r) => {
									orderReminders = [...orderReminders, r];
									remindComposing = false;
								}}
							/>
						</div>
					{/if}
					{#if orderReminders.length}
						<ul class="mt-2 divide-y rounded-md border">
							{#each orderReminders as r (r.id)}
								<ReminderRow
									reminder={r}
									onChanged={(u) => {
										orderReminders = u
											? orderReminders
													.map((x) => (x.id === r.id ? u : x))
													.filter((x) => x.status === 'PENDING')
											: orderReminders.filter((x) => x.id !== r.id);
									}}
								/>
							{/each}
						</ul>
					{/if}
				</div>

				{#snippet phoneLine(num: string, extra: boolean)}
					<div class="row">
						<Phone class="text-primary mt-0.5 size-4 shrink-0" />
						<div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
							<span class="font-semibold" dir="ltr">
								{num}{#if extra}&nbsp;<span class="text-muted-foreground text-xs">(إضافي)</span
									>{/if}
							</span>
							<Button
								variant="outline"
								size="sm"
								class="h-7 gap-1 px-2 text-xs"
								onclick={() => doCopy(num)}
							>
								<Copy class="size-3" /> نسخ
							</Button>
							{#if noCustomerContact}
								<!-- The number stays visible: ops needs it to spot duplicates
								     and to read out to a driver, and it is printed on the parcel
								     regardless. What goes is the one-tap way to open a chat with
								     someone who is not our customer. -->
								<!-- The chip states the rule and who covers it instead; the panel
								     answers the questions that follow. Opens on hover with no
								     delay for a desk, and on tap for a phone, where hover does
								     not exist and most of this work happens. -->
								<span class="group relative inline-flex">
									<button
										type="button"
										onclick={(e) => { e.stopPropagation(); noCallOpen = !noCallOpen; }}
										aria-expanded={noCallOpen}
										class="inline-flex cursor-help items-center gap-1 rounded-md border border-elak/45 bg-elak/15 px-2 py-0.5 text-xs font-semibold text-elak dark:border-elak-mint/45 dark:bg-elak-mint/15 dark:text-elak-mint"
									>
										<MessageCircleOff class="size-3" /> لا تتصل — يتابعه الموزع
									</button>
									<!-- Anchored at the chip's inline-END so the panel grows back
									     across the row rather than off the edge. The chip is the
									     last thing in a wrapping flex line, so the free space is all
									     on that side; anchoring the other way clipped it against the
									     scroll container. -->
									<div
										class="pointer-events-none absolute top-full z-50 mt-1 hidden w-[min(20rem,72vw)] rounded-lg border border-elak/40 bg-popover p-2.5 dark:border-elak-mint/40 text-start shadow-lg group-hover:block {noCallOpen
											? '!block'
											: ''}"
										style="inset-inline-end: 0;"
										role="tooltip"
									>
										<p class="text-xs font-bold text-elak dark:text-elak-mint">
											هذا الزبون يخص الموزع
										</p>
										<p class="text-muted-foreground mt-1 text-[11px] leading-relaxed">
											لم تصله أي رسالة منّا — لا تأكيد ولا رابط تتبع — ولا يجب الاتصال به أو
											مراسلته من أرقامنا.
										</p>
										<p class="mt-1.5 text-[11px] font-semibold">
											لأي استفسار أو تعديل: {order?.resellerName || 'الموزع'}{order?.resellerPhone
												? ' · '
												: ''}<span dir="ltr">{order?.resellerPhone ?? ''}</span>
										</p>
									</div>
								</span>
							{:else if waStatus[num] === false}
								<span
									class="text-muted-foreground border-muted-foreground/30 bg-muted inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold"
									title="هذا الرقم لا يمتلك واتساب"
								>
									<MessageCircleOff class="size-3" /> لا يمتلك واتساب
								</span>
							{:else}
								<a
									href={whatsappHref(num)}
									target="_blank"
									rel="noopener"
									class="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400"
								>
									<WhatsAppIcon class="size-3" /> واتساب
								</a>
							{/if}
						</div>
					</div>
				{/snippet}

				<!--
				  A line the lock is withholding.

				  Blurred filler, not the real value blurred: the phone and the address
				  never left the server for this operator, so there is nothing behind
				  this to screenshot, zoom or read out of the DOM. The shape is right so
				  the block still looks like an order rather than a broken screen, and
				  select-none + aria-hidden keep the filler out of a copy and out of a
				  screen reader — it is decoration standing in for a fact, and reading
				  it aloud as if it were the address would be worse than silence.

				  No label beside it: the banner at the top of the screen already names
				  the holder, and repeating it on every blurred line turned three
				  withheld facts into four sentences saying the same thing.
				-->
				{#snippet lockedLine(kind: 'phone' | 'address', filler: string)}
					<div class="row">
						{#if kind === 'phone'}
							<Phone class="mt-0.5 size-4 shrink-0 text-slate-400" />
						{:else}
							<MapPin class="mt-0.5 size-4 shrink-0 text-slate-400" />
						{/if}
						<div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
							<span
								class="pointer-events-none truncate font-semibold opacity-70 blur-[5px] select-none"
								aria-hidden="true"
								dir={kind === 'phone' ? 'ltr' : undefined}
							>
								{filler}
							</span>
						</div>
					</div>
				{/snippet}

				<!-- The reseller, above their customer, because on these orders they are
				     the only person an operator may actually call. -->
				{#if noCustomerContact && (order.resellerName || order.resellerPhone)}
					<div class="row">
						<Store class="text-elak dark:text-elak-mint mt-0.5 size-4 shrink-0" />
						<div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
							<span class="font-semibold">{order.resellerName || 'موزع'}</span>
							{#if order.resellerPhone}
								<span class="text-muted-foreground text-xs" dir="ltr">{order.resellerPhone}</span>
								<a
									href={whatsappHref(order.resellerPhone)}
									target="_blank"
									rel="noopener"
									class="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400"
								>
									<WhatsAppIcon class="size-3" /> واتساب
								</a>
								<a
									href="tel:{order.resellerPhone}"
									class="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-xs font-semibold text-sky-700 dark:text-sky-400"
								>
									<Phone class="size-3" /> اتصال
								</a>
								<Button
									variant="outline"
									size="sm"
									class="h-7 gap-1 px-2 text-xs"
									onclick={() => doCopy(order?.resellerPhone ?? '')}
								>
									<Copy class="size-3" /> نسخ
								</Button>
							{:else}
								<span class="text-muted-foreground text-xs">لا يوجد رقم للموزع</span>
							{/if}
						</div>
					</div>
				{/if}

				{#if noCustomerContact && (order.packPhotoAt || canAttachPhoto)}
					<div class="row">
						<Camera class="text-elak dark:text-elak-mint mt-0.5 size-4 shrink-0" />
						<div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
							{#if packPhotoSrc && order.packPhotoAt}
								<button type="button" class="shrink-0" onclick={(e) => openViewer(e, packPhotoSrc!)}>
									<img src={packPhotoSrc} alt="صورة التجهيز" class="size-14 rounded-lg object-cover" />
								</button>
							{/if}
							<span class="text-sm">
								{order.packPhotoAt ? `صورة التجهيز · ${formatDateTime(order.packPhotoAt)}` : 'لا توجد صورة تجهيز'}
							</span>
							{#if order.packPhotoAt && photoFresh && !isAdmin && PHOTO_SENT.includes(order.status)}
								<span class="text-muted-foreground text-xs">تگدر تعيدها خلال {retakeMinutesLeft} دقيقة</span>
							{/if}
							{#if canAttachPhoto}
								<PackPhotoPicker orderId={order.id} onRemote={() => void loadOrder()} upload={uploadPackPhoto} hasPhoto={!!order.packPhotoAt} size="sm" />
							{/if}
						</div>
					</div>
				{/if}

				<!-- Who the parcel is for, first in the shipping card: the name sits with
				     the phone and the address that are theirs, not in the title bar
				     (2026-11-17). On a dropship order this is the reseller's customer —
				     the recipient — and the reseller is the row above. -->
				{#if order.customerName}
					<div class="row">
						<User class="mt-0.5 size-4 shrink-0 text-sky-500" />
						<div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
							<span class="text-base font-black">{order.customerName}</span>
							{#if noCustomerContact}
								<span class="text-muted-foreground text-xs">زبون الموزع — المستلم</span>
							{:else if tier}
								<span
									class="shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold tracking-wide whitespace-nowrap {tier.class}"
									title="عدد الطلبات المكتملة السابقة: {tier.count}"
								>
									{tier.label} · {prevOrdersLabel(tier.count)}
								</span>
							{/if}
						</div>
					</div>
				{/if}

				{#if lockHides(order, 'customerPhone')}
					{@render lockedLine('phone', LOCK_FILLER.phone)}
				{:else if order.customerPhone}
					{@render phoneLine(order.customerPhone, false)}
				{:else}
					<div class="row">
						<Phone class="text-primary mt-0.5 size-4 shrink-0" />
						<span class="font-semibold" dir="ltr">-</span>
					</div>
				{/if}

				{#if lockHides(order, 'customerPhone2')}
					<!-- lockRedacted only names fields that actually held something, so
					     an order with no second number shows no line here rather than a
					     blur over nothing. -->
					{@render lockedLine('phone', LOCK_FILLER.phone)}
				{:else if order.customerPhone2}
					{@render phoneLine(order.customerPhone2, true)}
				{/if}

				<div class="row">
					<Building2 class="mt-0.5 size-4 shrink-0 text-amber-500" />
					<!-- The city stays legible — it is a province and ships nothing. The
					     region goes under the same smudge as the address, because it is
					     the half that finds the door and reads as the address to anyone
					     scanning the line. Blurred rather than dropped so the line still
					     says a region EXISTS: an order that simply has none is a real and
					     different problem (see vagueRegion). -->
					<span class="flex min-w-0 flex-wrap items-center gap-1">
						<span>{order.cityName || '-'}</span>
						{#if lockHides(order, 'regionName')}
							<span aria-hidden="true">—</span>
							<span
								class="pointer-events-none blur-[5px] opacity-70 select-none"
								aria-hidden="true">{LOCK_FILLER.region}</span
							>
						{:else if order.regionName}
							<span>— {order.regionName}</span>
						{/if}
					</span>
				</div>

				{#if lockHides(order, 'fullAddress')}
					{@render lockedLine('address', LOCK_FILLER.address)}
				{:else if order.fullAddress}
					<div class="row">
						<MapPin class="mt-0.5 size-4 shrink-0 text-amber-500" />
						<span>{order.fullAddress}</span>
					</div>
				{/if}

				<div class="row">
					<CircleDollarSign class="mt-0.5 size-5 shrink-0 text-emerald-500" />
					<span class="text-emerald-700 dark:text-emerald-400">
						{#if priceHidden}
							<span
								class="pointer-events-none text-xl font-extrabold tabular-nums opacity-70 blur-[6px] select-none"
								aria-hidden="true">{LOCK_FILLER.price}</span
							>
						{:else}
							<span class="text-xl font-extrabold tabular-nums"
								><AnimatedNumber value={Number(order.price) || 0} format={formatPrice} duration={500} /></span
							>
						{/if}
						<span class="text-sm font-semibold">د.ع</span>
					</span>
				</div>

				<!-- Prepaid online: the price is a remainder, not the parcel's worth.
				     Said next to the price, because that is where an operator stops
				     and wonders whether the order is broken. -->
				{#if prepaidOnline > 0 && !priceHidden}
					<div class="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-sm">
						<div class="flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-400">
							<Wallet class="size-4 shrink-0" />
							مدفوع أونلاين للموزع
						</div>
						<div class="mt-1 leading-relaxed text-emerald-900/80 dark:text-emerald-200/80">
							زبون الموزع دفع له <b class="tabular-nums">{formatPrice(prepaidOnline)}</b> د.ع أونلاين.
							{#if (Number(order.price) || 0) > 0}
								المندوب يحصّل <b class="tabular-nums">{formatPrice(order.price)}</b> د.ع فقط — المبلغ صحيح.
							{:else}
								لا تحصيل عند التسليم.
							{/if}
							ثمن البضاعة يُخصم من رصيد الموزع عند التسليم.
						</div>
					</div>
				{/if}

				{#if order.discountCode}
					<div class="row">
						<Tag class="mt-0.5 size-4 shrink-0 text-amber-600" />
						<span class="font-semibold text-amber-700 dark:text-amber-400">
							{formatDiscountLabel(order.discountCode, order.discountAmount)}
						</span>
					</div>
				{/if}

				<!-- The storefront waived delivery (an offer, or a loyalty tier that
				     includes it). The price already excludes it, so this exists to stop
				     an operator "correcting" a total that looks short. -->
				{#if order.freeDelivery}
					<div class="row">
						<Truck class="mt-0.5 size-4 shrink-0 text-emerald-600" />
						<span class="font-semibold text-emerald-700 dark:text-emerald-400">
							توصيل مجاني — من المتجر
						</span>
					</div>
				{/if}

				<div class="row">
					<Package class="text-muted-foreground mt-0.5 size-4 shrink-0" />
					{#if lockHides(order, 'itemsNumber')}
						<span class="pointer-events-none opacity-70 blur-[5px] select-none" aria-hidden="true"
							>{LOCK_FILLER.pieces}</span
						>
					{:else}
						<span>{formatPieces(order.itemsNumber)}</span>
					{/if}
				</div>

				{#if isReturn}
					<!-- A return is the one shipment whose carrier status an operator
					     has to actually watch: it is money and stock coming back, and
					     it can bounce between states for days. Our own lifecycle badge
					     says "أُرسل" the whole time, so the carrier's word gets its own
					     panel here rather than a line among the details. -->
					<div class="mt-1 rounded-lg border-2 border-orange-500/60 bg-orange-500/10 p-3">
						<div class="flex flex-wrap items-center gap-2">
							<span class="text-lg leading-none">🔄</span>
							{#if isExchange}
								<span class="text-sm font-bold text-orange-600 dark:text-orange-400">
									طلب إرجاع/استبدال
								</span>
								<span class="text-muted-foreground text-[11px]">
									يُرسل إلى الوسيط كـ replacement
								</span>
							{:else}
								<span class="text-sm font-bold text-orange-600 dark:text-orange-400">
									راجع من الزبون
								</span>
								<span class="text-muted-foreground text-[11px]">
									الوسيط يُرجع الطرد إلينا{#if order.shipment?.carrierReturnAt} · تحوّل تلقائياً <span dir="ltr">{formatDateTime(order.shipment.carrierReturnAt)}</span>{/if}
								</span>
							{/if}
						</div>

						{#if isLocalOrder}
							{#if returnReceived}
								<p class="mt-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
									✔ استُلم المرتجع — لا حاجة للمتابعة{#if order.shipment?.returnReceivedAt} · <span class="text-muted-foreground text-[11px]" dir="ltr">{formatDateTime(order.shipment.returnReceivedAt)}</span>{/if}
								</p>
								<button type="button" disabled={returnBusy} onclick={() => void toggleReturnReceived()} class="text-muted-foreground mt-1 text-[11px] underline">تراجع عن الاستلام</button>
							{:else}
								<div class="mt-2 flex flex-wrap items-center gap-2">
									<span class="text-muted-foreground text-xs">حالة المرتجع:</span>
									<span class="animate-blink rounded-md border-2 border-orange-500 bg-orange-500/15 px-2.5 py-1 text-sm font-bold text-orange-600 dark:text-orange-400">لم تُستلم القطعة المرتجعة بعد</span>
								</div>
								<button type="button" disabled={returnBusy} onclick={() => { haptic(12); void toggleReturnReceived(); }} class="mt-2.5 inline-flex h-10 items-center gap-1.5 rounded-lg border-2 border-emerald-600/60 bg-emerald-500/15 px-4 text-sm font-bold text-emerald-700 transition-colors hover:bg-emerald-500/25 disabled:opacity-50 dark:text-emerald-400">
									<Check class="size-4" /> {returnBusy ? '…' : 'تم استلام الراجع'}
								</button>
								<p class="text-muted-foreground mt-1 text-[11px]">يدوي — علّمه عندما يُعيد المندوب القطعة إليك.</p>
							{/if}
						{:else}
						{#if carrierNow}
							<!-- Blinking on purpose, and only here: a return that has
							     stopped moving is invisible otherwise. Stops blinking
							     once the carrier reports it back with us — at that point
							     it is done and no longer needs chasing. -->
							<div class="mt-2 flex flex-wrap items-center gap-2">
								<span class="text-muted-foreground text-xs">حالة المندوب الآن:</span>
								<span
									class="rounded-md border-2 px-2.5 py-1 text-sm font-bold {carrierToneClass} {carrierSettled
										? ''
										: 'animate-blink'}"
								>
									{carrierNow}
								</span>
								{#if order.shipment?.alwaseetStatusAt}
									<span class="text-muted-foreground text-[11px]" dir="ltr">
										{formatDateTime(order.shipment.alwaseetStatusAt)}
									</span>
								{/if}
							</div>
							{#if order.shipment?.alwaseetIssueNotes}
								<p class="mt-1.5 text-xs font-semibold text-orange-700 dark:text-orange-300">
									ملاحظة المندوب: {order.shipment.alwaseetIssueNotes}
								</p>
							{/if}
						{:else if !returnClosed}
							<p class="text-muted-foreground mt-2 text-xs">
								لم يصل بعد أي تحديث من المندوب.
							</p>
						{/if}

						<!-- Closing the book by hand is not a workaround, it is the only
						     ending some returns get: Alwaseet archives old orders and
						     answers [] for them forever, so the carrier will never report
						     a parcel back even once it is on our shelf. -->
						{#if returnClosed}
							<p class="mt-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
								{#if order.status === 'CANCELLED' && !isExchange}
									✔ رجع الطرد إلينا — أُلغي الطلب
								{:else}
									✔ استُلم المرتجع — لا حاجة للمتابعة
								{/if}
								{#if order.shipment?.returnReceivedAt} · <span class="text-muted-foreground text-[11px]" dir="ltr">{formatDateTime(order.shipment.returnReceivedAt)}</span>{/if}
							</p>
							{#if order.shipment?.returnReceivedAt}
								<button type="button" disabled={returnBusy} onclick={() => void toggleReturnReceived()} class="text-muted-foreground mt-1 text-[11px] underline">تراجع عن الاستلام</button>
							{/if}
						{:else}
							<!-- Nobody has to press anything: confirming the parcel in the
							     Alwaseet app makes it 17 «تم الارجاع الى التاجر», and the
							     poller closes the order on that. The button is the fallback
							     for a carrier that has gone silent (it archives old orders),
							     and any operator may use it, not just an ADMIN. -->
							<p class="mt-2 text-xs">
								يُغلق تلقائياً عند تأكيد استلامه في تطبيق الوسيط
								<span class="text-muted-foreground">(«تم الارجاع الى التاجر»)</span>
								{#if isExchange}— ويُنهي المتابعة.{:else}— ويُلغى الطلب. فاتورة الـERP لا تُلغى تلقائياً.{/if}
							</p>
							<button
								type="button"
								disabled={returnBusy}
								onclick={() => { haptic(12); void toggleReturnReceived(); }}
								class="text-muted-foreground hover:text-foreground mt-1.5 inline-flex items-center gap-1 text-[11px] underline disabled:opacity-50"
							>
								<Check class="size-3" />
								{returnBusy ? '…' : 'وصلنا والوسيط لم يُحدّث؟ أغلقه يدوياً'}
							</button>
						{/if}
						{/if}

						{#if carrierEvents.length > 0}
							<!-- Every update, one by one, oldest first. The map this
							     replaced could not show a status twice, which is exactly
							     what a failed redelivery looks like. -->
							<ol class="mt-3 space-y-0 border-t border-orange-500/25 pt-2">
								{#each carrierEvents as ev, i (ev.id)}
									<li class="relative flex gap-2.5 pb-2.5 last:pb-0">
										<div class="flex flex-col items-center">
											<span
												class="mt-1 size-2 shrink-0 rounded-full {ev.carrierClass === 'ATTENTION'
													? 'bg-red-500'
													: ev.carrierClass === 'DELIVERED'
														? 'bg-emerald-500'
														: ev.carrierClass === 'RETURNING'
															? 'bg-orange-500'
															: 'bg-muted-foreground/50'}"
											></span>
											{#if i < carrierEvents.length - 1}
												<span class="bg-border w-px flex-1"></span>
											{/if}
										</div>
										<div class="min-w-0 flex-1">
											<p class="text-xs font-semibold">{ev.statusName || '—'}</p>
											<p class="text-muted-foreground text-[11px]" dir="ltr">
												{formatDateTime(ev.statusAt || ev.observedAt)}
											</p>
											{#if ev.issueNotes}
												<p class="mt-0.5 text-[11px] text-orange-700 dark:text-orange-300">
													{ev.issueNotes}
												</p>
											{/if}
										</div>
									</li>
								{/each}
							</ol>
						{/if}
					</div>
				{/if}

				{#if isStickerOrder && hasTracking}
					<!-- Preprinted-sticker order: show the physical sticker id big, so
					     an operator can match the parcel on the shelf to the order. -->
					<div class="flex items-center gap-3 rounded-xl bg-indigo-600 p-3 text-white shadow-sm dark:bg-indigo-500">
						<ScanLine class="size-8 shrink-0 text-white" />
						<div class="min-w-0">
							<div class="text-xs font-bold text-indigo-100">🏷️ ملصق مطبوع مسبقاً</div>
							<div class="text-3xl font-extrabold tabular-nums leading-tight text-white" dir="ltr">
								{order?.shipment?.stickerLabelId || order?.shipment?.trackingNumber}
							</div>
						</div>
					</div>
				{/if}

					{#if order?.preStickerId && !(isStickerOrder && hasTracking)}
						<!-- Preprinted sticker linked at order creation, before the carrier
						     send. Show it so the operator can confirm the id was captured. -->
						<div class="flex items-center gap-3 rounded-xl border-2 border-dashed border-indigo-400/60 bg-indigo-500/10 p-3">
							<ScanLine class="size-7 shrink-0 text-indigo-600 dark:text-indigo-400" />
							<div class="min-w-0">
								<div class="text-xs font-bold text-indigo-700 dark:text-indigo-300">🏷️ ملصق محجوز مسبقاً</div>
								<div class="text-2xl font-extrabold tabular-nums leading-tight text-indigo-800 dark:text-indigo-200" dir="ltr">
									{order.preStickerId}
								</div>
							</div>
						</div>
					{/if}

					{#if isLocalOrder}
						<!-- Own-driver delivery. No carrier API, so the operator IS the
						     tracking system: the card leads with where the parcel is, then
						     the one move that follows from it. -->
						<div class="bg-card overflow-hidden rounded-2xl border shadow-xs">
							<!-- Who has it, where it is, and the three ways to reach them.
							     The name sits beside the buttons, so a WhatsApp icon here
							     cannot be mistaken for another driver's. -->
							<div class="flex items-center gap-2.5 p-3">
								{#if driverAvatarBroken}
									<div class="flex size-10 shrink-0 items-center justify-center rounded-full bg-cyan-600 text-base text-white dark:bg-cyan-500">
										🏍️
									</div>
								{:else}
									<img
										src={driverAvatar(order.shipment?.localDriverName, order.shipment?.localDriverId)}
										alt=""
										class="bg-muted size-10 shrink-0 rounded-full ring-2 ring-cyan-500/30"
										onerror={() => (driverAvatarBroken = true)}
									/>
								{/if}
								<div class="min-w-0 flex-1">
									<div class="text-muted-foreground text-[10px] font-bold">مندوب محلي</div>
									<div class="truncate text-sm font-black">
										{order.shipment?.localDriverName || 'مندوب'}
									</div>
								</div>
								{#if order.shipment?.localDriverPhone}
									<div class="flex shrink-0 items-center gap-1">
										<a
											href={whatsappHref(order.shipment.localDriverPhone)}
											target="_blank"
											rel="noopener"
											class="apple-press flex size-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400"
											aria-label="واتساب {order.shipment?.localDriverName || 'المندوب'}"
											title="واتساب {order.shipment?.localDriverName || 'المندوب'}"
										>
											<WhatsAppIcon class="size-4" />
										</a>
										<a
											href="tel:{order.shipment.localDriverPhone}"
											class="apple-press flex size-8 items-center justify-center rounded-lg bg-cyan-500/10 text-cyan-700 hover:bg-cyan-500/20 dark:text-cyan-300"
											aria-label="اتصال بالمندوب"
											title="اتصال"
										>
											<Phone class="size-3.5" />
										</a>
										<button
											type="button"
											class="apple-press flex size-8 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-400"
											disabled={paging}
											onclick={() => void pageDriver()}
											aria-label="استدعاء المندوب"
											title="استدعاء"
										>
											<BellRing class="size-3.5 {paging ? 'animate-pulse' : ''}" />
										</button>
									</div>
								{/if}
							</div>

							<!-- Where the parcel is, with the corrections and the customer's
							     page tucked at the end of the same line. -->
							<div class="flex items-center gap-1.5 px-3 pb-2.5">
								<span class="min-w-0 truncate rounded-full px-2 py-0.5 text-[11px] font-black ring-1 ring-inset {localFlow.tone}">
									{localStageName || 'لم تُحدَّد الحالة'}
								</span>
								{#if order.shipment?.alwaseetStatusAt}
									<span class="text-muted-foreground shrink-0 text-[10px] font-bold">
										{formatStockRelative(order.shipment.alwaseetStatusAt)}
									</span>
								{/if}
								<span class="flex-1"></span>
								<button
									type="button"
									class="text-muted-foreground hover:text-foreground flex shrink-0 items-center gap-0.5 rounded-md px-1 py-0.5 text-[11px] font-bold"
									aria-expanded={localMoreOpen}
									onclick={() => (localMoreOpen = !localMoreOpen)}
								>
									تغيير
									<ChevronDown class="size-3 transition-transform duration-200 {localMoreOpen ? 'rotate-180' : ''}" />
								</button>
								{#if order.shipment?.trackingToken}
									<button
										type="button"
										class="text-muted-foreground hover:text-foreground grid size-6 shrink-0 place-items-center rounded-md"
										onclick={openTracking}
										aria-label="صفحة تتبع الزبون"
										title="صفحة تتبع الزبون"
									>
										<LinkIcon class="size-3.5" />
									</button>
								{/if}
							</div>
							{#if localMoreOpen}
								<div class="grid grid-cols-2 gap-1.5 px-3 pb-3">
									{#each localOtherStages as st (st.key)}
										<Button
											size="sm"
											variant="outline"
											class="h-8 text-[11px] font-bold"
											disabled={localBusy}
											onclick={() => void doLocalStatus(st.key)}
										>
											{st.label}
										</Button>
									{/each}
								</div>
							{/if}

							<!-- The one move that follows from the stage above -->
							{#if localFlow.next}
								<div class="px-3 pb-3">
									<Button
										class="h-10 w-full bg-cyan-600 text-sm font-black text-white hover:bg-cyan-700"
										disabled={localBusy}
										onclick={() => void doLocalStatus(localFlow.next!.key)}
									>
										{localBusy ? '…' : localFlow.next.label}
									</Button>
								</div>
							{/if}

							<!-- The money on THIS parcel, as one line: what comes back to us,
							     and how — what they collect less what they keep. -->
							<div class="flex items-center justify-between gap-2 border-t px-3 py-2.5">
								<div class="min-w-0">
									<div class="flex items-baseline gap-1.5">
										<span class="text-muted-foreground text-[11px] font-bold">يرجع لنا</span>
										<span class="text-sm font-black tabular-nums text-cyan-700 dark:text-cyan-300">{formatPrice(localNet)} <span class="text-[10px] font-bold">د.ع</span></span>
									</div>
									<div class="text-muted-foreground text-[10px] font-semibold tabular-nums">
										يحصّل {formatPrice(order.price)} · أجوره {formatPrice(localFee)}
									</div>
								</div>
								{#if canSettleOrder}
									<button
										type="button"
										class="apple-press shrink-0 rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-cyan-700 dark:bg-cyan-500"
										disabled={settling}
										title={driverOwed === null ? 'استلام مبلغ هذا الطلب' : `بذمة المندوب كاملاً: ${formatPrice(driverOwed)} د.ع`}
										onclick={() => {
											haptic(12);
											settleConfirmOpen = true;
										}}
									>
										{settling ? '…' : 'تسوية'}
									</button>
								{:else if orderSettled}
									<span class="shrink-0 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">تمت التسوية ✓</span>
								{/if}
							</div>
						</div>
					{/if}

				{#if hasTracking}
					{@const trackToken = order.shipment?.trackingToken?.slice(0, 13) ?? ''}
					{@const trackUrl = trackToken ? `${PUBLIC_ORDER_ORIGIN}/track/${trackToken}` : ''}
					<div class="row">
						<LinkIcon class="text-muted-foreground mt-0.5 size-4 shrink-0" />
						<div class="flex flex-wrap items-center gap-2">
							<button
								type="button"
								class="font-mono font-semibold underline-offset-2 hover:underline disabled:no-underline"
								onclick={openTracking}
								disabled={!trackToken}
								title="فتح صفحة تتبع الزبون"
							>
								{order?.shipment?.trackingNumber}
							</button>
							{#if trackToken}
								<Button
									variant="outline"
									size="sm"
									class="h-7 gap-1 px-2 text-xs"
									onclick={openTracking}
								>
									<LinkIcon class="size-3" /> تتبع
								</Button>
								<Button
									variant="outline"
									size="sm"
									class="h-7 gap-1 px-2 text-xs"
									onclick={() => doCopy(trackUrl)}
									title={trackUrl}
								>
									<Copy class="size-3" /> نسخ رابط الزبون
								</Button>
							{/if}
							{#if isAdmin}
								<Button
									variant="outline"
									size="sm"
									class="h-7 gap-1 px-2 text-xs {order.shipment?.trackingStatusOverride ? 'border-violet-500/60 text-violet-700 dark:text-violet-300' : ''}"
									onclick={openTrackOverride}
									title={order.shipment?.trackingStatusOverride ? `حالة يدوية: ${order.shipment.trackingStatusOverride}` : 'تعديل حالة التتبع'}
								>
									<Pencil class="size-3" /> تعديل
								</Button>
							{/if}
						</div>
					</div>
				{/if}

				{#if displayNotes(order.notes)}
					<div class="row">
						<FileText class="mt-1 size-5 shrink-0 text-amber-600 dark:text-amber-400" />
						<div class="flex-1 rounded-lg border-2 border-amber-500/50 bg-amber-500/10 px-3 py-2">
							<p class="mb-0.5 text-xs font-bold text-amber-700 dark:text-amber-400">ملاحظة الزبون</p>
							<p class="whitespace-pre-wrap text-lg font-bold leading-snug text-amber-900 dark:text-amber-200">
								{displayNotes(order.notes)}
							</p>
						</div>
					</div>
				{/if}

				</div>
				<!-- end order details column -->

				<!-- Products column (left at lg+). Frosted-glass panel on mobile and desktop. -->
				<div class="order-surface rounded-2xl border border-border/60 bg-card/95 dark:bg-card/65 p-4 shadow-lg ring-1 ring-white/15 ring-inset dark:backdrop-blur-xl dark:backdrop-saturate-200">
				{#if order.items && order.items.length > 0}
					<div class="flex items-center justify-between gap-2">
						<div class="flex items-center gap-2 text-sm font-bold">
							<Box class="size-4" /> المنتجات ({order.items.length})
							{#if linesPinned}<Pin class="size-3 text-muted-foreground" aria-label="التفاصيل مثبّتة" />{/if}
						</div>
						{#if !itemsHidden}
						<button
							type="button"
							onclick={() => loadStock(true)}
							disabled={stockLoading}
							title={stockAuto ? 'إعادة قراءة الكميات من الـ ERP' : 'هذا طلب سابق — لم يتم فحص المخزون تلقائياً'}
							class={cn(
								'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold active:opacity-70 disabled:opacity-50',
								// A past order has NOT been checked, so the button is the only way to
								// see stock — make it read as an invitation, not a refresh.
								!stockAuto && !stockCheckedAt
									? 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400'
									: 'text-muted-foreground'
							)}
						>
							{#if stockLoading}
								<Loader2 class="size-3.5 animate-spin" /> جاري التحقق من المخزون…
							{:else}
								<Warehouse class="size-3.5" /> تحقق من المخزون
							{/if}
						</button>
						{/if}
					</div>

					{#if stockError}
						<div class="mt-2 flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-400">
							<AlertTriangle class="size-3.5 shrink-0" />
							<span class="min-w-0 flex-1">تعذر قراءة المخزون من الـ ERP — {stockError}</span>
						</div>
					{/if}

					<!-- Past orders skip the automatic check, so say so where it is actually
					     readable — a title tooltip never appears on the phones ops runs on. -->
					{#if !stockAuto && !stockCheckedAt && !stockLoading && !itemsHidden}
						<div class="text-muted-foreground mt-2 text-[11px]">
							طلب سابق — لم يتم فحص المخزون تلقائياً
						</div>
					{/if}

					{#if (stockScheduled || stockLoading) && !stockSuggestion}
						<div aria-hidden="true" class="mt-2 flex min-h-9 flex-wrap items-center gap-3 border-t border-border/60 pt-2">
							<span class="h-2 w-24 rounded-sm bg-muted-foreground/15"></span>
							<span class="h-2 w-20 rounded-sm bg-muted-foreground/10"></span>
						</div>
					{/if}

					{#if stockSuggestion}
						{#if stockSuggestion.suggested}
							<div class="mt-2 border-t border-border/60 pt-2 text-xs">
								<div class="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1">
									<span class="text-muted-foreground">شحن الطلب كاملاً من</span>
									{#each sortByBranch(stockSuggestion.coveredBy, (n) => n) as name, i (name)}
										{@const branch = branchStyle(name)}
										<span class="inline-flex items-center gap-1.5 whitespace-nowrap">
											{#if i > 0}<span class="me-1 text-muted-foreground">أو</span>{/if}
											<span aria-hidden="true" class="h-1 w-3 rounded-sm {branch.dash}"></span>
											<span class="font-semibold">{branch.label}</span>
										</span>
									{/each}
								</div>
								{#if stockSuggestion.partial}
									<div class="mt-1 flex items-center gap-1 text-amber-700 dark:text-amber-400">
										<AlertTriangle class="size-3 shrink-0" />
										عدا {stockSuggestion.unknown.join('، ')} — غير موجود في الـ ERP
									</div>
								{/if}
							</div>
						{:else if stockSuggestion.perBranch.length}
							<div class="mt-2 border-t border-border/60 pt-2 text-xs text-foreground">
								<div class="flex items-center gap-1.5 font-bold">
									<AlertTriangle class="size-3.5 shrink-0" />
									الطلب يحتاج إلى مناقلة مخزنية
								</div>
								<div class="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
									{#each sortByBranch(stockSuggestion.perBranch, (b) => b.name) as b (b.name)}
										<span class="inline-flex items-center gap-1.5">
											<span aria-hidden="true" class="h-1 w-3 rounded-sm {branchStyle(b.name).dash}"></span>
											{branchStyle(b.name).label} <bdi class="font-semibold tabular-nums">{b.covers}/{b.of}</bdi>
										</span>
									{/each}
								</div>
							</div>
						{/if}
					{/if}

					<ul class="mt-2 space-y-3">
						{#each order.items as item, i (i)}
							{#if item.redacted}
								<!-- A line withheld by a foreign lock: one blurred row per real
								     line, drawn over filler — nothing real reached the browser. -->
								<li class="bg-muted/40 ring-border/60 rounded-md p-2 text-sm ring-1">
									<div class="flex items-center gap-3">
										<div class="bg-muted flex size-14 shrink-0 items-center justify-center rounded-md">
											<Lock class="size-5 text-slate-400" />
										</div>
										<div
											class="pointer-events-none min-w-0 flex-1 opacity-70 blur-[5px] select-none"
											aria-hidden="true"
										>
											<div class="font-semibold">{LOCK_FILLER.itemName}</div>
											<div class="text-muted-foreground text-xs">{LOCK_FILLER.itemSku}</div>
										</div>
										<div
											class="pointer-events-none shrink-0 text-right opacity-70 blur-[5px] select-none"
											aria-hidden="true"
										>
											<div class="text-base font-extrabold tabular-nums leading-none">×0</div>
											<div class="mt-1 text-sm font-bold tabular-nums whitespace-nowrap">
												{LOCK_FILLER.price} د.ع
											</div>
										</div>
									</div>
								</li>
							{:else}
							{@const unit = Number(item.unitPrice) || 0}
							{@const qty = Number(item.quantity) || 1}
							{@const lineTotal = unit * qty}
							{@const free = !item.isComponent && unit === 0}
							{@const imgSrc = resolveImage(item.imageUrl)}
							{@const st = item.sku ? stock[item.sku] : undefined}
							<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_noninteractive_element_interactions -->
							<li
								class="bg-muted/40 ring-border/60 cursor-pointer rounded-md p-2 text-sm ring-1"
								class:reveal-numbers={animateDetails}
								onclick={toggleLinePin}
								onpointerenter={(e) => e.pointerType === 'mouse' && linesShow(true)}
								onpointerleave={(e) => e.pointerType === 'mouse' && linesHideSoon()}
							>
								<div class="flex items-center gap-3">
									<div class="bg-muted flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-md">
										{#if imgSrc}
											<button
												type="button"
												class="size-full cursor-zoom-in rounded-md focus-visible:ring-2 focus-visible:ring-inset"
												aria-label={`تكبير صورة ${item.name || item.sku || 'المنتج'}`}
												onclick={(e) => {
													e.stopPropagation();
													openViewer(e, imgSrc);
												}}
											>
												<img src={imgSrc} alt="" loading="lazy" decoding="async" class="size-full object-cover" />
											</button>
										{:else}
											<Package class="text-muted-foreground size-6" />
										{/if}
									</div>
									<div class="min-w-0 flex-1">
										<div class="flex items-center gap-1">
											<button
												type="button"
												class="rounded-sm text-start font-semibold focus-visible:ring-2"
												aria-pressed={linesPinned}
												aria-expanded={linesOpen}
												title={linesPinned ? 'إلغاء تثبيت تفاصيل المنتجات' : 'تثبيت تفاصيل المنتجات'}
												onfocus={(e) => { if (e.currentTarget.matches(':focus-visible')) linesShow(false); }}
												onblur={linesHideSoon}
											>{item.name || item.sku || '-'}</button>
											{#if free}
												<Gift class="size-3.5 text-emerald-500" />
											{/if}
										</div>
										{#if item.sku && item.sku !== item.name}
											<div class="text-muted-foreground text-xs">{item.sku}</div>
										{/if}
									</div>
									<!-- The line total is the number the operator reconciles against the
									     order total, so it carries the weight; the unit price unfolds under
									     it with the line (hover, or a tap), and only when the quantity
									     makes the two differ. -->
									<div class="shrink-0 text-right">
										<div class="text-base font-extrabold tabular-nums leading-none">×{qty}</div>
										<div class="mt-1 text-sm font-bold tabular-nums whitespace-nowrap">
											<AnimatedNumber value={lineTotal} format={formatPrice} duration={500} /> د.ع
										</div>
										{#if qty > 1 && linesOpen}
											<div class="stock-number text-muted-foreground text-[11px] tabular-nums whitespace-nowrap">
												{formatPrice(unit)} × {qty}
											</div>
										{/if}
									</div>
								</div>

								<!-- Live per-warehouse stock from the ERP. Absent while loading, and
								     absent entirely for a line with no SKU — nothing to look up. -->
								{#if item.sku}
									{#if st?.found}
										<div class="mt-1.5 ms-[4.25rem] flex flex-wrap items-center gap-1.5">
											<!-- Folded to coloured bars until hovered or tapped; see
											     StockPills. branch.qty is already sellable (showroom/demo
											     units subtracted); the unsellable count rides in the pill. -->
											<StockPills
												branches={sortByBranch(st.branches ?? [], (b) => b.name)}
												open={linesOpen}
											/>
											<!-- No running total: the per-branch numbers ARE the answer. Only a
											     shortfall earns a chip, because that one changes what the
											     operator does next. -->
											{#if !st.enough}
												<span
													class="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-bold text-rose-700 dark:text-rose-400"
												>
													<AlertTriangle class="size-3" />
													مطلوب {st.needed} — متوفر <span class="font-mono">{st.total}</span>
												</span>
											{/if}
											<!-- Flag ONLY a genuinely different ERP code (recycled-SKU risk):
											     the operator should eyeball the name. A cosmetic difference
											     (case/whitespace, e.g. STAND↔stand) is not flagged. -->
											{#if st.approx}
												<span
													class="inline-flex items-center gap-1 rounded-md border border-amber-500/40 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400"
													title={st.erpName ?? ''}
												>
													مطابقة تقريبية: {st.erpName}
												</span>
											{/if}
										</div>
									{:else if st}
										<div class="text-muted-foreground mt-1.5 ms-[4.25rem] flex items-center gap-1.5 text-[11px]">
											<AlertTriangle class="size-3 shrink-0 text-amber-500" />
											{st.error ?? 'لا توجد بيانات مخزون'}
										</div>
									{:else if stockScheduled || stockLoading}
										<div class="mt-1.5 ms-[4.25rem] flex items-center">
											<StockPills loading />
										</div>
									{/if}
								{/if}
							</li>
							{/if}
						{/each}
						</ul>

					<!-- The lines' own arithmetic, closed off against the order total.
					     Each line in a box of its own (2026-11-17): label and figure sit
					     at opposite ends of a wide card, and without the box the eye
					     could pair a label with the figure of the line below it. -->
					<div class="mt-2 space-y-1.5 border-t pt-2">
						<div class="flex items-center justify-between gap-2 text-sm rounded-lg bg-secondary/55 px-2.5 py-1.5 ring-1 ring-border/40 ring-inset dark:bg-white/[0.04]">
							<span class="font-semibold text-muted-foreground">
								{splitLedger ? 'مجموع المنتجات (جملة)' : onAccount ? 'على حساب الموزع — شهري' : 'مجموع المنتجات'}
							</span>
							<span class="font-extrabold tabular-nums">
								{#if itemsHidden}
									<span class="pointer-events-none opacity-70 blur-[5px] select-none" aria-hidden="true"
										>{LOCK_FILLER.price}</span
									>
								{:else}
									<AnimatedNumber value={itemsSubtotal} format={formatPrice} duration={500} />
								{/if} د.ع
							</span>
						</div>
						{#if discountSaved > 0 && !splitLedger && !onAccount}
							<div class="flex items-center justify-between gap-2 text-xs rounded-lg bg-secondary/55 px-2.5 py-1.5 ring-1 ring-border/40 ring-inset dark:bg-white/[0.04]">
								<span class="flex min-w-0 items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
									<Tag class="size-3 shrink-0" />
									<span class="truncate">{formatDiscountLabel(order.discountCode, null) || 'خصم'}</span>
								</span>
								<span class="font-bold tabular-nums text-amber-700 dark:text-amber-400">
									−<AnimatedNumber value={discountSaved} format={formatPrice} duration={500} /> د.ع
								</span>
							</div>
						{/if}
						<!-- Prepaid: the driver collects nothing. Said plainly, because the
						     alternative is a total of 0 that reads as a missing price and
						     invites an operator to type one in. -->
						{#if priceHidden}
							<!-- Nothing between the subtotal and the total: every line here is
							     the order total minus something, and the total is withheld.
							     Computing one against a missing price would print a
							     delivery figure that is simply the subtotal negated. -->
						{:else if noCollection}
							<div class="flex items-center justify-between gap-2 text-xs rounded-lg bg-secondary/55 px-2.5 py-1.5 ring-1 ring-border/40 ring-inset dark:bg-white/[0.04]">
								<span class="flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
									<Wallet class="size-3 shrink-0" />
									مدفوع مسبقاً — لا تحصيل عند التسليم
								</span>
							</div>
						{:else if prepaidOnline > 0}
							<div class="flex items-center justify-between gap-2 text-xs rounded-lg bg-secondary/55 px-2.5 py-1.5 ring-1 ring-border/40 ring-inset dark:bg-white/[0.04]">
								<span class="flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
									<Wallet class="size-3 shrink-0" />
									دفعه زبون الموزع أونلاين
								</span>
								<span class="font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
									{formatPrice(prepaidOnline)} د.ع
								</span>
							</div>
						{:else if itemsResidual !== 0 && !splitLedger && !onAccount}
							<div class="flex items-center justify-between gap-2 text-xs rounded-lg bg-secondary/55 px-2.5 py-1.5 ring-1 ring-border/40 ring-inset dark:bg-white/[0.04]">
								<span class="text-muted-foreground font-medium">
									{itemsResidual > 0 ? 'توصيل / فرق' : 'فرق'}
								</span>
								<span class="text-muted-foreground font-bold tabular-nums">
									{itemsResidual > 0 ? '+' : '−'}<AnimatedNumber
										value={Math.abs(itemsResidual)}
										format={formatPrice}
										duration={500}
									/> د.ع
								</span>
							</div>
						{/if}
						<!-- The storefront waived delivery: the total is short on purpose, and
						     this is the line where that would otherwise look like an error. -->
						{#if order.freeDelivery}
							<div class="flex items-center justify-between gap-2 text-xs rounded-lg bg-secondary/55 px-2.5 py-1.5 ring-1 ring-border/40 ring-inset dark:bg-white/[0.04]">
								<span class="flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
									<Truck class="size-3 shrink-0" />
									توصيل مجاني — من المتجر
								</span>
								<span class="font-bold tabular-nums text-emerald-700 dark:text-emerald-400">0 د.ع</span>
							</div>
						{/if}
						<div class="flex items-center justify-between gap-2 rounded-lg bg-emerald-500/10 px-2.5 py-2 text-sm ring-1 ring-emerald-500/25 ring-inset">
							<span class="font-semibold text-muted-foreground">
								{splitLedger ? 'يُحصّل من زبون الموزع' : onAccount ? 'يُحصّل: التوصيل فقط' : 'المجموع الكلي'}
							</span>
							<span class="font-black tabular-nums text-emerald-700 dark:text-emerald-400">
								{#if priceHidden}
									<span class="pointer-events-none opacity-70 blur-[5px] select-none" aria-hidden="true"
										>{LOCK_FILLER.price}</span
									>
								{:else}
									<AnimatedNumber
										value={Number(order.price) || 0}
										format={formatPrice}
										duration={500}
									/>
								{/if} د.ع
							</span>
						</div>
						<!-- Said once, here, so nobody spends a minute trying to make the two
						     numbers meet. -->
						{#if onAccount}
							<p class="text-muted-foreground pt-0.5 text-[11px] leading-snug">
								البضاعة على حساب {order.erpCustomerName || 'الموزع'} في الـERP وتُسدّد شهرياً — المندوب يحصّل أجرة التوصيل فقط.
							</p>
						{:else if splitLedger}
							<p class="text-muted-foreground pt-0.5 text-[11px] leading-snug">
								سعر الجملة هو ما يُحاسب عليه الموزع (فاتورة الـERP)، والمبلغ المُحصّل هو سعر الموزع لزبونه — الفرق ربح الموزع، لا توصيل.
							</p>
						{/if}
						<!-- The ERP invoice disagrees with these lines (GET /:id/erp-check):
						     changed by hand in the ERP, or a line never reached it. The two
						     figures, then the lines that differ — enough to fix it there. -->
						{#if erpCheck?.state === 'MISMATCH' && erpCheck.invoice}
							<div class="rounded-lg border border-rose-500/40 bg-rose-500/[0.06] px-2.5 py-2 text-xs" role="alert">
								<div class="flex items-center justify-between gap-2">
									<span class="flex min-w-0 items-center gap-1.5 font-bold text-rose-700 dark:text-rose-300">
										<AlertTriangle class="size-3.5 shrink-0" />
										<span class="truncate">فاتورة الـERP لا تطابق الطلب</span>
									</span>
									{#if erpCheck.invoice.url}
										<a
											href={erpCheck.invoice.url}
											target="_blank"
											rel="noopener noreferrer"
											class="shrink-0 font-semibold text-rose-700 underline underline-offset-2 dark:text-rose-300"
										>
											افتح الفاتورة
										</a>
									{/if}
								</div>
								<dl class="mt-1.5 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 tabular-nums">
									<dt class="text-muted-foreground">فاتورة الـERP {erpCheck.invoice.serial ?? ''}</dt>
									<dd class="text-end font-bold">{formatPrice(erpCheck.invoice.total)} د.ع</dd>
									<dt class="text-muted-foreground">الطلب (المنتجات − الخصم)</dt>
									<dd class="text-end font-bold">{formatPrice(erpCheck.expected ?? 0)} د.ع</dd>
								</dl>
								{#if erpCheck.diffs?.length}
									<ul class="mt-1.5 space-y-0.5 border-t border-rose-500/20 pt-1.5">
										{#each erpCheck.diffs as d (d.sku + d.name)}
											<li class="flex items-baseline justify-between gap-2">
												<span class="min-w-0 truncate font-semibold" dir="ltr">{d.sku || d.name}</span>
												<span class="text-muted-foreground shrink-0 tabular-nums">
													الطلب {erpSide(d.order)} · الفاتورة {erpSide(d.erp)}
												</span>
											</li>
										{/each}
									</ul>
								{/if}
							</div>
						{/if}
					</div>

				{:else}
					<!-- No lines: say so, instead of an empty card between the details
					     and the chat. An order like this still ships (packing offers
					     «إرسال بدون منتجات»), but it has nothing to invoice or reconcile
					     against, so adding them is the one useful move. -->
					<div class="flex h-full min-h-40 flex-col items-center justify-center gap-2 py-4 text-center">
						<div class="bg-muted text-muted-foreground grid size-11 place-items-center rounded-2xl">
							<PackageOpen class="size-5" />
						</div>
						<div>
							<p class="text-sm font-bold">لا منتجات في هذا الطلب</p>
							<p class="text-muted-foreground mt-0.5 text-xs leading-relaxed">
								لا أصناف للمخزون ولا لفاتورة الـERP.
							</p>
						</div>
						{#if auth.user?.role !== 'VIEWER' && !lockedOther}
							<Button
								variant="outline"
								size="sm"
								class="apple-press mt-1 h-8 gap-1.5 rounded-lg text-xs font-bold"
								onclick={() => { haptic(12); editOpen = true; }}
							>
								<Plus class="size-3.5" /> إضافة منتجات
							</Button>
						{/if}
					</div>
				{/if}
				</div>
				<!-- end products column -->
				<!-- The order's conversation as the third column. It was below the
				     actions footer, then below the split — both left it off the
				     screen until you scrolled for it, and a thread nobody sees is a
				     thread nobody writes in. Beside the products it is simply there
				     when the order opens. It is taller here than it was stacked,
				     because a column has the height to spend. -->
				{#if order?.id}
					<div class="lg:col-span-2 xl:col-span-1">
						<OrderThread
							submissionId={order.id}
							heightClass="max-h-44 xl:max-h-[30rem]"
							onPointInvoice={canLinkInvoice && !lockedOther ? pointAtInvoice : undefined}
						/>
					</div>
				{/if}
				</div>
				<!-- end column split -->

				<!-- What this customer ordered before. Collapsed: the summary line is
				     the decision ("2 returned"), the orders are the detail. -->
				{#if custHistory?.summary && custHistory.summary.total > 0}
					{@const s = custHistory.summary}
					{@const risky = s.returned + s.cancelled + s.failed}
					<Separator class="my-3" />
					<button
						type="button"
						onclick={() => { haptic(8); historyOpen = !historyOpen; }}
						class="flex w-full items-center gap-2 text-sm font-bold"
					>
						<UserCheck class="size-4 shrink-0" />
						<span class="flex-1 text-right">طلبات الزبون السابقة ({s.total})</span>
						<ChevronRight
							class={cn('size-4 shrink-0 transition-transform', historyOpen && '-rotate-90')}
						/>
					</button>

					<div class="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
						{#if s.completed > 0}
							<span class="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-400">
								{s.completed} مكتمل
							</span>
						{/if}
						{#if s.returned > 0}
							<span class="rounded-md border border-rose-500/40 bg-rose-500/10 px-1.5 py-0.5 font-bold text-rose-700 dark:text-rose-400">
								{s.returned} راجع
							</span>
						{/if}
						{#if s.cancelled > 0}
							<span class="rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-semibold text-amber-700 dark:text-amber-400">
								{s.cancelled} ملغى
							</span>
						{/if}
						{#if s.failed > 0}
							<span class="text-muted-foreground border-muted-foreground/30 rounded-md border px-1.5 py-0.5 font-semibold">
								{s.failed} فاشل
							</span>
						{/if}
						{#if s.totalSpent > 0}
							<span class="text-muted-foreground">
								· اشترى بـ <AnimatedNumber value={Number(s.totalSpent) || 0} format={formatPrice} /> د.ع
							</span>
						{/if}
					</div>

					<!-- A history of refusals is the thing worth interrupting for, since
					     every one of those was a package paid to ship both ways. -->
					{#if risky > 0 && risky >= s.completed}
						<div class="mt-2 flex items-center gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400">
							<AlertTriangle class="size-3.5 shrink-0" />
							زبون أغلب طلباته لم تكتمل — راجع قبل الإرسال
						</div>
					{/if}

					{#if historyOpen}
						<ul class="mt-2 space-y-2">
							{#each custHistory.orders as h (h.id)}
								{@const hb = statusBadgeProps(h.status)}
								<li class="bg-muted/40 rounded-md p-2 text-xs">
									<div class="flex items-center gap-2">
										<a
											href="{base}/order/{orderSlug(h)}/"
											class="font-mono font-semibold hover:underline"
										>
											{orderLabel(h)}
										</a>
										<span class="rounded-full border px-1.5 py-0.5 text-[10px] font-bold {hb.class}">
											{hb.label}
										</span>
										{#if h.shipmentStatus === 'RETURNED'}
											<span class="rounded-full border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-400">
												راجع
											</span>
										{/if}
										<span class="text-muted-foreground ms-auto whitespace-nowrap">
											{formatCheckedAt(h.createdAt)}
										</span>
									</div>
									<div class="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2">
										<span class="font-semibold">{formatPrice(h.price)} د.ع</span>
										{#if h.cityName}<span>· {h.cityName}</span>{/if}
									</div>
									{#if h.items.length}
										<div class="text-muted-foreground mt-1">
											{h.items.map((it) => `${it.name} ×${it.quantity}`).join('، ')}
										</div>
									{/if}
								</li>
							{/each}
							{#if custHistory.summary.total > custHistory.orders.length}
								<li class="text-muted-foreground text-center text-[11px]">
									و {custHistory.summary.total - custHistory.orders.length} طلب أقدم
								</li>
							{/if}
						</ul>
					{/if}
				{/if}

				<!-- History / Audit Trail. Collapsed by default (2026-11-17): it is read
				     when something needs explaining, not on every order, and open it
				     was the longest thing on the page. -->
				{#if order.history && order.history.length > 0}
					<Separator class="my-3" />
					<button
						type="button"
						bind:this={auditToggleEl}
						onclick={toggleAudit}
						aria-expanded={auditOpen}
						class={cn(
							'-mx-2 flex w-[calc(100%+1rem)] scroll-mt-24 items-center gap-2 rounded-xl px-2 py-1.5 text-sm font-bold transition-[background-color,transform] duration-150 hover:bg-muted/70 active:scale-[0.98] active:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
							auditOpen && 'bg-muted/50'
						)}
					>
						<History class="size-4" /> سجل الطلب
						<span class="text-muted-foreground text-xs font-semibold tabular-nums">({order.history.length})</span>
						<ChevronRight class={cn('text-muted-foreground ms-auto size-4 shrink-0 transition-transform', auditOpen && '-rotate-90')} />
					</button>
					{#if auditOpen}
					<!-- In: full height at once, only faded/lifted — a growing slide starts at
					     height 0, and near the page's end there was then no room to scroll,
					     so the first tap's scroll was clamped to nothing. -->
					<ol class="mt-2 space-y-2" in:fly={{ y: -8, duration: 200 }} out:slide={{ duration: 180 }}>
						{#each order.history as entry (entry.id)}
							{@const actionColors: Record<string, string> = {
								APPROVED: 'bg-emerald-500',
								REJECTED: 'bg-rose-500',
								SENT: 'bg-blue-500',
								CREATED: 'bg-zinc-400',
								SAVED: 'bg-amber-500',
								FAILED: 'bg-rose-400',
								RETRIED: 'bg-orange-500',
								PACKED: 'bg-violet-500',
								CALLBACK_RECEIVED: 'bg-sky-500',
								ASSIGNED: 'bg-indigo-400'
							}}
							{@const actionLabels: Record<string, string> = {
								APPROVED: 'موافقة',
								REJECTED: 'رفض',
								SENT: 'إرسال وسيط',
								CREATED: 'إنشاء',
								SAVED: 'تعديل',
								FAILED: 'فشل',
								RETRIED: 'إعادة محاولة',
								PACKED: 'تجهيز',
								CALLBACK_RECEIVED: 'تحديث الحالة',
								ASSIGNED: 'توزيع'
							}}
							<li class="flex items-start gap-3">
								<div class="mt-1.5 flex flex-col items-center">
									<span class="size-2.5 rounded-full {actionColors[entry.action] ?? 'bg-zinc-400'}"></span>
								</div>
								<div class="flex-1">
									<div class="flex flex-wrap items-center gap-2">
										<span class="text-sm font-semibold">
											{actionLabels[entry.action] ?? entry.action}
										</span>
										{#if entry.changedBy}
											<span class="text-muted-foreground text-xs">
												— {entry.changedBy.name}
											</span>
										{/if}
									</div>
									{#if entry.note && stripEmoji(entry.note)}
										<p class="text-muted-foreground mt-0.5 text-xs">{stripEmoji(entry.note)}</p>
									{/if}
									{#each formatHistoryChanges(entry.changes) as line}
										<p class="text-muted-foreground mt-0.5 text-xs">{line}</p>
									{/each}
									{#if entry.changesHidden}
										<!-- An edit to the address or the phone. That it happened,
										     and who did it, is not the secret — the values are. -->
										<p class="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
											<Lock class="size-3 shrink-0" /> تغييرات مخفية — الطلب محجوز
										</p>
									{/if}
									<p class="text-muted-foreground mt-0.5 text-xs" dir="ltr">
										{formatDateTime(entry.createdAt)}
									</p>
								</div>
							</li>
						{/each}
					</ol>
					{/if}
				{/if}
			</div>

			<!-- Floating Apple Liquid Glass Action Dock Island -->
			<div use:toastClearance class="sticky bottom-2 z-30 mx-3 my-2 pointer-events-auto" style="padding-bottom: max(0.25rem, env(safe-area-inset-bottom));">
				<div class="rounded-3xl border border-black/[0.08] bg-white/95 p-2.5 shadow-[0_12px_44px_-6px_rgba(0,0,0,0.16),0_4px_16px_rgba(0,0,0,0.06),inset_0_1px_0_0_rgba(255,255,255,0.95)] ring-1 ring-white/80 ring-inset dark:backdrop-blur-3xl dark:backdrop-saturate-200 dark:border-white/[0.14] dark:bg-[#18181c]/88 dark:shadow-[0_16px_50px_-8px_rgba(0,0,0,0.6),0_6px_20px_rgba(0,0,0,0.4),inset_0_1px_0_0_rgba(255,255,255,0.12)] dark:ring-white/[0.10]">
					{#if lockedOther}
						<!-- The dock is the whole action surface of this screen, so a held
						     order replaces it rather than disabling a dozen buttons one by
						     one. Every one of them would be refused with 423 anyway, and a
						     row of dead controls reads as a broken app; this reads as
						     somebody else's work, which is what it is.
						     The thread below stays open — asking the holder to release it
						     is the intended next move, and it is one tap away. -->
						<div
							class="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-2xl border-2 border-dashed border-slate-400/70 bg-slate-500/10 px-3 py-3 text-center text-slate-700 dark:border-slate-500/60 dark:text-slate-300"
						>
							<Lock class="size-5 shrink-0" />
							<span class="text-sm font-extrabold">
								محجوز لدى {order?.lock?.by.name} — لا يمكنك تنفيذ إجراء عليه
							</span>
							<span class="w-full text-xs font-semibold opacity-80">
								راسله في محادثة الطلب أدناه إذا كنت تحتاجه
							</span>
						</div>
					{:else}
					{#if order?.customerConfirmation === 'CANCELLED' && (isPending || canPack || canSendNoItems)}
						<!-- Sits right on the action dock, not just in the confirmation
						     section further up the page — the op is looking at THIS row
						     the moment before tapping تجهيز/إرسال, which is exactly the
						     moment this has to land. -->
						<div class="animate-reject-shake mb-3 flex items-center gap-2 rounded-2xl border-2 border-rose-500/50 bg-rose-500/15 p-3 text-sm font-extrabold text-rose-700 ring-1 ring-rose-500/25 ring-inset dark:text-rose-300">
							<CircleX class="animate-pop-in size-5 shrink-0" />
							<span>⚠️ الزبون ألغى الطلب — لا ترسله للوسيط أو المندوب</span>
						</div>
					{/if}
					{#if replacedInvoicePending}
						<!-- The system invoice a hand-made link replaced. It is still in
						     the ERP, against the same stock and the same debtor, so it
						     rides the dock — on screen however far down the operator is —
						     until it is cancelled. It sat in the strip atop the order
						     until 2026-11-18, where it scrolled away and crowded the
						     header. Once cancelled, the edit panel's ERP section keeps
						     the one-line receipt of that. -->
						<div class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-amber-800 ring-1 ring-amber-500/15 ring-inset dark:text-amber-300">
							<p class="flex min-w-0 flex-1 basis-60 items-start gap-2 text-xs font-bold leading-relaxed">
								<AlertTriangle class="mt-0.5 size-4 shrink-0" />
								<span>
									فاتورة النظام القديمة ما زالت في الـERP — ألغِها وإلا تُحسب الأصناف مرتين.
									{#if replacedInvoiceLegacy}
										<span class="block font-semibold opacity-80">فاتورة قديمة لا يصلها النظام — ألغِها من الـERP، ثم أكّد هنا.</span>
									{/if}
								</span>
							</p>
							<div class="flex shrink-0 gap-1.5 ms-auto">
								<Button variant="outline" size="sm" class="h-8 gap-1.5 text-xs" onclick={openReplacedInvoice}>
									<Receipt class="size-3.5" /> فتح القديمة
								</Button>
								<Button
									size="sm"
									class={cn(
										'h-8 gap-1.5 text-xs',
										replacedCancelArmed ? 'bg-rose-600 text-white hover:bg-rose-700' : 'bg-amber-600 text-white hover:bg-amber-700'
									)}
									disabled={replacedCancelling}
									onclick={cancelReplacedInvoice}
								>
									{#if replacedCancelling}<Loader2 class="size-3.5 animate-spin" />{:else}<X class="size-3.5" />{/if}
									{#if replacedCancelArmed}
										اضغط مرة أخرى للتأكيد
									{:else if replacedInvoiceLegacy}
										أُلغيت في الـERP
									{:else}
										إلغاء فاتورة النظام
									{/if}
								</Button>
							</div>
						</div>
					{/if}
					{#if rejectOpen}
						<div class="mb-3 space-y-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3 ring-1 ring-rose-500/20 ring-inset backdrop-blur-xl">
							<div class="flex items-center justify-between">
								<span class="text-xs font-extrabold text-rose-700 dark:text-rose-300">سبب الرفض <span class="text-rose-500">* (إجباري)</span></span>
								<span class="text-[11px] text-muted-foreground">اختر سبباً أو اكتب</span>
							</div>
							<!-- Quick reason pills -->
							<div class="flex flex-wrap gap-1.5">
								{#each ['طلب إلغاء من الزبون', 'مكرر', 'الرقم مغلق / لا يرد', 'تغيير بالطلب', 'نفذ المخزون', 'خارج التغطية'] as r}
									<button
										type="button"
										class="apple-press rounded-full border border-rose-500/30 bg-background/80 px-2.5 py-1 text-[11px] font-bold text-rose-700 shadow-xs hover:bg-rose-500/20 active:scale-95 dark:text-rose-300 transition-all"
										onclick={() => {
											rejectReason = r;
											rejectInputEl?.focus();
										}}
									>
										{r}
									</button>
								{/each}
							</div>
							<Textarea
								bind:ref={rejectInputEl}
								bind:value={rejectReason}
								placeholder="اكتب سبب الرفض هنا…"
								rows={2}
								class="rounded-xl border-rose-500/30 bg-background/90 text-sm focus:border-rose-500 focus:ring-rose-500/30"
							/>
							<Button
								class="apple-press h-11 w-full rounded-xl border border-rose-400/30 bg-rose-600 text-sm font-bold text-white shadow-[0_4px_16px_rgba(225,29,72,0.35)] ring-1 ring-white/25 ring-inset transition-all hover:bg-rose-500 active:bg-rose-700 disabled:opacity-50"
								onclick={doReject}
								disabled={submitting || !rejectReason.trim()}
							>
								{#if submitting}
									<Loader2 class="size-4 animate-spin" /> جاري الرفض…
								{:else}
									<CircleX class="size-4" /> تأكيد الرفض
								{/if}
							</Button>
						</div>
					{/if}

					<!-- One slim row since 2026-11-18. It was a grid of tall tiles, icon
					     over label, three to a row — eight actions made three rows of
					     dock across a desktop. Now: the step forward leads (right), the
					     everyday tools follow, and whatever undoes or deletes sits apart
					     at the far end, where a hand on its way to تجهيز does not land.
					     On a phone the same pills wrap and stretch to fill each row. -->
					{#if isPending}
						<div class="flex flex-wrap items-center gap-2">
							<div class="flex flex-1 flex-wrap items-center gap-1.5">
								<Button variant="secondary" class={cn(dockBtn, dockTone.primary)} onclick={() => { haptic(15); void doApprove(); }} disabled={submitting}>
									<Check /> موافقة
								</Button>
								<Button variant="secondary" class={cn(dockBtn, dockTone.neutral)} onclick={() => { haptic(12); editOpen = true; }}>
									<Edit3 /> تعديل
								</Button>
							</div>
							<div class="flex flex-wrap items-center gap-1.5 max-sm:w-full">
								<Button variant="secondary" class={cn(dockBtn, dockTone.danger)} onclick={toggleReject}>
									<X /> رفض
								</Button>
							</div>
						</div>
					{:else}
						<div class={cn('flex flex-wrap items-center gap-2', justApproved && 'animate-dock-swap')}>
							<div class="flex flex-1 flex-wrap items-center gap-1.5">
								{#if canPack}
									<Button
										variant="secondary"
										class={cn(dockBtn, dockTone.primary, justApproved && 'animate-next-step')}
										onclick={() => { haptic(12); packOpen = true; }}
									>
										<Box /> تجهيز
									</Button>
								{/if}
								{#if canSendNoItems}
									<Button
										variant="secondary"
										class={cn(dockBtn, dockTone.primary, justApproved && 'animate-next-step')}
										onclick={() => { haptic(12); packConfirmDirect = true; }}
									>
										<Truck /> إرسال
									</Button>
								{/if}
								{#if canResend}
									<Button variant="secondary" class={cn(dockBtn, dockTone.primary)} onclick={() => { haptic(12); openResend(false); }}>
										<RefreshCw /> إعادة إرسال للوسيط
									</Button>
								{/if}
								<Button variant="secondary" class={cn(dockBtn, dockTone.neutral)} onclick={() => { haptic(12); editOpen = true; }}>
									<Edit3 /> تعديل
								</Button>
								{#if erpUrl}
									<Button
										variant="secondary"
										class={cn(dockBtn, dockTone.neutral)}
										onclick={openErpInvoice}
										title={erpStatus === 'SETTLED' ? 'فاتورة ERP — رُحّلت تلقائياً' : 'فتح فاتورة ERP'}
									>
										<LinkIcon /> فاتورة ERP
									</Button>
								{:else if erpStatus === 'QUEUED' || erpStatus === 'PROCESSING'}
									<Button variant="secondary" disabled class={cn(dockBtn, dockTone.waiting)}>
										<Loader2 class="animate-spin" /> ERP قيد الإنشاء
									</Button>
								{:else if canLinkInvoice}
									<!-- No system invoice: the hand-made invoice's link is one tap
									     away, in the edit panel's ERP section. -->
									<Button variant="secondary" class={cn(dockBtn, dockTone.neutral, 'border-dashed border-border')} onclick={editInvoiceLink}>
										<LinkIcon /> رابط فاتورة
									</Button>
								{/if}
								{#if hasTracking}
									<!-- Opens the receipt PDF in a tab (does not print). Gated on
									     having a tracking number, not on qrLink: the receipt is
									     fetched by tracking number now, and qrLink is a dead URL
									     kept only for the record. -->
									<Button variant="secondary" class={cn(dockBtn, dockTone.neutral)} onclick={printReceipt}>
										<Receipt /> عرض الوصل
									</Button>
								{/if}
								{#if (hasTracking && !isStickerOrder) || isLocalOrder}
									<!-- Sends a print job to the physical printer via the print agent:
									     the carrier receipt, or for an own-driver order our label.
									     Two taps: the first turns this into the question, the second
									     prints. See doReprint. -->
									<Button
										variant="secondary"
										aria-label={reprintArmed ? 'تأكيد الطباعة' : isLocalOrder ? 'طباعة ملصق المندوب' : 'طباعة الوصل'}
										class={cn(dockBtn, reprintArmed ? dockTone.armed : dockTone.neutral)}
										onclick={doReprint}
									>
										<Printer /> {reprintArmed ? 'تأكيد الطباعة؟' : isLocalOrder ? 'طباعة الملصق' : 'طباعة الوصل'}
									</Button>
								{/if}
								{#if canRelink}
									<!-- Printerless sticker order: rebind to a fresh preprinted
									     sticker when the original label is damaged or lost. -->
									<Button variant="secondary" class={cn(dockBtn, dockTone.neutral)} onclick={openRelink}>
										<ScanLine /> ملصق بديل
									</Button>
								{/if}
								{#if canMoveToLocal}
									<Button variant="secondary" class={cn(dockBtn, dockTone.neutral)} onclick={() => { haptic(12); openToLocal(); }}>
										<Truck /> تحويل لمندوب محلي
									</Button>
								{/if}
								{#if canMoveToCarrier}
									<Button variant="secondary" class={cn(dockBtn, dockTone.neutral)} onclick={() => { haptic(12); toCarrierSticker = ''; toCarrierOpen = true; }}>
										<Truck /> تحويل للوسيط
									</Button>
								{/if}
							</div>
							{#if canDuplicate || canCarrierCancel || canCancel}
								<div class="flex flex-wrap items-center gap-1.5 max-sm:w-full">
									{#if canDuplicate}
										<Button variant="secondary" class={cn(dockBtn, dockTone.warn)} onclick={() => { haptic(12); openResend(true); }}>
											<RefreshCw /> انشاء وصل جديد مكرر
										</Button>
									{/if}
									{#if canCarrierCancel}
										<!-- App/sticker order: delete it at Alwaseet only (local
										     status stays as-is). -->
										<Button variant="secondary" class={cn(dockBtn, dockTone.danger)} onclick={() => (carrierCancelOpen = true)}>
											<Trash2 /> حذف من الوسيط
										</Button>
									{/if}
									{#if canCancel}
										<Button variant="secondary" class={cn(dockBtn, dockTone.danger)} onclick={openCancel}>
											<X /> إلغاء
										</Button>
									{/if}
								</div>
							{/if}
						</div>
					{/if}
					{/if}
				</div>
			</div>
		{/if}
	</div>

	<EditPanel
		{order}
		bind:open={editOpen}
		onClose={() => { editOpen = false; pointInvoice = false; }}
		onSaved={handleSavedFromEdit}
		pointAtInvoice={pointInvoice}
		{cities}
	/>

	<PackingPanel
		{order}
		bind:open={packOpen}
		bind:confirmOnly={packConfirmDirect}
		onClose={() => (packOpen = false)}
		onPacked={handlePacked}
		onGoToHistory={() => jumpTo('history')}
		onFailed={() => { void loadOrder(); onChanged?.(); }}
	/>

	{#if viewerSrc}
		<ImageViewer src={viewerSrc} origin={viewerOrigin} onClose={() => (viewerSrc = null)} />
	{/if}

	<!-- Re-link to a fresh preprinted sticker (damaged/lost label) -->
	<Dialog bind:open={relinkOpen}>
		<DialogContent class="max-w-sm gap-4 rounded-3xl border border-border/60 bg-background/95 p-5 shadow-2xl backdrop-blur-2xl">
			<DialogHeader>
				<DialogTitle class="text-right font-bold">ربط ملصق بديل</DialogTitle>
			</DialogHeader>
			<p class="text-muted-foreground text-xs leading-relaxed">
				سيُلغى الطلب القديم أولاً ثم يُنشأ طلب جديد على الملصق البديل. رقم التتبع سيتغيّر ولا يمكن التراجع.
			</p>

			<!-- Check: current bound order's live state before replacing it -->
			<div class="rounded-lg border bg-muted/30 p-2.5 text-center text-xs">
				<span class="text-muted-foreground">الطلب الحالي</span>
				<span class="font-bold tabular-nums">{order?.shipment?.trackingNumber}</span>:
				{#if oldCheck.loading}
					<span class="text-muted-foreground">جاري الفحص…</span>
				{:else if oldCheck.active}
					<span class="font-semibold text-emerald-600 dark:text-emerald-400">فعّال</span>
					<span class="text-muted-foreground">— سيُلغى عند الربط</span>
				{:else if oldCheck.found}
					<span class="font-semibold text-muted-foreground">{oldCheck.status || 'غير فعّال'}</span>
				{:else}
					<span class="text-muted-foreground">تعذّر الفحص</span>
				{/if}
			</div>

			<!-- Step 1: check — scan/type a fresh sticker; the scanner validates it -->
			<StickerScanner onValid={(id) => (relinkId = id)} onReset={() => (relinkId = '')} />

			<!-- Step 2: confirm — spell out old → new before the irreversible bind -->
			{#if relinkId}
				<div class="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-center">
					<p class="flex items-center justify-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
						<AlertTriangle class="size-3.5" /> تأكيد الاستبدال
					</p>
					<p class="text-[11px] tabular-nums">
						<span class="text-muted-foreground line-through">{order?.shipment?.trackingNumber}</span>
						<span class="mx-1">←</span>
						<span class="font-bold">{relinkId}</span>
					</p>
				</div>
			{/if}
			<DialogFooter class="grid grid-cols-2 gap-2">
				<Button
					variant="outline"
					class="h-11 font-semibold"
					onclick={() => { relinkId = ''; relinkOpen = false; }}
					disabled={relinking}
				>
					إلغاء
				</Button>
				<Button
					class="h-11 font-semibold"
					disabled={relinking || !relinkId}
					onclick={() => { haptic(15); void doRelink(); }}
				>
					{relinking ? '…' : relinkId ? `تأكيد الربط بـ ${relinkId}` : 'امسح الملصق'}
				</Button>
			</DialogFooter>
		</DialogContent>
	</Dialog>

	<!-- Operator Note Dialog -->
	<Dialog bind:open={noteOpen}>
		<DialogContent class="max-w-sm gap-4 rounded-3xl border border-border/60 bg-background/95 p-5 shadow-2xl backdrop-blur-2xl">
			<DialogHeader>
				<DialogTitle class="text-right font-bold">{noteEditIndex !== null ? 'تعديل ملاحظة' : 'إضافة ملاحظة'}</DialogTitle>
			</DialogHeader>
			{#if noteEditIndex === null && opNoteText}
				<div class="max-h-32 overflow-y-auto rounded-md border bg-muted/40 p-2">
					<p class="text-muted-foreground mb-1 text-[11px] font-bold">الملاحظات السابقة</p>
					<p class="text-muted-foreground whitespace-pre-wrap text-xs leading-relaxed">
						{opNoteText}
					</p>
				</div>
			{/if}
			<Textarea
				bind:value={noteDraft}
				placeholder={noteEditIndex !== null ? 'عدّل نص الملاحظة' : 'اكتب ملاحظة جديدة — تُضاف إلى الملاحظات السابقة'}
				rows={4}
				class="text-sm"
			/>
			<DialogFooter class="grid grid-cols-2 gap-2">
				<Button
					variant="outline"
					class="h-11 font-semibold"
					onclick={() => (noteOpen = false)}
					disabled={noteSaving}
				>
					إلغاء
				</Button>
				<Button
					class="h-11 font-semibold"
					onclick={saveNote}
					disabled={noteSaving || !noteDraft.trim()}
				>
					{noteSaving ? '…' : 'حفظ'}
				</Button>
			</DialogFooter>
		</DialogContent>
	</Dialog>

	<!-- Tracking-status override (ADMIN) -->
	<Dialog bind:open={trackOverrideOpen}>
		<DialogContent class="max-w-sm gap-4 rounded-3xl border border-border/60 bg-background/95 p-5 shadow-2xl backdrop-blur-2xl">
			<DialogHeader>
				<DialogTitle class="text-right font-bold">تعديل حالة التتبع يدوياً</DialogTitle>
			</DialogHeader>
			<p class="text-muted-foreground text-xs leading-relaxed">
				الحالة المحددة تظهر للزبون في صفحة التتبع وتتجاوز حالة الوسيط المباشرة. اتركها فارغة أو اضغط «إرجاع للتلقائي» للعودة لحالة الوسيط.
			</p>
			<div class="flex flex-wrap gap-1.5">
				{#each TRACK_OVERRIDE_PRESETS as preset (preset)}
					<button
						type="button"
						onclick={() => (trackOverrideDraft = preset)}
						class={cn(
							'rounded-md border px-2 py-1 text-xs font-semibold transition-colors',
							trackOverrideDraft === preset
								? 'border-violet-500 bg-violet-500/15 text-violet-700 dark:text-violet-300'
								: 'border-border hover:bg-accent'
						)}
					>
						{preset}
					</button>
				{/each}
			</div>
			<Input bind:value={trackOverrideDraft} placeholder="أو اكتب حالة مخصصة…" class="text-sm" />
			<DialogFooter class="grid grid-cols-2 gap-2">
				<Button
					variant="outline"
					class="h-11 font-semibold"
					onclick={() => saveTrackOverride(null)}
					disabled={trackOverrideSaving || !order?.shipment?.trackingStatusOverride}
				>
					إرجاع للتلقائي
				</Button>
				<Button
					class="h-11 font-semibold"
					onclick={() => saveTrackOverride(trackOverrideDraft)}
					disabled={trackOverrideSaving || !trackOverrideDraft.trim()}
				>
					{trackOverrideSaving ? '…' : 'حفظ'}
				</Button>
			</DialogFooter>
		</DialogContent>
	</Dialog>

	<!-- Cancel confirm (APPROVED/PACKED → CANCELLED) -->
	<!-- Settle confirm: the figure is the whole point, so it is the biggest thing
	     in the dialog. Covers every unsettled order the driver holds. -->
	<Dialog bind:open={settleConfirmOpen}>
		<DialogContent class="max-w-sm gap-4 rounded-3xl border border-border/60 bg-background/95 p-5 shadow-2xl backdrop-blur-2xl">
			<DialogHeader>
				<DialogTitle class="text-center text-lg font-bold">تسوية حساب المندوب</DialogTitle>
			</DialogHeader>
			<div class="space-y-1 rounded-2xl border border-cyan-500/40 bg-cyan-500/10 p-4 text-center">
				<div class="text-xs font-bold text-cyan-800 dark:text-cyan-200">
					استلمت من {order?.shipment?.localDriverName || 'المندوب'}
				</div>
				<div class="text-4xl font-black tabular-nums text-cyan-800 dark:text-cyan-100">
					{formatPrice(localNet)}
					<span class="text-base font-bold">د.ع</span>
				</div>
				<div class="text-[11px] font-bold text-cyan-800/70 dark:text-cyan-200/70">
					مبلغ هذا الطلب وحده ({formatPrice(order?.price ?? 0)} − {formatPrice(localFee)} أجرة)
				</div>
			</div>
			{#if !localDelivered}
				<!-- Cash back IS the delivery: say plainly that confirming moves the
				     order to تم التسليم on the customer's tracking page too. -->
				<p class="rounded-xl bg-amber-500/10 px-3 py-2 text-center text-xs font-bold text-amber-700 dark:text-amber-400">
					هذا الطلب قيد التوصيل — سيُعلَّم «تم التسليم للزبون» عند التأكيد
				</p>
			{/if}
			{#if driverPending > 0 || (driverOwed ?? 0) > localNet}
				<p class="text-muted-foreground rounded-xl bg-muted/60 px-3 py-2 text-center text-[11px] font-bold">
					بذمة المندوب {formatPrice(driverOwed ?? 0)} د.ع على طلبات أخرى — تُسوّى من صفحة
					المندوبين
				</p>
			{/if}
			<p class="text-muted-foreground text-center text-xs leading-relaxed">
				تُسوّى هنا مبالغ هذا الطلب فقط. لا يمكن التراجع إلا من صفحة المندوبين.
			</p>
			<DialogFooter class="flex-row gap-2">
				<Button
					variant="outline"
					class="h-11 flex-1 font-bold"
					onclick={() => (settleConfirmOpen = false)}
				>
					إلغاء
				</Button>
				<Button
					class="h-11 flex-1 bg-cyan-600 font-bold text-white hover:bg-cyan-700"
					disabled={settling || !canSettleOrder}
					onclick={() => void settleDriver()}
				>
					{settling ? '…' : 'تأكيد الاستلام'}
				</Button>
			</DialogFooter>
		</DialogContent>
	</Dialog>

	<Dialog bind:open={cancelOpen}>
		<DialogContent class="max-w-sm gap-4 rounded-3xl border border-border/60 bg-background/95 p-5 shadow-2xl backdrop-blur-2xl">
			<DialogHeader>
				<DialogTitle class="text-center text-lg font-bold">إلغاء الطلب</DialogTitle>
			</DialogHeader>
			<p class="text-muted-foreground text-center text-sm">
				سيتم نقل الطلب إلى «سابقة» بحالة «ملغى»
			</p>
			{#if cancelHitsCarrier}
				<p class="flex items-start justify-center gap-1.5 rounded-lg bg-amber-500/10 px-3 py-2 text-center text-xs font-semibold text-amber-700 dark:text-amber-400">
					<AlertTriangle class="mt-0.5 size-3.5 shrink-0" />
					سيُحذف الطلب من الوسيط أيضاً. إن كان المندوب قد استلمه فلن يُحذف — احذفه يدوياً من تطبيق الوسيط.
				</p>
			{:else if carrierReceived}
				<!-- The carrier already picked it up — a delete no longer works, so this
				     cancel is purely local and may never take effect at Alwaseet. -->
				<div class="space-y-1.5 rounded-2xl border-2 border-red-500 bg-red-500/10 p-4 text-center">
					<div class="flex items-center justify-center gap-2 text-base font-extrabold text-red-700 dark:text-red-300">
						<AlertTriangle class="size-5 shrink-0" /> الوسيط استلم الطلب بالفعل
					</div>
					<p class="text-sm font-bold leading-relaxed text-red-700 dark:text-red-300">
						لا يمكن حذفه من الوسيط الآن. الإلغاء هنا <span class="underline">محلي فقط</span> —
						الطلب قد يبقى فعّالاً لدى الوسيط وربما يُسلَّم فعلاً. تابعه يدوياً.
					</p>
				</div>
			{/if}
			{#if hasCancellableInvoice}
				<div class="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/40 px-3 py-2.5">
					<div class="min-w-0">
						<p class="text-sm font-semibold">إلغاء فاتورة الـERP أيضاً</p>
						<p class="text-muted-foreground text-xs leading-relaxed">
							يُلغي الفاتورة ويُعيد المخزون — أوقفه إن كنت تريد إصلاح الفاتورة يدوياً بدلاً من إلغائها.
						</p>
					</div>
					<Switch bind:checked={cancelInvoiceToo} />
				</div>
			{/if}
			<!-- Quick reasons — one tap fills the box; still editable after. -->
			<div class="flex flex-wrap justify-center gap-1.5">
				{#each CANCEL_REASONS as r (r)}
					<button
						type="button"
						onclick={() => { cancelReason = r; haptic(8); }}
						class={cn(
							'rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors',
							cancelReason === r
								? 'border-rose-500 bg-rose-500/15 text-rose-700 dark:text-rose-300'
								: 'border-border text-muted-foreground hover:bg-muted'
						)}
					>
						{r}
					</button>
				{/each}
			</div>
			<Textarea
				bind:value={cancelReason}
				placeholder="سبب الإلغاء…"
				rows={3}
				class="text-sm"
			/>
			<DialogFooter class="grid grid-cols-2 gap-2">
				<Button
					variant="outline"
					class="h-12 text-base font-bold"
					onclick={() => (cancelOpen = false)}
					disabled={cancelSaving}
				>
					رجوع
				</Button>
				<Button
					class="h-12 bg-rose-600 text-base font-bold text-white hover:bg-rose-700"
					onclick={() => { haptic(15); void doCancel(); }}
					disabled={cancelSaving || !cancelReason.trim()}
				>
					{cancelSaving ? '…' : carrierReceived ? 'إلغاء محلي فقط' : 'تأكيد الإلغاء'}
				</Button>
			</DialogFooter>
		</DialogContent>
	</Dialog>

	<!-- Delete at Alwaseet only (app/sticker order) — local status untouched -->
	<Dialog bind:open={carrierCancelOpen}>
		<DialogContent class="max-w-sm gap-4 rounded-3xl border border-border/60 bg-background/95 p-5 shadow-2xl backdrop-blur-2xl">
			<DialogHeader>
				<DialogTitle class="text-center text-lg font-bold">حذف الطلب من الوسيط</DialogTitle>
			</DialogHeader>
			<p class="text-muted-foreground text-center text-sm leading-relaxed">
				سيُلغى الطلب في نظام الوسيط فقط (لن يستلمه المندوب). حالة الطلب هنا لن تتغيّر
				— عدّلها يدوياً إن لزم. لا يمكن التراجع.
			</p>
			{#if order?.shipment?.alwaseetOrderId}
				<p class="text-center text-sm font-bold tabular-nums" dir="ltr">
					#{order.shipment.alwaseetOrderId}
				</p>
			{/if}
			<DialogFooter class="grid grid-cols-2 gap-2">
				<Button
					variant="outline"
					class="h-12 text-base font-bold"
					onclick={() => (carrierCancelOpen = false)}
					disabled={carrierCancelling}
				>
					رجوع
				</Button>
				<Button
					class="h-12 bg-rose-600 text-base font-bold text-white hover:bg-rose-700"
					onclick={() => { haptic(15); void doCarrierCancel(); }}
					disabled={carrierCancelling}
				>
					{carrierCancelling ? '…' : 'حذف من الوسيط'}
				</Button>
			</DialogFooter>
		</DialogContent>
	</Dialog>

	<!-- Move a local-driver order to Alwaseet -->
	<Dialog bind:open={toCarrierOpen}>
		<DialogContent class="max-w-sm gap-4 rounded-3xl border border-border/60 bg-background/95 p-5 shadow-2xl backdrop-blur-2xl">
			<DialogHeader>
				<DialogTitle class="text-center text-lg font-bold">تحويل للوسيط</DialogTitle>
			</DialogHeader>
			<p class="text-muted-foreground text-center text-sm leading-relaxed">
				{printerless
					? 'امسح ملصقاً مطبوعاً والصقه على الطرد. سيُربط الطلب به لدى الوسيط'
					: 'سيُنشأ طلب لدى الوسيط برقم جديد ويُطبع الوصل'}، ويُسحب الطلب من
				{order?.shipment?.localDriverName || 'المندوب'} ويُبلَّغ بذلك.
			</p>
			{#if printerless}
				<StickerScanner onValid={(id) => (toCarrierSticker = id)} onReset={() => (toCarrierSticker = '')} />
			{/if}
			<DialogFooter class="grid grid-cols-2 gap-2">
				<Button
					variant="outline"
					class="h-12 text-base font-bold"
					onclick={() => (toCarrierOpen = false)}
					disabled={movingToCarrier}
				>
					رجوع
				</Button>
				<Button
					class="h-12 bg-emerald-600 text-base font-bold text-white hover:bg-emerald-700"
					onclick={() => { haptic(15); void doMoveToCarrier(); }}
					disabled={movingToCarrier || (printerless && !toCarrierSticker)}
				>
					{movingToCarrier ? '…' : 'تحويل'}
				</Button>
			</DialogFooter>
		</DialogContent>
	</Dialog>

	<!-- Move an Alwaseet order to one of our own drivers -->
	<Dialog bind:open={toLocalOpen}>
		<DialogContent class="max-w-md gap-4 rounded-3xl border border-border/60 bg-background/95 p-5 shadow-2xl backdrop-blur-2xl">
			<DialogHeader>
				<DialogTitle class="text-center text-lg font-bold">تحويل لمندوب محلي</DialogTitle>
			</DialogHeader>
			<p class="text-muted-foreground text-center text-sm leading-relaxed">
				{order?.shipment?.carrierArchivedAt
					? 'الطلب محذوف من الوسيط. سيُسلَّم للمندوب المختار.'
					: 'سيُحذف الطلب من الوسيط ثم يُسلَّم للمندوب المختار. لا يمكن التراجع.'}
			</p>
			<DriverPicker bind:drivers={toLocalDrivers} bind:selected={toLocalDriverId} class="max-h-72" />
			<label class="grid gap-1.5">
				<span class="text-muted-foreground text-xs font-bold">أجرة المندوب — تُخصم من المبلغ، لا تُضاف عليه</span>
				<input
					type="number"
					inputmode="numeric"
					min="0"
					step="250"
					placeholder={String(driverFeeFor(order))}
					bind:value={toLocalFee}
					class="h-12 rounded-2xl border border-border/60 bg-secondary/50 px-4 text-sm"
				/>
			</label>
			<DialogFooter class="grid grid-cols-2 gap-2">
				<Button
					variant="outline"
					class="h-12 text-base font-bold"
					onclick={() => (toLocalOpen = false)}
					disabled={movingToLocal}
				>
					رجوع
				</Button>
				<Button
					class="h-12 bg-emerald-600 text-base font-bold text-white hover:bg-emerald-700"
					onclick={() => { haptic(15); void doMoveToLocal(); }}
					disabled={movingToLocal || !toLocalDriverId}
				>
					{movingToLocal ? '…' : 'تحويل'}
				</Button>
			</DialogFooter>
		</DialogContent>
	</Dialog>

	<!-- Resend to Alwaseet as a new order. The duplicate case is red on purpose
	     and moves its confirm button between steps, so three taps on one spot
	     cannot walk through it. -->
	<Dialog bind:open={resendOpen}>
		<DialogContent
			class={cn(
				'max-w-sm gap-4 rounded-3xl p-5 shadow-2xl backdrop-blur-2xl',
				resendDuplicate
					? 'border-2 border-rose-600 bg-rose-50/95 shadow-rose-600/30 dark:bg-rose-950/95'
					: 'border border-border/60 bg-background/95'
			)}
		>
			{#if resendDuplicate}
				<div class="flex flex-col items-center gap-3">
					<div class="flex size-16 animate-pulse items-center justify-center rounded-full bg-rose-600 text-white shadow-[0_0_30px_rgba(225,29,72,0.6)]">
						<AlertTriangle class="size-9" />
					</div>
					<div class="flex gap-1.5" aria-hidden="true">
						{#each [1, 2, 3] as n (n)}
							<span
								class={cn(
									'h-1.5 w-8 rounded-full',
									n <= resendStep ? 'bg-rose-600' : 'bg-rose-600/20'
								)}
							></span>
						{/each}
					</div>
				</div>
			{/if}
			<DialogHeader>
				<DialogTitle
					class={cn(
						'text-center font-bold',
						resendDuplicate ? 'text-xl text-rose-700 dark:text-rose-300' : 'text-lg'
					)}
				>
					{resendDuplicate ? `انشاء وصل جديد مكرر (${resendStep}/3)` : 'إعادة إرسال للوسيط'}
				</DialogTitle>
			</DialogHeader>
			{#if !resendDuplicate}
				<p class="text-muted-foreground text-center text-sm leading-relaxed">
					{printerless
						? 'امسح ملصقاً مطبوعاً جديداً والصقه على الطرد. سيُنشأ طلب جديد لدى الوسيط مربوط به.'
						: 'سيُنشأ طلب جديد لدى الوسيط برقم جديد ويُطبع وصل جديد.'}
					فاتورة ERP تبقى كما هي ويُحدَّث رقمها المرجعي.
				</p>
			{:else if resendStep === 1}
				<p class="text-center text-sm leading-relaxed font-bold text-rose-800 dark:text-rose-200">
					⚠️ {opCall}الطلب القديم ما زال فعالاً لدى الوسيط. سيُنشأ طلب ثانٍ لنفس الطرد برقم جديد.
				</p>
			{:else if resendStep === 2}
				<p class="text-center text-sm leading-relaxed font-bold text-rose-800 dark:text-rose-200">
					⚠️ {opCall}القديم لن يُحذف تلقائياً ولن نتابعه بعد الآن — يجب حذفه يدوياً من تطبيق
					الوسيط، وإلا قد يذهب مندوبان لنفس الطرد.
				</p>
			{:else}
				<p class="rounded-2xl bg-rose-600 px-3 py-2 text-center text-base leading-relaxed font-black text-white">
					{opCall}تأكيد أخير: انشاء وصل جديد مكرر الآن؟ لا يمكن التراجع.
				</p>
			{/if}
			{#if printerless}
				<!-- Outside the step blocks so the scan survives steps 1→3. -->
				<StickerScanner onValid={(id) => (resendSticker = id)} onReset={() => (resendSticker = '')} />
			{/if}
			{#if order?.shipment?.trackingNumber}
				<p class="text-muted-foreground text-center text-xs tabular-nums" dir="ltr">
					#{order.shipment.trackingNumber} → {printerless && resendSticker ? `#${resendSticker}` : 'رقم جديد'}
				</p>
			{/if}
			<DialogFooter class="grid grid-cols-2 gap-2">
				<Button
					variant="outline"
					class="h-12 text-base font-bold"
					onclick={() => (resendOpen = false)}
					disabled={resending}
				>
					رجوع
				</Button>
				<Button
					class={cn(
						'h-12 text-base font-bold text-white',
						resendDuplicate
							? 'bg-rose-600 hover:bg-rose-700'
							: 'bg-emerald-600 hover:bg-emerald-700',
						// Step 2 swaps sides with «رجوع».
						resendDuplicate && resendStep === 2 && 'order-first'
					)}
					onclick={confirmResend}
					disabled={resending ||
						resendStepLocked ||
						// The final send needs the scanned sticker on a printerless branch.
						(printerless && !resendSticker && (!resendDuplicate || resendStep === 3))}
				>
					{resending ? '…' : resendDuplicate && resendStep < 3 ? 'متابعة' : 'إرسال'}
				</Button>
			</DialogFooter>
		</DialogContent>
	</Dialog>

	<!-- Manual customer confirmation (OPERATOR + ADMIN) -->
	<Dialog bind:open={confirmCustomerOpen}>
		<DialogContent class="max-w-sm gap-4 rounded-3xl border border-border/60 bg-background/95 p-5 shadow-2xl backdrop-blur-2xl">
			<DialogHeader>
				<DialogTitle class="text-center text-lg font-bold">تأكيد الزبون يدوياً</DialogTitle>
			</DialogHeader>
			<p class="text-muted-foreground text-center text-sm leading-relaxed">
				سجّل أن الزبون أكد الطلب (اتصال هاتفي أو رد مباشر). لن تُرسل رسالة التأكيد
				عبر واتساب مرة أخرى لهذا الطلب.
			</p>
			<DialogFooter class="grid grid-cols-2 gap-2">
				<Button
					variant="outline"
					class="h-12 text-base font-bold"
					onclick={() => (confirmCustomerOpen = false)}
					disabled={confirmingCustomer}
				>
					رجوع
				</Button>
				<Button
					class="h-12 bg-emerald-600 text-base font-bold text-white hover:bg-emerald-700"
					onclick={() => { haptic(15); void markCustomerConfirmed(); }}
					disabled={confirmingCustomer}
				>
					{confirmingCustomer ? '…' : 'تأكيد'}
				</Button>
			</DialogFooter>
		</DialogContent>
	</Dialog>

	<!-- Resend confirmation. Not a one-tap action: it messages a real customer and
	     throws away whatever answer they already gave. -->
	<Dialog bind:open={resendConfirmOpen}>
		<DialogContent class="max-w-sm gap-4 rounded-3xl border border-border/60 bg-background/95 p-5 shadow-2xl backdrop-blur-2xl">
			<DialogHeader>
				<DialogTitle class="text-center text-lg font-bold">إعادة إرسال رسالة التأكيد</DialogTitle>
			</DialogHeader>
			<p class="text-muted-foreground text-center text-sm leading-relaxed">
				سترسل للزبون رسالة جديدة بتفاصيل الطلب الحالية عبر واتساب.
			</p>
			{#if order?.customerConfirmation === 'CONFIRMED' || order?.customerConfirmation === 'CANCELLED'}
				<p
					class="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-center text-sm font-semibold text-amber-700 dark:text-amber-400"
				>
					⚠️ سيُلغى رد الزبون السابق ({order.customerConfirmation === 'CONFIRMED'
						? 'أكد الطلب'
						: 'ألغى الطلب'}) وسيعود الطلب بانتظار رده من جديد.
				</p>
			{/if}
			<DialogFooter class="grid grid-cols-2 gap-2">
				<Button
					variant="outline"
					class="h-12 text-base font-bold"
					onclick={() => (resendConfirmOpen = false)}
					disabled={resendingConfirmation}
				>
					رجوع
				</Button>
				<Button
					class="h-12 bg-sky-600 text-base font-bold text-white hover:bg-sky-700"
					onclick={() => { haptic(15); void resendConfirmation(); }}
					disabled={resendingConfirmation}
				>
					{resendingConfirmation ? '…' : 'إرسال'}
				</Button>
			</DialogFooter>
		</DialogContent>
	</Dialog>

	<!-- Approve Modal -->
	<!-- Manual Status Override (ADMIN only) -->
	{#if isAdmin}
		<Dialog bind:open={statusOpen}>
			<DialogContent class="max-w-sm gap-4 rounded-3xl border border-border/60 bg-background/95 p-5 shadow-2xl backdrop-blur-2xl">
				<DialogHeader>
					<DialogTitle class="text-center text-lg font-bold">تغيير حالة الطلب</DialogTitle>
				</DialogHeader>
				<p class="text-muted-foreground text-center text-sm">
					الحالة الحالية: <span class="font-bold">{getStatusLabel(order?.status)}</span>
				</p>
				<div class="grid grid-cols-2 gap-2">
					{#each MANUAL_STATUSES as s (s)}
						{@const active = order?.status === s}
						<button
							type="button"
							disabled={statusSaving || active}
							onclick={() => { haptic(12); void doSetStatus(s); }}
							class={cn(
								'flex h-12 items-center justify-center rounded-xl border-2 text-sm font-bold transition-colors',
								active
									? 'border-primary bg-primary/10 text-primary cursor-default'
									: 'border-border text-foreground hover:border-primary/60 active:opacity-70'
							)}
						>
							{getStatusLabel(s)}
						</button>
					{/each}
				</div>
				<Separator />
				<button
					type="button"
					class="flex h-11 w-full items-center justify-center gap-2 rounded-xl border-2 border-rose-500/50 bg-rose-500/10 text-sm font-bold text-rose-600 transition-colors hover:bg-rose-500/20 dark:text-rose-400"
					onclick={() => { haptic(12); deleteWordInput = ''; statusOpen = false; deleteOpen = true; }}
				>
					<Trash2 class="size-4" /> حذف الطلب نهائياً
				</button>
				<DialogFooter>
					<Button
						variant="outline"
						class="h-11 w-full font-semibold"
						onclick={() => (statusOpen = false)}
						disabled={statusSaving}
					>
						إغلاق
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>

		<!-- Hard delete: type-to-confirm -->
		<Dialog bind:open={deleteOpen}>
			<DialogContent class="max-w-sm gap-4 rounded-3xl border border-border/60 bg-background/95 p-5 shadow-2xl backdrop-blur-2xl">
				<DialogHeader>
					<DialogTitle class="text-center text-lg font-bold text-rose-600 dark:text-rose-400">
						حذف الطلب نهائياً
					</DialogTitle>
				</DialogHeader>
				<p class="text-muted-foreground text-center text-sm">
					سيُحذف الطلب وكل سجلاته نهائياً — لا يمكن التراجع.
					<br />اكتب الكلمة التالية للمتابعة:
				</p>
				<div class="flex items-center justify-center gap-2">
					<span class="rounded-md border px-3 py-1 text-lg font-bold tracking-wide select-all">{DELETE_WORD}</span>
					<Button
						variant="outline"
						size="sm"
						class="h-8 gap-1 px-2 text-xs"
						onclick={() => doCopy(DELETE_WORD)}
					>
						<Copy class="size-3" /> نسخ
					</Button>
				</div>
				<Input bind:value={deleteWordInput} placeholder="اكتب الكلمة هنا…" class="text-center font-bold" />
				<DialogFooter class="grid grid-cols-2 gap-2">
					<Button
						variant="outline"
						class="h-12 text-base font-bold"
						onclick={() => (deleteOpen = false)}
						disabled={deleting}
					>
						رجوع
					</Button>
					<Button
						class="h-12 bg-rose-600 text-base font-bold text-white hover:bg-rose-700"
						onclick={() => { haptic(15); void doDelete(); }}
						disabled={deleting || deleteWordInput.trim() !== DELETE_WORD}
					>
						{deleting ? '…' : 'حذف نهائي'}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	{/if}
{/if}

<style>
	@media (prefers-reduced-motion: no-preference) {
		.reveal-numbers :global(.stock-number) {
			transition: transform var(--duration-quick) var(--ease-smooth-out), opacity var(--duration-quick) var(--ease-smooth-out);
		}
		@starting-style {
			.reveal-numbers :global(.stock-number) {
				transform: translateY(20%);
				opacity: 0;
			}
		}
	}
</style>
