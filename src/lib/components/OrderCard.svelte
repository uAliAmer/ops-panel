<script lang="ts">
	import { Card } from '$lib/components/ui/card';
	import { Package, FileText, StickyNote, Tag, Loader2, AlertTriangle, CircleCheck, CircleX, Phone, X, Truck, MessageSquare, AtSign, Pin, Lock, Camera, Bike, Repeat, Undo2, Siren, Ellipsis, Copy as CopyIcon } from '@lucide/svelte';
	import { erpAlertLabel, isErpAlertDismissed, dismissErpAlert } from '$lib/utils/erpAlert';
	import WhatsAppIcon from '$lib/components/WhatsAppIcon.svelte';
	import { formatPrice, formatPieces, formatCardDate, displayNotes, displayOpNotes, parseOpNotes } from '$lib/utils/format';
	import { statusDotClass, statusBadgeProps } from '$lib/utils/status';
	import { whatsappHref } from '$lib/utils/phone';
	import { isVagueRegion } from '$lib/utils/region';
	import { isWholesaleOrder, orderSource } from '$lib/utils/source';
	import { customerTier } from '$lib/utils/customerTier';
	import { lockedByOther, lockHides, lockLabel, lockAge, LOCK_FILLER } from '$lib/utils/lock';
	import OrderQuickActions from './OrderQuickActions.svelte';
	import ActionNode, { type FanAction } from './ActionNode.svelte';
	import ElakMark from './ElakMark.svelte';
	import HolderMark from './HolderMark.svelte';
	import { handover } from '$lib/stores/handover.svelte';
	import { isOpen as isOpenOrder } from '$lib/utils/assign';
	import { ArrowRightLeft, UserRoundCheck } from '@lucide/svelte';
	import { cn } from '$lib/utils';
	import { minuteClock, waitLabel } from '$lib/utils/minuteClock.svelte';
	import { api, type Order, OPS_APP_BASE, PUBLIC_ORDER_ORIGIN } from '$lib/api';
	import { auth } from '$lib/stores/auth.svelte';
	import { contextMenu, type MenuItem } from '$lib/stores/contextMenu.svelte';
	import { orderSlug } from '$lib/utils/orderSlug';
	import { copyText } from '$lib/utils/haptic';
	import { uiSound } from '$lib/utils/uiSound.svelte';
	import { base } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import { PanelLeftOpen, ExternalLink, Copy, Link2, MapPinned, Hash, LockOpen, Printer, FileSpreadsheet, Navigation } from '@lucide/svelte';

	type Props = {
		order: Order;
		onclick?: () => void;
		onQuickActionDone?: (movedTo?: 'approved' | 'history', moved?: Order) => void;
		/** Jump the list to a tab (toast "عرض" action on quick approve/reject). */
		onGoToTab?: (tab: 'approved' | 'history') => void; // kept for callers; reject left the card
		/** Highlight as the active row in the desktop master–detail split. */
		selected?: boolean;
		/** Show a status label badge — for mixed-status contexts (search, history). */
		showStatus?: boolean;
		/** Newly arrived order from socket or polling. */
		fresh?: boolean;
	};
	let { order, onclick, onQuickActionDone, selected = false, showStatus = false, fresh = false }: Props = $props();

	// Set the moment a quick approve lands, and never cleared: the card is on its
	// way out of «بانتظار» and the parent unmounts it a beat later.
	let approvedFlash = $state(false);

	// ERP invoice problems that need a person: blink on the card until dismissed.
	const erpAlert = $derived(erpAlertLabel(order.erpInvoiceStatus));
	// Seeded from the stored dismissal, then flipped locally on dismiss. Keyed by
	// status too, so a NEW problem on the same order alerts again.
	let erpAlertHidden = $state(false);
	$effect(() => {
		erpAlertHidden = isErpAlertDismissed(order.id, order.erpInvoiceStatus);
	});

	// Claimed by somebody else. The card still shows what the order IS — city,
	// price, items, the thumbnails — and stops at what it would take to ship it:
	// the phone and the address never reached this browser, and the one-tap
	// approve is gone, because tapping it would only produce a 423.
	const lockedOther = $derived(lockedByOther(order));

	const isPending = $derived(order.status === 'PENDING_REVIEW' || order.status === 'FAILED');

	// Waiting time in the queue the card sits in: since it arrived while it
	// waits for review, since approval while it waits to be packed.
	const waitSince = $derived(
		isPending
			? order.createdAt
			: order.status === 'APPROVED' || order.status === 'PACKED'
				? (order.approvedAt ?? order.createdAt)
				: null
	);
	const waited = $derived(waitLabel(waitSince, minuteClock.now));
	const waitedLong = $derived(!!waited && waited.endsWith('ي'));
	// An own-driver order still sitting with the driver: the card offers the one
	// move it has (خرج للتوصيل) the same way a pending order offers approve.
	const isLocalAssigned = $derived(
		order.shipment?.carrierMethod === 'LOCAL' &&
			order.status === 'SENT_TO_CARRIER' &&
			order.shipment?.alwaseetStatusName === 'تم الاستلام من قبل المندوب'
	);
	// «اخرى» mis-routes at Alwaseet — flag it while the order can still be fixed.
	const vagueRegion = $derived(
		isVagueRegion(order.regionName) && !order.shipment?.trackingNumber
	);
	// Contact shortcut: prefer a number known to have WhatsApp (flags are stored
	// per number at ingest; null = unchecked, treated as "probably has it"). When
	// every number is known NOT to have WhatsApp, fall back to a tel: call link.
	//
	// On a dropship order the button POINTS SOMEWHERE ELSE rather than
	// disappearing. The end customer belongs to the reseller and must not hear
	// from us, but an operator still needs someone to call about a damaged parcel
	// — and that someone is the reseller. Removing the button would leave the
	// most reflexive action on the card either absent or, worse, still aimed at
	// a person who must not be contacted.
	const contact = $derived.by(() => {
		if (order.suppressCustomerContact) {
			return order.resellerPhone
				? { num: order.resellerPhone, mode: 'wa' as const, who: 'reseller' as const }
				: null;
		}
		const nums: Array<[string, boolean | null | undefined]> = [];
		if (order.customerPhone) nums.push([order.customerPhone, order.customerPhoneHasWa]);
		if (order.customerPhone2) nums.push([order.customerPhone2, order.customerPhone2HasWa]);
		if (!nums.length) return null;
		const wa = nums.find(([, has]) => has !== false);
		return wa
			? { num: wa[0], mode: 'wa' as const, who: 'customer' as const }
			: { num: nums[0][0], mode: 'tel' as const, who: 'customer' as const };
	});
	const contactWho = $derived(contact?.who === 'reseller' ? 'الموزع' : 'الزبون');
	const isDropship = $derived(Boolean(order.suppressCustomerContact));
	// A dropship parcel sent without its pack photo — the packer closed the
	// photo step. Only from the day the step became part of packing: orders
	// packed before it never had one to miss.
	const PHOTO_STEP_SINCE = Date.parse('2026-09-24T00:00:00Z');
	const missingPhoto = $derived(
		isDropship &&
			!order.packPhotoAt &&
			['SENT_TO_CARRIER', 'SUCCESS', 'FAILED', 'COMPLETED_MANUAL'].includes(order.status) &&
			!!order.packedAt &&
			Date.parse(order.packedAt) >= PHOTO_STEP_SINCE
	);
	// The wholesaler's own restock. Read off storeName, not
	// suppressCustomerContact — see isWholesaleOrder for why that flag is false
	// on these and would find nothing.
	const isWholesale = $derived(isWholesaleOrder(order));
	// Carrier could not complete delivery and the parcel is still saveable.
	const carrierStalled = $derived(order.shipment?.carrierClass === 'ATTENTION');
	// The pack's send to Alwaseet failed: the order stays PACKED in the packing
	// tab (lifecycle.js failStatus) and says why, until packing it again sends it.
	const carrierSendError = $derived(
		order.status === 'PACKED' && order.shipment?.status === 'FAILED'
			? String((order.shipment.apiResponse as { error?: string } | null)?.error || 'فشل الإرسال إلى الوسيط')
			: ''
	);

	/**
	 * Right-click on the card: what an operator otherwise opens the order for.
	 *
	 * Nothing here ships, cancels or rejects — those stay behind the order's own
	 * buttons, where they ask. What is here is getting at the order (open it,
	 * open it beside the list), taking its facts away (number, link, phone,
	 * address, tracking), reaching the person it belongs to, and the two moves
	 * that are cheap to undo or ask first (claim it, print its label).
	 *
	 * Built from the same rules as the card: the contact is `contact` (so a
	 * dropship order reaches the reseller, never their customer), and an order
	 * someone else has claimed offers no phone or address — they never reached
	 * this browser.
	 */
	const LOCKABLE = ['PENDING_REVIEW', 'PENDING', 'PROCESSING', 'APPROVED', 'PACKED', 'FAILED'];

	async function copy(text: string, what: string) {
		if (await copyText(text)) toast.success(`نُسخ ${what}`);
	}

	async function claim(lock: boolean) {
		const t = toast.loading(lock ? 'جاري الحجز…' : 'جاري فك الحجز…');
		try {
			const res = lock ? await api.lockOrder(order.id) : await api.unlockOrder(order.id);
			uiSound.cue(lock ? 'lock' : 'unlock');
			toast.success(res.message || (lock ? 'تم حجز الطلب لك' : 'تم فك الحجز'), { id: t });
			onQuickActionDone?.();
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		}
	}

	async function print(local: boolean) {
		// Paper comes out of a machine in another room, with no undo: one more
		// question, the same caution the order page's two-tap print has.
		if (!confirm(local ? 'طباعة ملصق الطلب على طابعة الفرع؟' : 'طباعة وصل الوسيط على طابعة الفرع؟')) return;
		const t = toast.loading('جاري إرسال أمر الطباعة…');
		try {
			if (local) await api.printLocalLabel(order.id);
			else await api.reprint(order.id);
			toast.success('تم إرسال أمر الطباعة إلى الطابعة', { id: t });
		} catch (err) {
			toast.error((err as Error).message, { id: t });
		}
	}

	function menuItems(): MenuItem[] {
		const slug = orderSlug(order);
		const ref = order.submissionId;
		const ship = order.shipment;
		const canAct = auth.user?.role === 'ADMIN' || auth.user?.role === 'OPERATOR';
		const isLocal = ship?.carrierMethod === 'LOCAL';
		const track = ship?.trackingToken ? `${PUBLIC_ORDER_ORIGIN}/track/${ship.trackingToken.slice(0, 13)}` : '';
		const phone = lockedOther
			? null
			: isDropship
				? order.resellerPhone
					? { num: order.resellerPhone, who: 'الموزع' }
					: null
				: order.customerPhone
					? { num: order.customerPhone, who: 'الزبون' }
					: null;
		const address = lockedOther
			? ''
			: [order.cityName, order.regionName, order.fullAddress].filter(Boolean).join(' - ');
		const invoice = order.erpInvoiceUrl || ship?.erpInvoiceUrl;
		return [
			{ heading: order.customerName || 'طلب', sub: ref ?? undefined },
			{ label: 'فتح الطلب', icon: PanelLeftOpen, onSelect: () => onclick?.() },
			{
				label: 'فتح في نافذة جديدة',
				icon: ExternalLink,
				onSelect: () => window.open(`${base}/order/${slug}/`, '_blank', 'noopener')
			},
			{ separator: true },
			...(contact && !lockedOther
				? [
						contact.mode === 'wa'
							? { label: `واتساب ${contactWho}`, icon: WhatsAppIcon, onSelect: () => window.open(whatsappHref(contact.num), '_blank', 'noopener') }
							: { label: `اتصال بـ${contactWho}`, icon: Phone, onSelect: () => (location.href = `tel:${contact.num}`) }
					]
				: []),
			{ separator: true },
			...(ref ? [{ label: 'نسخ رقم الطلب', icon: Hash, hint: ref, onSelect: () => copy(ref, 'رقم الطلب') }] : []),
			{ label: 'نسخ رابط الطلب', icon: Link2, onSelect: () => copy(`${OPS_APP_BASE}/order/${slug}/`, 'رابط الطلب') },
			...(phone ? [{ label: `نسخ هاتف ${phone.who}`, icon: Copy, hint: phone.num, onSelect: () => copy(phone.num, 'الرقم') }] : []),
			...(address ? [{ label: 'نسخ العنوان', icon: MapPinned, onSelect: () => copy(address, 'العنوان') }] : []),
			...(ship?.trackingNumber ? [{ label: 'نسخ رقم الشحنة', icon: Truck, hint: ship.trackingNumber, onSelect: () => copy(ship.trackingNumber!, 'رقم الشحنة') }] : []),
			...(track
				? [
						{ label: 'صفحة التتبع', icon: Navigation, onSelect: () => window.open(track, '_blank', 'noopener') },
						{ label: 'نسخ رابط التتبع', icon: Link2, onSelect: () => copy(track, 'رابط التتبع') }
					]
				: []),
			{ separator: true },
			...(canAct && !order.lock && LOCKABLE.includes(order.status)
				? [{ label: 'حجز الطلب', icon: Lock, onSelect: () => claim(true) }]
				: []),
			...(canAct && order.lock?.mine ? [{ label: 'فك الحجز', icon: LockOpen, onSelect: () => claim(false) }] : []),
			// Order assignment: a mark, cheap to undo, so it belongs here.
			...(canAct && isOpenOrder(order) && !lockedOther
				? [
						{ label: 'تحويل إلى…', icon: ArrowRightLeft, onSelect: () => handover.openFor(order) },
						...(order.assignment?.to?.id !== auth.user?.id
							? [{ label: 'خذه لي', icon: UserRoundCheck, onSelect: () => handover.takeNow(order, document.querySelector<HTMLElement>(`[data-holder-for="${order.id}"]`)) }]
							: [])
					]
				: []),
			...(canAct && !lockedOther && ((ship?.trackingNumber && ship.carrierMethod !== 'APP_STICKER') || isLocal)
				? [{ label: isLocal ? 'طباعة الملصق…' : 'طباعة الوصل…', icon: Printer, onSelect: () => print(isLocal) }]
				: []),
			...(invoice ? [{ label: 'فاتورة الـERP', icon: FileSpreadsheet, onSelect: () => window.open(invoice, '_blank', 'noopener') }] : [])
		];
	}
	// Bound to a preprinted Alwaseet sticker (printerless branch) rather than a
	// printed label — flagged so it's distinguishable at a glance.
	const isSticker = $derived(order.shipment?.carrierMethod === 'APP_STICKER');
	// Delivered by our own driver (friend/colleague), not Alwaseet.
	const isLocal = $derived(order.shipment?.carrierMethod === 'LOCAL');

	// Staff notes with the legacy machine-written WhatsApp warning removed.
	const opNote = $derived(displayOpNotes(order.operatorNote));
	/**
	 * Just the words, for the card.
	 *
	 * The stored note keeps a "— who · when" header line per entry, which the
	 * detail shows as its own small grey line. The card was printing that header
	 * as part of the note body, so a one-line remark arrived as four lines of
	 * bold rose text and outweighed the order it was attached to.
	 */
	const opNoteBody = $derived(
		parseOpNotes(order.operatorNote)
			.map((n) => n.body.trim())
			.filter(Boolean)
			.join(' · ')
	);

	const source = $derived(orderSource(order));
	const tier = $derived(customerTier(order));
	// Always the order date. History used to show updatedAt to match its 48h
	// grouping, but that made the same order read as two different dates
	// depending on the tab, and an edit silently reset the date an operator
	// was reading as "when this was ordered".
	const cardDate = $derived(formatCardDate(order.createdAt));


	/**
	 * The fan in the card's corner (ActionNode, Bencho's Action node): the four
	 * things an operator does to an order without opening it, chosen by where
	 * the order stands. The right-click menu still carries everything; this is
	 * the short list a hover offers. Same rule as the menu — nothing here ships,
	 * cancels or rejects, and printing asks first.
	 */
	const fanActions = $derived.by((): FanAction[] => {
		const ref = order.submissionId;
		const ship = order.shipment;
		const slug = orderSlug(order);
		const canAct = auth.user?.role === 'ADMIN' || auth.user?.role === 'OPERATOR';
		const track = ship?.trackingToken ? `${PUBLIC_ORDER_ORIGIN}/track/${ship.trackingToken.slice(0, 13)}` : '';
		const sent = ['SENT_TO_CARRIER', 'SUCCESS', 'FAILED', 'COMPLETED_MANUAL', 'CANCELLED', 'REJECTED'].includes(order.status) && !isPending;
		const all: Record<string, FanAction | null> = {
			contact:
				contact && !lockedOther
					? contact.mode === 'wa'
						? { id: 'contact', label: `واتساب ${contactWho}`, icon: WhatsAppIcon, onSelect: () => window.open(whatsappHref(contact.num), '_blank', 'noopener') }
						: { id: 'contact', label: `اتصال بـ${contactWho}`, icon: Phone, tone: 'text-sky-600 dark:text-sky-400', onSelect: () => (location.href = `tel:${contact.num}`) }
					: null,
			claim:
				canAct && !order.lock && LOCKABLE.includes(order.status)
					? { id: 'claim', label: 'حجز الطلب', icon: Lock, onSelect: () => claim(true) }
					: canAct && order.lock?.mine
						? { id: 'claim', label: 'فك الحجز', icon: LockOpen, onSelect: () => claim(false) }
						: null,
			print:
				canAct && !lockedOther && ((ship?.trackingNumber && ship.carrierMethod !== 'APP_STICKER') || isLocal)
					? { id: 'print', label: isLocal ? 'طباعة الملصق' : 'طباعة الوصل', icon: Printer, onSelect: () => print(isLocal) }
					: null,
			ref: ref ? { id: 'ref', label: 'نسخ رقم الطلب', icon: Hash, onSelect: () => copy(ref, 'رقم الطلب') } : null,
			tracking: ship?.trackingNumber
				? { id: 'tracking', label: 'نسخ رقم الشحنة', icon: CopyIcon, onSelect: () => copy(ship.trackingNumber!, 'رقم الشحنة') }
				: null,
			trackPage: track ? { id: 'trackPage', label: 'صفحة التتبع', icon: Navigation, onSelect: () => window.open(track, '_blank', 'noopener') } : null,
			window: { id: 'window', label: 'فتح في نافذة جديدة', icon: ExternalLink, onSelect: () => window.open(`${base}/order/${slug}/`, '_blank', 'noopener') },
			link: { id: 'link', label: 'نسخ رابط الطلب', icon: Link2, onSelect: () => copy(`${OPS_APP_BASE}/order/${slug}/`, 'رابط الطلب') },
			handover:
				canAct && isOpenOrder(order) && !lockedOther
					? { id: 'handover', label: 'تحويل', icon: ArrowRightLeft, onSelect: () => handover.openFor(order) }
					: null
		};
		const order_ = isPending
			? ['contact', 'claim', 'handover', 'ref']
			: sent
				? ['contact', 'tracking', 'trackPage', 'print']
				: ['contact', 'handover', 'print', 'claim'];
		// Whatever a state lacks (no phone, someone else's claim) is filled from
		// the always-there moves, so the fan keeps its shape.
		const picked: FanAction[] = [];
		for (const id of [...order_, 'ref', 'window', 'link']) {
			const a = all[id];
			if (a && !picked.some((p) => p.id === a.id)) picked.push(a);
			if (picked.length === 4) break;
		}
		return picked;
	});

	/**
	 * The mark at the card's start (Bencho's service badge): what KIND of order
	 * this is, in the colour the old card spent on its whole border — dropship
	 * teal, wholesale violet, our driver cyan, a sticker indigo. The status dot
	 * rides on its corner.
	 */

	/**
	 * ONE line for whatever needs a person, most urgent first; the rest are
	 * counted beside it. The old card stacked every one of these as its own
	 * block, which is what made it tall. The customer's note is not in this
	 * queue — it is an instruction for the parcel, read at packing, so it keeps
	 * a line of its own whenever there is one.
	 */
	const customerNote = $derived(displayNotes(order.notes));
	type Attn = { key: string; text: string; cls: string; tone?: string; icon: typeof AlertTriangle; dismiss?: boolean };
	const attention = $derived.by((): Attn[] => {
		const out: Attn[] = [];
		// The words stay ink; a failure is told by a red glyph and darker text,
		// a caution by an amber glyph.
		const red = 'text-foreground';
		const amber = 'text-foreground/85';
		const R = 'text-rose-600 dark:text-rose-400';
		const A = 'text-amber-600 dark:text-amber-400';
		if (order.duplicateOf?.type === 'exact') out.push({ key: 'dup', text: 'طلب مكرر — نفس المعلومات خلال 24 ساعة', cls: red, tone: R, icon: AlertTriangle });
		if (carrierSendError) out.push({ key: 'send', text: `لم يُرسل — ${carrierSendError}`, cls: red, tone: R, icon: Siren });
		if (carrierStalled) out.push({ key: 'stall', text: order.shipment?.alwaseetStatusName || 'تعذّر التسليم', cls: red, tone: R, icon: Siren });
		if (order.customerConfirmation === 'CANCELLED') out.push({ key: 'cxl', text: 'ألغى الزبون', cls: red, tone: R, icon: CircleX });
		if (order.erpInvoiceStatus === 'FAILED') out.push({ key: 'erp', text: 'فشل الفاتورة', cls: red, tone: R, icon: AlertTriangle });
		else if (erpAlert && !erpAlertHidden) out.push({ key: 'erpAlert', text: erpAlert, cls: amber + ' animate-erp-blink', tone: A, icon: AlertTriangle, dismiss: true });
		// The customer's words for the parcel — after the failures, before the talk.
		if (customerNote) out.push({ key: 'note', text: customerNote, cls: 'text-foreground', tone: A, icon: FileText });
		if (vagueRegion) out.push({ key: 'region', text: 'منطقة غير محددة — صحّحها قبل الإرسال', cls: amber, tone: A, icon: AlertTriangle });
		if (order.chat?.mentionsMe) out.push({ key: 'chat', text: `${order.chat.author}: ${order.chat.body}`, cls: amber, tone: A, icon: AtSign });
		if (opNote) out.push({ key: 'op', text: opNoteBody || opNote, cls: red, tone: R, icon: StickyNote });
		if (order.chat && !order.chat.mentionsMe)
			out.push({
				key: 'chat',
				text: `${order.chat.author}: ${order.chat.body}`,
				cls: cn('text-muted-foreground', (order.chat.unread || order.chat.pinned) && 'text-foreground/85 font-bold'),
				icon: order.chat.pinned ? Pin : MessageSquare
			});
		if (missingPhoto) out.push({ key: 'photo', text: 'أُرسل بدون صورة التجهيز', cls: amber, tone: A, icon: Camera });
		if (order.duplicateOf && order.duplicateOf.type !== 'exact') out.push({ key: 'dup2', text: 'للزبون طلب آخر خلال اليومين الماضيين', cls: amber, tone: A, icon: AlertTriangle });
		return out;
	});
	const mark = $derived.by(() => {
		// The title carries what the face no longer says: the source, the
		// sticker or driver, and the customer's standing.
		const facts = [
			source.label,
			isSticker ? `ملصق ${order.shipment?.stickerLabelId || order.shipment?.trackingNumber}` : '',
			isLocal ? `مندوب: ${order.shipment?.localDriverName || 'محلي'}` : '',
			order.preStickerId && !isSticker ? `ملصق محجوز ${order.preStickerId}` : '',
			tier ? `${tier.label} · ${tier.count}` : ''
		].filter(Boolean).join(' · ');
		// Where the order came from, as a logo: ES for the reseller platform,
		// the storefront's own icon, OPS for an order typed in this panel.
		// Wholesale is the same platform restocking a reseller, so it wears ES
		// too, on violet, so the two channels still read apart down the list.
		const store = (order.storeName ?? '').toLowerCase();
		if (isDropship) return { es: true, cls: 'bg-[#07545a] text-[#8fe3cf]', title: facts };
		if (isWholesale) return { es: true, cls: 'bg-violet-600 text-violet-100', title: facts };
		if (store === 'g-star' || store === 'gstar' || store === 'gstar1959') return { src: `${base}/brands/gstar.png`, cls: 'bg-white', title: facts };
		if (store === 'bytefi') return { src: `${base}/brands/bytefi.png`, cls: 'bg-white', title: facts };
		if (!order.storeName && order.source === 'ADMIN_PANEL') return { src: `${base}/icons/icon-192.png`, cls: 'bg-[#1f1f1f]', title: facts };
		if (isLocal) return { icon: Bike, cls: 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-300', title: facts };
		if (isSticker || order.preStickerId) return { icon: Tag, cls: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300', title: facts };
		if (order.shipment?.trackingNumber) return { icon: Truck, cls: 'bg-foreground/[0.05] text-foreground/70', title: facts };
		return { icon: Package, cls: 'bg-foreground/[0.05] text-foreground/70', title: facts };
	});
</script>

<!-- data-order-card: the chat walkthrough points at the first one of these.
     The slim card (2026-11-20): two lines — who and how much, then where and
     how long — and one more only when something needs a person. Everything
     else is on the order, in the right-click menu, or in the fan that opens
     from the far corner (ActionNode, Bencho's Action node). -->
<ActionNode actions={fanActions} corner={16}>
<Card
	data-order-card
	class={cn(
		'relative cursor-pointer gap-0 overflow-hidden rounded-2xl px-3 py-2.5',
		'bg-card ring-0 border border-black/[0.06] dark:border-white/[0.08]',
		'shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition-[box-shadow,border-color,background-color] duration-200 ease-out',
		'hover:border-black/[0.09] hover:shadow-[0_1px_2px_rgb(0_0_0/0.04),0_10px_28px_-14px_rgb(0_0_0/0.22)] dark:hover:border-white/[0.14]',
		// A held order reads as parked, not as a problem: dashed border, no tint.
		lockedOther && 'border-dashed border-slate-400/60 dark:border-slate-500/60',
		fresh && 'animate-arrival-pulse ring-2 ring-emerald-500/70',
		approvedFlash && 'animate-card-approved ring-2 ring-emerald-500/70',
		selected && 'border-transparent bg-primary/[0.035] ring-2 ring-primary/70 dark:bg-primary/[0.08]'
	)}
	{onclick}
	oncontextmenu={(e: MouseEvent) => contextMenu.open(e, menuItems())}
>
	{#if approvedFlash}
		<!-- Says what happened and where the card is going, over the card itself —
		     the toast is at the far end of the screen and gets missed. -->
		<div class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-emerald-500/15 backdrop-blur-[2px]">
			<span class="glass glass-tint animate-pop-in inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white">
				<CircleCheck class="size-4" /> للتجهيز
			</span>
		</div>
	{/if}

	<div class="flex items-center gap-3">
		<!-- The mark: where the order came from, as that channel's own logo —
		     ES (the reseller platform), GSTAR, Bytefi, OPS (typed in the panel) —
		     or a glyph for the rest, with its status on the corner. -->
		<!-- Wearing its owner's face on the corner (HolderMark, order assignment):
		     rest on the pair and it unfolds; click the face to hand the order on. -->
		<HolderMark {order} {fresh}>
			{#snippet logo()}
				<span class="relative grid size-9 shrink-0 place-items-center rounded-[10px] {mark.cls}" title={mark.title}>
					{#if mark.es}
						<ElakMark class="w-[62%]" />
					{:else if mark.src}
						<img src={mark.src} alt="" draggable="false" class="size-full rounded-[10px] object-cover" />
						<!-- a hairline so a white logo tile holds its edge on a white card -->
						<span class="pointer-events-none absolute inset-0 rounded-[10px] ring-1 ring-black/[0.07] ring-inset dark:ring-white/10"></span>
					{:else if mark.icon}
						<mark.icon class="size-[17px]" strokeWidth={1.75} />
					{/if}
					<span class="ring-card absolute -start-0.5 -top-0.5 size-2 rounded-full ring-2 {statusDotClass(order.status)}"></span>
				</span>
			{/snippet}
		</HolderMark>

		<div class="min-w-0 flex-1">
			<div class="flex items-baseline gap-2">
				<!-- On a dropship order the headline name is the RESELLER: the order is
				     theirs, and it is the reseller an operator has to recognise, chase
				     and phone. -->
				<p class="min-w-0 truncate text-[15px] font-semibold tracking-[-0.01em]">
					{(isDropship ? order.resellerName : order.customerName) || order.customerName || '-'}
				</p>
				{#if order.lock}
					<!-- Who holds it. The name is the point: an operator who cannot touch
					     the order needs a person to go and ask. -->
					<span
						class={cn('inline-flex min-w-0 shrink items-center gap-1 text-[11px] font-medium', order.lock.mine ? 'text-sky-700 dark:text-sky-300' : 'text-muted-foreground')}
						title={[lockLabel(order.lock), lockAge(order.lock), order.lock.note].filter(Boolean).join(' · ')}
					>
						<Lock class="size-3 shrink-0" /><span class="truncate">{order.lock.mine ? 'لك' : order.lock.by.name}</span>
					</span>
				{/if}
				<span class="flex-1"></span>
				<span class="shrink-0 text-[15px] font-semibold tabular-nums tracking-[-0.01em]">
					{#if lockHides(order, 'price')}
						<span class="pointer-events-none blur-[4px] opacity-70 select-none" aria-hidden="true">{LOCK_FILLER.price}</span>
					{:else}
						{formatPrice(order.price)}
					{/if}
					<span class="text-muted-foreground ms-0.5 text-[11px] font-normal">د.ع</span>
				</span>
			</div>

			<div class="text-muted-foreground mt-0.5 flex items-center gap-1.5 text-[12.5px]">
				<span class="flex min-w-0 flex-1 items-center gap-1 truncate">
					<span class="truncate">{order.cityName || '-'}</span>
					{#if lockHides(order, 'regionName')}
						<!-- Held by someone else: the region is under the same blur it gets
						     on the order screen. -->
						<span aria-hidden="true">·</span>
						<span class="pointer-events-none truncate blur-[4px] opacity-70 select-none" aria-hidden="true">{LOCK_FILLER.region}</span>
					{:else if order.regionName}
						<span aria-hidden="true" class="opacity-40">·</span>
						<span class="truncate">{order.regionName}</span>
					{/if}
				</span>
				<!-- The two facts that change what happens next keep a glyph: a parcel
				     coming back, and an invoice still being made. -->
				{#if order.returnOrder || order.replacement}
					<span title="استبدال"><Repeat class="size-3.5 text-orange-600 dark:text-orange-400" /></span>
				{:else if order.shipment?.carrierReturnAt}
					<span title="راجع — الوسيط حوّله إلى إرجاع"><Undo2 class="size-3.5 text-orange-600 dark:text-orange-400" /></span>
				{/if}
				{#if order.erpInvoiceStatus === 'QUEUED' || order.erpInvoiceStatus === 'PROCESSING'}
					<span title="الفاتورة قيد الإنشاء"><Loader2 class="size-3.5 animate-spin opacity-70" /></span>
				{/if}
				{#if showStatus}
					{@const badge = statusBadgeProps(order.status)}
					<span class="shrink-0 text-[11.5px]">{badge.label}</span>
					<span aria-hidden="true" class="opacity-40">·</span>
				{/if}
				{#if waited}
					<!-- How long it has sat in this queue; the order time is in the title.
					     Bold past a day, no colour. -->
					<span
						class={cn('shrink-0 tabular-nums', waitedLong && 'text-foreground/80 font-semibold')}
						title="مدة الانتظار في هذه المرحلة · {cardDate.relDay} {cardDate.time}">{waited}</span
					>
				{:else}
					<span class="shrink-0 tabular-nums" title="وقت الطلب">{cardDate.relDay}</span>
				{/if}
			</div>
		</div>

		<!-- The fan's trigger (ActionNode): resting on the approve button opens
		     it, and every card without one gets a «⋯» in the same place, so the
		     moves are always at the card's far end and never ripple out of a
		     card the mouse is only passing over. -->
		{#if !lockedOther && (isPending || isLocalAssigned)}
			<div class="shrink-0" data-fan-trigger>
				<OrderQuickActions
					{order}
					onDone={(movedTo, moved) => onQuickActionDone?.(movedTo, moved)}
					onApproved={() => (approvedFlash = true)}
				/>
			</div>
		{:else}
			<button
				type="button"
				data-fan-trigger
				data-fan-toggle
				aria-label="إجراءات الطلب"
				class="glass text-foreground/70 grid size-9 shrink-0 place-items-center rounded-full"
			>
				<Ellipsis class="size-[18px]" />
			</button>
		{/if}
	</div>

	{#if attention.length}
		{@const a = attention[0]}
		<!-- One line for whatever needs a person, most urgent first; the rest are
		     counted. The colour is on the glyph, the words are ordinary text. -->
		<div class="mt-2 flex items-center gap-1.5 border-t border-black/[0.05] pt-2 ps-12 text-[12.5px] dark:border-white/[0.06] {a.cls}">
			<a.icon class="size-3.5 shrink-0 {a.tone}" />
			<span class="min-w-0 flex-1 truncate">{a.text.replace(/\s*\n\s*/g, ' ')}</span>
			{#if a.key === 'chat' && order.chat?.unread}
				<span class="bg-primary size-1.5 shrink-0 rounded-full" aria-label="غير مقروءة"></span>
			{/if}
			{#if attention.length > 1}
				<span
					class="text-muted-foreground shrink-0 text-[11px] font-medium tabular-nums"
					title={attention.slice(1).map((x) => x.text).join('\n')}>+{attention.length - 1}</span
				>
			{/if}
			{#if a.dismiss}
				<!-- The invoice exists in the ERP and is wrong — blinks until someone
				     acknowledges it. Dismissing is local and only silences the card. -->
				<button
					type="button"
					aria-label="إخفاء التنبيه"
					class="shrink-0 rounded-full p-0.5 opacity-60 hover:opacity-100"
					onclick={(e) => {
						e.stopPropagation(); // never open the order from the dismiss button
						dismissErpAlert(order.id, order.erpInvoiceStatus);
						erpAlertHidden = true;
					}}
				>
					<X class="size-3" />
				</button>
			{/if}
		</div>
	{/if}
</Card>
</ActionNode>
