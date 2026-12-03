<script lang="ts">
	import { Sheet, SheetContent } from '$lib/components/ui/sheet';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Textarea } from '$lib/components/ui/textarea';
	import {
		AlertTriangle,
		ArrowDown,
		Bike,
		Check,
		ChevronRight,
		MapPin,
		Package,
		Plus,
		ReceiptText,
		Repeat,
		Store,
		StickyNote,
		Truck,
		User,
		Wallet,
		X
	} from '@lucide/svelte';
	import { formatPrice } from '$lib/utils/format';
	import { orderLabel } from '$lib/utils/orderSlug';
	import { toast } from 'svelte-sonner';
	import { api, type ApiResponse, type Order, type OrderItem, type CityOrRegion, type LocalDriver } from '$lib/api';
	import SearchableSelect from './SearchableSelect.svelte';
	import EditItemRow from './EditItemRow.svelte';
	import ConfirmDiscard from './ConfirmDiscard.svelte';
	import DriverPicker from './DriverPicker.svelte';
	import EditInvoiceHint from './EditInvoiceHint.svelte';
	import SaveReview, { type ReviewChange, type ReviewEffect, type ReviewItem } from './SaveReview.svelte';
	import ErpCustomerSearchDialog from './ErpCustomerSearchDialog.svelte';
	import { normalizeInvoiceUrl, INVOICE_URL_HINT, canLinkManualInvoice, SYSTEM_INVOICE_LIVE } from '$lib/utils/erpInvoiceUrl';
	import { driverFeeFor, carrierFeeFor, loadDeliveryFees } from '$lib/stores/delivery.svelte';
	import { foldedDiscount } from '$lib/utils/discountFold';
	import { auth } from '$lib/stores/auth.svelte';

	type Props = {
		order: Order | null;
		open: boolean;
		onClose: () => void;
		onSaved: () => void;
		cities: CityOrRegion[];
		/** Opened from a caught chat link: point at the invoice-link field. */
		pointAtInvoice?: boolean;
	};
	let { order, open = $bindable(), onClose, onSaved, cities, pointAtInvoice = false }: Props = $props();

	let name = $state('');
	let phone = $state('');
	let phone2 = $state('');
	let price = $state('');
	let address = $state('');
	let notes = $state('');
	let itemsNumber = $state(1);
	let returnOrder = $state(false);

	let city = $state<{ id: number | string | null; name: string }>({ id: null, name: '' });
	let region = $state<{ id: number | string | null; name: string }>({ id: null, name: '' });
	let regions = $state<CityOrRegion[]>([]);
	let regionsLoading = $state(false);
	let items = $state<OrderItem[]>([]);
	// price = items total + shipping/discount component. Capture that component at
	// load so editing items keeps the total in sync. Total is locked (derived) by
	// default; the operator ticks `manualTotal` to override it by hand.
	let shippingDelta = $state(0);
	let manualTotal = $state(false);
	// The ERP invoice's discount (2026-11-22): what the invoice takes off the
	// lines — the storefront's figure, editable so the invoice can be made to
	// agree with a total that was rounded by hand. It never moves the total:
	// what the customer pays is the total's own field. Lowering it is anyone's;
	// giving or raising one is refused to an employee Katalog locked it for
	// («الخصم على الطلب»; the server refuses the same). Not on a dropship or
	// on-account order, whose lines and total are two ledgers.
	// What the operator typed; until they type, the field shows the stored
	// discount, or the rounding fold below.
	let discount = $state('');
	let discountTouched = $state(false);
	let initialDiscount = $state(0);
	// The total the panel opened with (also the reseller confirmation's «before»).
	let initialPrice = 0;
	const canDiscount = $derived(auth.user?.discount !== false);

	// LOCAL delivery: which of our drivers is carrying this order. Chosen at
	// packing and previously fixed forever — but a parcel gets handed to whoever
	// is actually going that way, and six names in a list is easy to mis-tap.
	let drivers = $state<LocalDriver[]>([]);
	let driverId = $state<string | null>(null);
	let initialDriverId = $state<string | null>(null);
	// A drop across town and a drop next door are not the same fee, so a new
	// driver is the moment to reprice: their fee, and the total the customer pays
	// (the ledger is price − fee, so both move the debt).
	let deliveryFee = $state('');
	const isLocal = $derived(order?.shipment?.carrierMethod === 'LOCAL');
	// An invoice this system raised (not a hand-linked MANUAL one): editing the
	// items rewrites it too, which the hint above the items explains.
	const hasErpInvoice = $derived(
		Boolean(order?.erpInvoiceUrl) &&
			['SETTLED', 'SUCCESS', 'UNSETTLED', 'PARTIAL'].includes(order?.erpInvoiceStatus ?? '')
	);
	// Settled = the money is already counted back under this driver's name.
	// Moving the order would rewrite two ledgers, so the server refuses it too.
	const driverLocked = $derived(Boolean(order?.shipment?.settledAt));

	let saving = $state(false);

	// A wholesaler's dropship order. Its money is theirs — Genelog mirrors what
	// is saved here onto their balance — so it carries one more figure (what
	// their customer already paid them online) and every save is confirmed
	// with them first (SaveReview's wholesaler block, and the server's resellerAck).
	const isDropship = $derived(order?.storeName === 'Dropship');
	// «على الحساب»: the goods are on the distributor's monthly ERP account and
	// the total is the delivery only, so re-pricing a line moves the invoice,
	// never what is collected.
	let onAccountOn = $state(false);
	let initialOnAccount = false;
	const isOnAccount = $derived(onAccountOn);
	// Offered where there is one to correct, or where this user may give one.
	const showDiscount = $derived(
		!isDropship && !isOnAccount && (initialDiscount > 0 || canDiscount)
	);
	// The delivery this order charged its customer, as the server works it out.
	const chargedDelivery = $derived(
		order?.deliveryCharge != null && order?.deliveryCharge !== ''
			? Number(order.deliveryCharge) || 0
			: order?.freeDelivery
				? 0
				: carrierFeeFor(city.id)
	);
	// A total moved by hand on a discounted order: its rounding comes off the
	// discount, so the difference row stays the delivery and the invoice the
	// total less it. The server does this on save (services/discountFold.js);
	// it is shown here first and not sent, so the two cannot disagree.
	const foldPreview = $derived(
		showDiscount && !discountTouched && (Number(price) || 0) !== initialPrice
			? foldedDiscount(
					{ price: Number(price) || 0, discount: initialDiscount, delivery: chargedDelivery },
					items
				)
			: null
	);
	const discountNum = $derived(
		discountTouched ? Math.max(0, Number(discount) || 0) : (foldPreview ?? initialDiscount)
	);
	const discountProblem = $derived(
		!showDiscount
			? null
			: discountTouched && discountNum > initialDiscount && !canDiscount
				? 'الخصم مقفول لحسابك — يمكنك تخفيضه فقط'
				: discountNum > itemsSum()
					? 'الخصم أكبر من مجموع المنتجات'
					: null
	);
	function toggleOnAccount() {
		if (!onAccountOn) {
			// No account to bill the goods to: ask for one now if it can be set
			// here; with a live invoice it is the invoice's debtor that counts.
			if (!erpPick) {
				if (erpDebtorEditable && !invoiceLinkNorm) erpSearchOpen = true;
				else {
					toast.error('للطلب فاتورة على حساب الفرع — ألغها أو غيّر زبونها في الـERP أولاً');
					return;
				}
			}
			onAccountOn = true;
			// The total becomes the delivery alone: the one the order was made
			// with, else what the total carried beyond the lines.
			const known = order?.deliveryCharge;
			const fee = known != null && known !== '' ? Number(known) || 0 : Math.max(shippingDelta, 0);
			price = String(fee);
		} else {
			onAccountOn = false;
			// Back to goods + delivery, the delivery being what was collected.
			shippingDelta = Number(price) || 0;
			manualTotal = false;
			price = String(itemsSum() + shippingDelta);
		}
	}

	/**
	 * The ERP invoice's two hand-set facts, edited here since 2026-11-17 (they
	 * were controls on the order page itself): the link of an invoice raised by
	 * hand, and — while no invoice exists — whose ERP account it goes on.
	 *
	 * Both save through their own endpoints (PUT /:id/erp-invoice-link,
	 * PUT /:id/erp-customer), whose rules are the ones that count; the gates
	 * below only decide what to offer. Saving only these leaves the order's
	 * own fields alone — a full save sends the lines, and the lines rewrite a
	 * system invoice.
	 */
	const erpUrlNow = $derived(order?.erpInvoiceUrl || order?.shipment?.erpInvoiceUrl || null);
	// SUCCESS with no link raised nothing (an order with no items): no invoice.
	const erpStatusNow = $derived(
		order?.erpInvoiceStatus === 'SUCCESS' && !erpUrlNow ? null : (order?.erpInvoiceStatus ?? null)
	);
	const canLinkInvoice = $derived(canLinkManualInvoice(order));
	// The system's invoice exists and is whole: shown as a status row. The
	// warnings (PARTIAL, UNSETTLED) stay on the order page, where they nag.
	const systemInvoiceReady = $derived(
		Boolean(erpUrlNow) && (erpStatusNow === 'SUCCESS' || erpStatusNow === 'SETTLED')
	);
	// A replaced system invoice, already cancelled: a receipt, not a task.
	const replacedCancelled = $derived(
		Boolean(order?.erpReplacedInvoiceUrl && order?.erpReplacedCancelledAt)
	);
	// A reseller's order is billed to the reseller; its account is not ours to pick.
	const isResellerOrder = $derived(
		Boolean(order?.erpCustomerRef || order?.resellerName || ['Dropship', 'Wholesale'].includes(order?.storeName ?? ''))
	);
	const erpDebtorEditable = $derived(
		Boolean(order) &&
			!isResellerOrder &&
			[null, undefined, 'FAILED', 'CANCELLED'].includes(order?.erpInvoiceStatus ?? null) &&
			!['REJECTED', 'CANCELLED'].includes(order?.status ?? '')
	);
	/** Same rule as the server (PUT /:id/on-account): not a storefront
	 *  distributor's order, and not once delivered or closed. */
	const canToggleOnAccount = $derived(
		Boolean(order) &&
			!isResellerOrder &&
			!['SUCCESS', 'FAILED', 'REJECTED', 'CANCELLED', 'COMPLETED_MANUAL'].includes(order?.status ?? '')
	);
	let invoiceLink = $state('');
	let initialInvoiceLink = $state('');
	let erpPick = $state<{ id: string; name: string } | null>(null);
	let initialErpId = $state<string | null>(null);
	let erpSearchOpen = $state(false);
	const invoiceLinkNorm = $derived(normalizeInvoiceUrl(invoiceLink));
	const invoiceLinkBad = $derived(invoiceLinkNorm === null);
	const linkChanged = $derived(canLinkInvoice && (invoiceLinkNorm ?? '') !== initialInvoiceLink);
	// With a hand-made link the debtor is whatever that invoice says.
	const pickChanged = $derived(erpDebtorEditable && !invoiceLinkNorm && (erpPick?.id ?? null) !== initialErpId);
	const replacingSystemInvoice = $derived(
		Boolean(invoiceLinkNorm) && linkChanged && Boolean(erpUrlNow) && SYSTEM_INVOICE_LIVE.includes(erpStatusNow ?? '')
	);
	let prepaid = $state('');
	let initialPrepaid = 0;
	let initialItemsSum = 0;
	// «مراجعة قبل الحفظ» (SaveReview): open while a save waits to be confirmed.
	let reviewOpen = $state(false);
	// The live ERP invoice, for the review's «before» (GET /:id/erp-check).
	let invoiceNow = $state<{ serial: string | null; total: number } | null>(null);

	function itemsSum() {
		return items.reduce(
			(sum, it) => sum + (Number(it.quantity) || 1) * (Number(it.unitPrice) || 0),
			0
		);
	}

	// Once the carrier has the parcel it refuses edits — so we stop syncing to it
	// and let the operator edit LOCAL fields only. Read from the poller-saved
	// status (status_id 2 = تم الاستلام من قبل المندوب; ≥2 = in transit).
	const carrierReceived = $derived.by(() => {
		const s = order?.shipment;
		if (!s || s.carrierArchivedAt) return false;
		// An own-driver order has no carrier to have received it — and it stamps
		// the same pickedUpAt the moment it is assigned, which was reading as
		// "الوسيط استلم الطلب" on every LOCAL order in this panel.
		if (s.carrierMethod === 'LOCAL') return false;
		if (s.pickedUpAt) return true;
		const id = parseInt(String(s.alwaseetStatusId ?? ''), 10);
		if (!Number.isNaN(id) && id >= 2) return true;
		return ['DELIVERED', 'RETURNING', 'ATTENTION'].includes(s.carrierClass ?? '');
	});

	const isAlwaseet = $derived(
		order &&
			['SENT_TO_CARRIER', 'SUCCESS'].includes(order.status) &&
			Boolean(order.shipment?.trackingNumber) &&
			!carrierReceived
	);

	// Alwaseet rejects a COD price that is not a multiple of 250 IQD
	// («يجب أن يكون السعر من مضاعفات 250»). Only enforce when the edit actually
	// syncs to Alwaseet — a local-only edit has no such rule.
	const PRICE_STEP = 250;
	const priceInvalid = $derived(
		Boolean(isAlwaseet) && (Number(price) || 0) % PRICE_STEP !== 0
	);
	function roundPrice() {
		price = String(Math.round((Number(price) || 0) / PRICE_STEP) * PRICE_STEP);
		manualTotal = true; // a hand-rounded total must not be recomputed away
	}

	// Only (re)load fields when the panel opens or a different order is shown —
	// NOT when the same order's data is refreshed underneath us (30s poll / tab
	// focus), which would wipe the operator's in-progress edits.
	let loadedId: string | null = null;
	let regionRequest = 0;

	$effect(() => {
		if (!open) {
			loadedId = null;
			regionRequest++;
			baseline = '';
			return;
		}
		if (!order || order.id === loadedId) return;
		loadedId = order.id;
		invoiceNow = null;
		reviewOpen = false;
		if (order.erpInvoiceUrl && ['SETTLED', 'SUCCESS', 'UNSETTLED', 'PARTIAL'].includes(order.erpInvoiceStatus ?? '')) {
			const forId = order.id;
			void api
				.erpCheck(forId)
				.then((res) => {
					const inv = res.success ? res.data?.invoice : null;
					if (inv && loadedId === forId) invoiceNow = { serial: inv.serial, total: inv.total };
				})
				.catch(() => {
					/* the review falls back to the lines it opened with */
				});
		}
		{
			name = order.customerName ?? '';
			phone = order.customerPhone ?? '';
			phone2 = order.customerPhone2 ?? '';
			price = String(order.price ?? '');
			prepaid = Number(order.prepaidOnline) > 0 ? String(Number(order.prepaidOnline)) : '';
			initialPrice = Number(order.price) || 0;
			initialPrepaid = Number(order.prepaidOnline) || 0;
			initialDiscount = Math.max(0, Number(order.discountAmount) || 0);
			discount = initialDiscount > 0 ? String(initialDiscount) : '';
			discountTouched = false;
			// The fold preview reads the city's delivery fee.
			void loadDeliveryFees();
			address = order.fullAddress ?? '';
			notes = order.notes ?? '';
			itemsNumber = order.itemsNumber ?? 1;
			returnOrder = Boolean(order.returnOrder || order.replacement);
			invoiceLink = order.erpInvoiceStatus === 'MANUAL' ? (order.erpInvoiceUrl || order.shipment?.erpInvoiceUrl || '') : '';
			initialInvoiceLink = normalizeInvoiceUrl(invoiceLink) || '';
			erpPick = order.erpCustomerId ? { id: order.erpCustomerId, name: order.erpCustomerName || order.erpCustomerId } : null;
			onAccountOn = Boolean(order.onAccount);
			initialOnAccount = onAccountOn;
			initialErpId = order.erpCustomerId ?? null;

			let cityId: number | string | null = order.cityId ?? null;
			const cityName = order.cityName ?? '';
			if (!cityId && cityName && cities.length) {
				const found = cities.find((c) => c.nameAr === cityName || c.name === cityName);
				if (found) cityId = found.id;
			}
			city = { id: cityId, name: cityName };
			region = { id: order.regionId ?? null, name: order.regionName ?? '' };
			items = order.items ? ($state.snapshot(order.items) as OrderItem[]) : [];
			// On a dropship order a line's price is the WHOLESALER's: what they
			// pay us, not what their customer pays. Each loaded line keeps its
			// price as its share of the total, so re-pricing it (a better price
			// for the wholesaler, ORD-2026-000665) moves their cost and profit
			// and never the amount the driver collects. Only the total changes that.
			if (order.storeName === 'Dropship') {
				items = items.map((it) => ({ ...it, salePrice: it.salePrice ?? (Number(it.unitPrice) || 0) }));
			}
			driverId = order.shipment?.localDriverId ?? null;
			initialDriverId = driverId;
			deliveryFee =
				order.shipment?.localDeliveryFee == null ? '' : String(order.shipment.localDeliveryFee);
			if (order.shipment?.carrierMethod === 'LOCAL') void loadDrivers();
			// Shipping/discount = whatever the stored total has beyond the line items.
			// Sum from order.items (the source), NOT the reactive `items` we just wrote,
			// to avoid a self-referential loop inside this effect.
			const loadedSum = (order.items ?? []).reduce(
				(sum, it) => sum + (Number(it.quantity) || 1) * (Number(it.unitPrice) || 0),
				0
			);
			shippingDelta = (Number(order.price) || 0) - loadedSum;
			initialItemsSum = loadedSum;
			manualTotal = false;

			baseline = fingerprint();
			regionRequest++;
			regions = [];
			regionsLoading = false;
			if (cityId) void loadRegions(Number(cityId), order.regionId ?? null);
		}
	});

	// ---- leaving with edits in hand ------------------------------------------
	// The panel is a full-screen sheet on a phone, so it is dismissed by a back
	// gesture and by a tap on the backdrop — two easy ways to lose a rewritten
	// address. What counts as an edit is decided by comparing against the values
	// the panel opened with, not by "was anything typed": returning a field to
	// what it was is not an edit, and should not be argued with.
	let baseline = $state('');
	let confirmLeave = $state(false);

	function fingerprint() {
		return JSON.stringify({
			name,
			phone,
			phone2,
			price,
			prepaid,
			discount: discountNum,
			address,
			notes,
			itemsNumber,
			returnOrder,
			onAccountOn,
			cityId: city.id,
			cityName: city.name,
			regionId: region.id,
			regionName: region.name,
			driverId,
			deliveryFee,
			items: items.map((it) => ({
				sku: it.sku ?? '',
				name: it.name ?? '',
				quantity: Number(it.quantity) || 1,
				unitPrice: Number(it.unitPrice) || 0
			}))
		});
	}

	// Ctrl/⌘+S saves while the panel is open — on a desktop that is where the
	// hand already is, and the browser's own save-page would be no use here.
	const modKey =
		typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
	$effect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (!(e.ctrlKey || e.metaKey) || e.code !== 'KeyS') return;
			e.preventDefault();
			// Not while the review is open: its own «حفظ» (Enter) confirms it,
			// and a wholesaler's ticks must not be stepped over.
			if (!saving && !priceInvalid && !reviewOpen) requestSave();
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	const fieldsDirty = $derived(baseline !== '' && fingerprint() !== baseline);
	const erpDirty = $derived(linkChanged || pickChanged);
	const dirty = $derived(fieldsDirty || erpDirty);
	/** Only the ERP facts changed: the order's own save is skipped. */
	const onlyErp = $derived(erpDirty && baseline !== '' && !fieldsDirty);

	function requestClose() {
		if (!dirty) {
			onClose();
			return;
		}
		// A backdrop tap or Escape has already closed the sheet by the time this
		// runs; put it back so the question is asked over the edits themselves.
		open = true;
		confirmLeave = true;
	}

	function discardAndClose() {
		baseline = '';
		onClose();
	}

	$effect(() => {
		if (!open || !dirty) return;
		const warn = (e: BeforeUnloadEvent) => e.preventDefault();
		window.addEventListener('beforeunload', warn);
		return () => window.removeEventListener('beforeunload', warn);
	});

	// The carrier takes the city and the region by id, so both come off the
	// lists (SearchableSelect is pick-only; backend services/places.js checks
	// again). An order saved before that may hold a region typed by hand: it
	// is shown as it is, in red, and picked from the list before the order
	// saves again — it could not have gone to Alwaseet as it was.
	const regionTyped = $derived(Boolean(region.name) && !region.id);
	const placeProblem = $derived(
		!city.id
			? 'اختر المدينة من القائمة'
			: region.id || (!regionsLoading && regions.length === 0)
				? null
				: regionTyped
					? `المنطقة «${region.name}» ليست من قائمة الوسيط — اخترها من القائمة`
					: 'اختر المنطقة من القائمة'
	);

	async function loadRegions(cityId: number, preselectId: number | null) {
		const request = ++regionRequest;
		regionsLoading = true;
		try {
			const res = await api.getRegions(cityId);
			if (request !== regionRequest) return;
			regions = res.success && res.data ? res.data : [];
			if (preselectId) {
				const found = regions.find((r) => r.id === Number(preselectId));
				if (found) {
					const name = found.nameAr ?? found.name;
					region = { id: found.id, name };
					// Normalize only the opening region. Other fields may already have edits.
					if (baseline) baseline = JSON.stringify({ ...JSON.parse(baseline), regionId: found.id, regionName: name });
				}
			}
		} catch {
			if (request === regionRequest) regions = [];
		} finally {
			if (request === regionRequest) regionsLoading = false;
		}
	}

	function onCityChange(item: { id: number | string; name: string }) {
		region = { id: null, name: '' };
		regions = [];
		void loadRegions(Number(item.id), null);
	}

	function addItem() {
		items = [...items, { name: '', quantity: 1, unitPrice: 0 }];
	}

	function removeItem(index: number) {
		items = items.filter((_, i) => i !== index);
		recomputeItemsNumber();
		recomputeTotal();
	}

	function updateItem(index: number, field: keyof OrderItem, value: unknown) {
		items = items.map((it, i) => (i === index ? { ...it, [field]: value } : it));
		if (field === 'quantity') recomputeItemsNumber();
		if (field === 'quantity' || field === 'unitPrice' || field === 'salePrice') recomputeTotal();
	}

	function recomputeItemsNumber() {
		itemsNumber = items.reduce((sum, it) => sum + (Number(it.quantity) || 1), 0);
	}

	// Keep the total in step with the line items (items sum + shipping/discount),
	// unless the operator has unlocked manual entry.
	function recomputeTotal() {
		if (manualTotal || isOnAccount) return;
		price = String((isDropship ? saleSum() : itemsSum()) + shippingDelta);
	}

	// On a dropship order a line is priced at the WHOLESALER's price, and an
	// added one carries our shelf price as `salePrice`: the customer pays that
	// for it, so it is what the total moves by, and the wholesaler keeps the
	// difference. Lines loaded with the order have no salePrice and count at
	// their own price, as they always did.
	function saleSum() {
		return items.reduce(
			(sum, it) => sum + (Number(it.quantity) || 1) * (Number(it.salePrice ?? it.unitPrice) || 0),
			0
		);
	}

	async function resellerPrice(sku: string) {
		if (!order) return null;
		try {
			const res = await api.resellerPrices(order.id, [sku]);
			return res.success ? (res.prices[sku] ?? null) : null;
		} catch {
			return null;
		}
	}

	// Toggling manual override off snaps the total back to the derived value.
	function toggleManualTotal() {
		manualTotal = !manualTotal;
		if (!manualTotal) recomputeTotal();
	}

	async function loadDrivers() {
		// Every open, not once: a driver added at packing or in حسابات المندوبين
		// has to show up here too.
		try {
			const res = await api.listLocalDrivers();
			if (res.success) drivers = (res.data ?? []).filter((d) => d.active || d.id === driverId);
		} catch {
			/* the panel still saves everything else without the list */
		}
	}

	// What the wholesaler should hear about: the money of the order, before
	// and after. Their profit is what the customer pays in all (collected +
	// paid online) less the cost lines — delivery is the same either side.
	const fmtN = (n: number) => Math.round(n).toLocaleString('en-US');
	const profitDelta = $derived(
		(Number(price) || 0) + (Number(prepaid) || 0) - itemsSum() - (initialPrice + initialPrepaid - initialItemsSum)
	);
	// A lower collection with nothing more paid online lowers the sell price.
	// Right when the customer got a discount; wrong when they paid online.
	const collectionCutUnexplained = $derived(
		isDropship && (Number(price) || 0) < initialPrice && (Number(prepaid) || 0) <= initialPrepaid
	);

	// ---- «مراجعة قبل الحفظ» ---------------------------------------------------
	// What this save will do, read against the values the panel opened with (the
	// baseline fingerprint), the way the server will do it (PATCH /:id, then
	// edit-alwaseet and local-driver).
	type Line = { sku: string; name: string; quantity: number; unitPrice: number };
	type Base = {
		name: string; phone: string; phone2: string; price: string | number; prepaid: string | number;
		discount: number; address: string; notes: string; itemsNumber: number; returnOrder: boolean;
		cityName: string; regionName: string; driverId: string | null; deliveryFee: string | number; items: Line[];
	};
	const base = $derived.by((): Base | null => {
		try {
			return baseline ? (JSON.parse(baseline) as Base) : null;
		} catch {
			return null;
		}
	});
	const lineKey = (l: Line) => (l.sku || '').trim().toLowerCase() || `#${(l.name || '').trim()}`;
	function lineLabel(l: Line) {
		const sku = (l.sku || '').trim();
		const nm = (l.name || '').trim();
		const short = nm.length > 30 ? `${nm.slice(0, 29)}…` : nm;
		return sku ? (short ? `${sku} · ${short}` : sku) : short || 'منتج';
	}
	function diffLines(before: Line[], after: Line[]): ReviewItem[] {
		const out: ReviewItem[] = [];
		const left = new Map<string, Line[]>();
		for (const l of before) left.set(lineKey(l), [...(left.get(lineKey(l)) ?? []), l]);
		for (const l of after) {
			const prev = left.get(lineKey(l))?.shift();
			if (!prev) {
				out.push({ kind: 'add', text: `${lineLabel(l)} × ${l.quantity} · ${formatPrice(l.unitPrice)}` });
				continue;
			}
			const parts: string[] = [];
			if (prev.quantity !== l.quantity) parts.push(`الكمية ${prev.quantity} ← ${l.quantity}`);
			if (prev.unitPrice !== l.unitPrice) parts.push(`السعر ${formatPrice(prev.unitPrice)} ← ${formatPrice(l.unitPrice)}`);
			if (parts.length) out.push({ kind: 'change', text: `${lineLabel(l)}: ${parts.join('، ')}` });
		}
		for (const pool of left.values()) for (const l of pool) out.push({ kind: 'remove', text: `${lineLabel(l)} × ${l.quantity}` });
		return out;
	}

	const review = $derived.by(() => {
		const b = base;
		const changes: ReviewChange[] = [];
		const effects: ReviewEffect[] = [];
		if (!order || !b) return { changes, items: [] as ReviewItem[], effects };
		const text = (v: unknown) => {
			const t = String(v ?? '').trim();
			return t || '—';
		};
		const money = (v: unknown) => `${formatPrice(Number(v) || 0)} د.ع`;
		const add = (label: string, before: string, after: string) => {
			if (before !== after) changes.push({ label, old: before, new: after });
		};
		const priceLabel = isDropship ? 'يحصّله المندوب' : isOnAccount ? 'يُحصّل (التوصيل فقط)' : 'المجموع الكلي';
		add('الاسم', text(b.name), text(name));
		add('الهاتف', text(b.phone), text(phone));
		add('الهاتف الثاني', text(b.phone2), text(phone2));
		add('المدينة', text(b.cityName), text(city.name));
		add('المنطقة', text(b.regionName), text(region.name));
		add('العنوان', text(b.address), text(address));
		add('الملاحظات', text(b.notes), text(notes));
		add(priceLabel, money(b.price), money(price));
		if (isDropship) add('المدفوع للموزع أونلاين', money(b.prepaid), money(prepaid));
		add('خصم الفاتورة', money(b.discount), money(discountNum));
		add('القطع', String(Number(b.itemsNumber) || 0), String(Number(itemsNumber) || 0));
		add('استبدال', b.returnOrder ? 'نعم' : 'لا', returnOrder ? 'نعم' : 'لا');

		const now: Line[] = items
			.filter((it) => (it.name ?? '').trim() || (it.sku ?? '').trim())
			.map((it) => ({ sku: it.sku ?? '', name: it.name ?? '', quantity: Number(it.quantity) || 1, unitPrice: Number(it.unitPrice) || 0 }));
		const lineChanges = diffLines(b.items ?? [], now);
		const goods = (ls: Line[]) => ls.reduce((t, l) => t + l.quantity * l.unitPrice, 0);
		if (isDropship) add('ثمن البضاعة (للموزع)', money(goods(b.items ?? [])), money(goods(now)));

		const moved = (...labels: string[]) => changes.some((c) => labels.includes(c.label));
		const priceMoved = moved(priceLabel);

		// The ERP invoice follows the lines and the discount: walked back,
		// rewritten, settled again — the server does it before saving the order.
		if (hasErpInvoice && (lineChanges.length || moved('خصم الفاتورة'))) {
			const before = invoiceNow?.total ?? goods(b.items ?? []) - (Number(b.discount) || 0);
			const after = goods(now) - discountNum;
			effects.push({
				icon: 'erp',
				title: `فاتورة الـERP${invoiceNow?.serial ? ` ${invoiceNow.serial}` : ''}`,
				detail: 'تُفكّ وتُعدَّل ثم تُرحَّل من جديد',
				figure: Math.round(before) !== Math.round(after) ? { old: formatPrice(before), new: `${formatPrice(after)} د.ع` } : null
			});
		}

		// Alwaseet takes the name, phone, place, address, notes, pieces and amount.
		const toCarrier = changes
			.filter((c) => ['الاسم', 'الهاتف', 'المدينة', 'المنطقة', 'العنوان', 'الملاحظات', 'القطع', priceLabel].includes(c.label))
			.map((c) => (c.label === priceLabel ? 'المبلغ' : c.label));
		if (toCarrier.length && !isLocal) {
			const tracking = order.shipment?.trackingNumber;
			if (isAlwaseet) {
				effects.push({
					icon: 'carrier',
					title: `الوسيط${tracking ? ` · ${tracking}` : ''}`,
					detail: `يتعدّل عنده: ${toCarrier.join('، ')}${order.shipment?.carrierMethod === 'OFFICIAL' ? ' — ويُطبع وصله الجديد' : ''}`,
					figure: priceMoved ? { old: formatPrice(b.price), new: `${formatPrice(price)} د.ع` } : null
				});
			} else if (carrierReceived) {
				effects.push({
					icon: 'carrier',
					warn: true,
					title: 'الوسيط استلم الطرد',
					detail: 'يُحفظ هنا فقط — لا يتغيّر شيء عند الوسيط'
				});
			}
		}

		// Our own driver: a move to another driver, or a WhatsApp to the one
		// holding it — and the label on the parcel, while it is still out.
		const settled = Boolean(order.shipment?.settledAt);
		const holder = order.shipment?.localDriverName || 'المندوب';
		const driverMoved = isLocal && Boolean(driverId) && (b.driverId ?? null) !== (driverId ?? null);
		if (driverMoved) {
			const next = drivers.find((d) => d.id === driverId)?.name || 'المندوب الجديد';
			add('أجرة المندوب', money(b.deliveryFee), money(deliveryFee));
			effects.push({
				icon: 'handover',
				title: `يُسلَّم إلى ${next}`,
				detail: `بدل ${holder} — يصله واتساب بالطلب، وتنتقل معه الذمة`
			});
		} else if (isLocal && order.shipment?.localDriverId && !settled) {
			const told = changes.filter((c) => [priceLabel, 'الهاتف', 'الهاتف الثاني', 'العنوان'].includes(c.label));
			if (told.length) {
				effects.push({
					icon: 'driver',
					title: holder,
					detail: `يصله واتساب بالتعديل: ${told.map((c) => (c.label === priceLabel ? 'المبلغ' : c.label)).join('، ')}`
				});
			}
		}
		const labelOut =
			isLocal && !settled && order.status === 'SENT_TO_CARRIER' &&
			!['DELIVERED', 'RETURNING'].includes(order.shipment?.carrierClass ?? '');
		if (labelOut && (driverMoved || moved(priceLabel, 'الهاتف', 'الهاتف الثاني', 'العنوان', 'الاسم', 'المدينة', 'المنطقة', 'القطع', 'استبدال'))) {
			effects.push({ icon: 'print', title: 'ملصق جديد', detail: 'يُطبع على طابعة الفرع — بدّل الملصق على الطرد' });
		}

		// Whose account the invoice is on.
		if (pickChanged) {
			effects.push({
				icon: 'account',
				title: 'حساب الفاتورة',
				detail: erpPick ? `تُسجَّل الفاتورة على حساب ${erpPick.name}` : 'تُسجَّل الفاتورة على حساب الفرع'
			});
		}
		if (linkChanged) {
			effects.push({
				icon: 'account',
				title: 'فاتورة يدوية',
				detail: invoiceLinkNorm
					? replacingSystemInvoice
						? 'يُربط الطلب بفاتورة يدوية — ألغِ فاتورة النظام القديمة بعدها'
						: 'يُربط الطلب بفاتورة يدوية في الـERP'
					: 'يُزال رابط الفاتورة اليدوية'
			});
		}
		if (onAccountOn !== initialOnAccount) {
			effects.push({
				icon: 'account',
				title: 'على الحساب',
				detail: onAccountOn ? 'البضاعة على حساب الموزع شهرياً — يُحصّل التوصيل فقط' : 'يعود طلباً عادياً يُحصّل ثمنه'
			});
		}
		return { changes, items: lineChanges, effects };
	});

	function requestSave() {
		if (!order || reviewOpen) return;
		// Before the reseller's confirmation: a save the place would sink is
		// not one to ask them about.
		if (placeProblem && !onlyErp) {
			toast.error(placeProblem);
			document.getElementById(city.id ? 'edit-region' : 'edit-city')?.focus();
			return;
		}
		if (discountProblem && !onlyErp) {
			toast.error(discountProblem);
			document.getElementById('edit-discount')?.focus();
			return;
		}
		if (dirty || review.effects.length || (isDropship && !onlyErp)) {
			reviewOpen = true;
			return;
		}
		void save();
	}

	async function save(resellerAck = false) {
		if (!order) return;
		if (invoiceLinkBad) {
			toast.error('رابط الفاتورة غير صالح — الصق رابط صفحة الفاتورة في الـERP أو رقمها');
			return;
		}
		// Decided once, here: each ERP call below moves its own starting value,
		// and these deriveds read afterwards would say nothing changed — which
		// sent a link-only save on into the full one.
		const doLink = linkChanged;
		const doPick = pickChanged;
		const doOnAccount = onAccountOn !== initialOnAccount;
		if (onAccountOn && doOnAccount && !erpPick) {
			toast.error('اختر حساب الموزع في الـERP — طلب «على الحساب» لا يُفوتر على الفرع');
			erpSearchOpen = erpDebtorEditable;
			return;
		}
		const erpOnly = onlyErp;
		const linkTo = invoiceLinkNorm ?? '';
		const pickTo = erpPick;
		const replacing = replacingSystemInvoice;
		saving = true;
		const payload: Record<string, unknown> = {
			...(isDropship ? { resellerAck } : {}),
			customerName: name,
			price,
			customerPhone: phone,
			customerPhone2: phone2,
			cityId: city.id,
			cityName: city.name,
			regionId: region.id || null,
			regionName: region.name || null,
			fullAddress: address,
			itemsNumber,
			notes,
			returnOrder
		};
		// Drop rows with neither a name nor a SKU — they'd be stored as
		// 'Unspecified' placeholders.
		const lineItems = items
			.filter((it) => (it.name ?? '').trim() || (it.sku ?? '').trim())
			.map((it) => ({
				...it,
				unitPrice: Number(it.unitPrice) || 0,
				quantity: Number(it.quantity) || 1
			}));
		// The invoice's discount goes with the lines, never to the carrier: it
		// is ours and the ERP's, like they are. Null for none. Only when typed:
		// the rounding fold is the server's to work out from the saved total.
		const discountField =
			showDiscount && discountTouched ? { discountAmount: discountNum || null } : {};
		try {
			// The ERP facts first: each has its own refusal, and a refused link
			// should stop the save before the order's fields have changed.
			if (doLink) {
				await api.setErpInvoiceLink(order.id, linkTo);
				initialInvoiceLink = linkTo;
			}
			if (doPick) {
				await api.setOrderErpCustomer(order.id, pickTo?.id ?? null, pickTo?.name ?? null);
				initialErpId = pickTo?.id ?? null;
			}
			// After the account (the server needs it on the order), before the
			// amount: a refusal here leaves the total as it was.
			if (doOnAccount) {
				await api.setOrderOnAccount(order.id, onAccountOn);
				initialOnAccount = onAccountOn;
			}
			if (erpOnly) {
				reviewOpen = false;
				toast.success(
					doLink
						? linkTo
							? replacing
								? 'حُفظ رابط الفاتورة — ألغِ فاتورة النظام القديمة من صفحة الطلب'
								: 'حُفظ رابط الفاتورة اليدوية'
							: 'أُزيل رابط الفاتورة'
						: pickTo
							? `ستُسجّل الفاتورة على حساب ${pickTo.name}`
							: 'ستُسجّل الفاتورة على حساب الفرع'
				);
				baseline = '';
				onClose();
				onSaved();
				return;
			}
			let driverNotified = false;
			let labelReprinted = false;
			let invoiceSync: ApiResponse<Order>['invoiceSync'] = null;
			if (isAlwaseet) {
				// The carrier edit carries no line items, so they go through the
				// ordinary save first: that is also where the ERP invoice is
				// rewritten, and a refusal there (a paid invoice, an unknown SKU)
				// must stop the carrier from getting a total built on the new lines.
				// The paid-online figure rides with the lines: the carrier has no
				// such field, and Genelog reads it from this order, not Alwaseet.
				const res = await api.update(order.id, {
					items: lineItems,
					...discountField,
					...(isDropship ? { resellerAck, prepaidOnline: Number(prepaid) || null } : {})
				});
				invoiceSync = res.invoiceSync ?? null;
				await api.editAlwaseet(order.id, payload);
			} else {
				payload.items = lineItems;
				Object.assign(payload, discountField);
				if (isDropship) payload.prepaidOnline = Number(prepaid) || null;
				const res = await api.update(order.id, payload);
				driverNotified = Boolean(res.driverNotified);
				labelReprinted = Boolean(res.labelReprinted);
				invoiceSync = res.invoiceSync ?? null;
			}
			// Separate call on purpose: the driver lives on the shipment, not on the
			// submission the payload above writes, and it has its own refusal rule.
			if (isLocal && driverId && driverId !== initialDriverId) {
				const fee = deliveryFee.trim() === '' ? null : Number(deliveryFee) || 0;
				const res = await api.setLocalDriver(order.id, driverId, fee);
				if (res.success) initialDriverId = driverId;
			}
			if (invoiceSync && !invoiceSync.settled) {
				toast.warning('تم الحفظ وعُدّلت فاتورة الـERP، لكنها لم تُرحّل', {
					description: invoiceSync.settleError ?? undefined
				});
			} else if (carrierReceived) {
				toast.success('تم الحفظ محلياً — الوسيط استلم الطلب ولم يُعدّل فيه');
			} else if (labelReprinted) {
				// The old label on the parcel now shows the old facts — the amount
				// above all — so the swap has to be said, not just done.
				toast.success('تم الحفظ — طُبع ملصق جديد، بدّل الملصق القديم على الطرد', {
					description: driverNotified ? 'وتم إشعار المندوب بالتعديل' : undefined,
					duration: 8000
				});
			} else if (driverNotified) {
				toast.success('تم الحفظ — وتم إشعار المندوب بالتعديل');
			} else if (invoiceSync) {
				toast.success('تم الحفظ — وعُدّلت فاتورة الـERP');
			} else {
				toast.success('تم الحفظ');
			}
			// Saved — nothing left to guard on the way out.
			reviewOpen = false;
			baseline = '';
			onClose();
			onSaved();
		} catch (err) {
			// Back to the panel with the reason; the edits are still there.
			reviewOpen = false;
			toast.error((err as Error).message);
		} finally {
			saving = false;
		}
	}
</script>

<Sheet bind:open onOpenChange={(v) => !v && requestClose()}>
	<!-- Desktop-first: a wide sheet with two columns that scroll on their own —
	     who and where on the right, what and how much on the left, the money
	     pinned under the lines it adds up. A phone gets the same sections as one
	     stacked column. -->
	<SheetContent
		side="bottom"
		class="h-[100dvh] max-h-[100dvh] gap-0 border-t border-border/60 bg-background/95 p-0 backdrop-blur-2xl sm:mx-auto sm:max-w-2xl sm:rounded-t-3xl lg:h-[94dvh] lg:max-w-[1180px] lg:overflow-hidden lg:rounded-t-[28px] lg:border-x"
		showCloseButton={false}
	>
		<!-- Header: what is being edited, what a save will reach, and save. -->
		<div class="sticky top-0 z-20 flex shrink-0 items-center gap-3 border-b border-border/40 bg-card/85 px-4 py-3 shadow-xs backdrop-blur-2xl backdrop-saturate-200 supports-[backdrop-filter]:bg-card/75 lg:px-6 lg:py-4">
			<Button
				variant="ghost"
				class="apple-press h-9 shrink-0 px-2 text-sm font-bold text-primary hover:bg-primary/10 hover:text-primary [&_svg]:size-4.5"
				onclick={requestClose}
			>
				<ChevronRight class="rotate-180 lg:hidden" />
				<X class="hidden lg:block" />
				<span class="lg:hidden">رجوع</span><span class="hidden lg:inline">إغلاق</span>
			</Button>

			<div class="min-w-0 flex-1 text-center lg:text-start">
				<h2 class="truncate text-base font-bold lg:text-lg">
					تعديل الطلب
					{#if order}<span class="text-muted-foreground ms-1 font-mono text-sm font-semibold" dir="ltr">{orderLabel(order)}</span>{/if}
				</h2>
				{#if order}
					<p class="text-muted-foreground hidden truncate text-xs font-semibold lg:block">
						{order.customerName || '—'}{order.cityName ? ` · ${order.cityName}` : ''}
					</p>
				{/if}
			</div>

			<!-- What a save reaches beyond this app. Desktop only: on a phone the
			     banner and the hint inside the sections say it. -->
			<div class="hidden shrink-0 flex-wrap items-center justify-end gap-1.5 lg:flex">
				{#if dirty}
					<span class="chip border-primary/30 bg-primary/10 text-primary"><span class="size-1.5 rounded-full bg-current"></span> غير محفوظ</span>
				{/if}
				{#if isAlwaseet}
					<span class="chip border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300"><Truck class="size-3.5" /> يُحدَّث لدى الوسيط</span>
				{:else if carrierReceived}
					<span class="chip border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"><Truck class="size-3.5" /> الوسيط استلم — محلي فقط</span>
				{/if}
				{#if isDropship}
					<span class="chip border-elak/40 bg-elak/10 text-elak dark:border-elak-mint/40 dark:bg-elak-mint/10 dark:text-elak-mint"><Store class="size-3.5" /> طلب موزّع</span>
				{/if}
				{#if isLocal}
					<span class="chip border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"><Bike class="size-3.5" /> مندوب محلي</span>
				{/if}
				{#if hasErpInvoice}
					<span class="chip border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"><ReceiptText class="size-3.5" /> الفاتورة تتحدّث مع المنتجات</span>
				{/if}
			</div>

			<Button
				class="apple-press h-9 min-w-[76px] shrink-0 rounded-full bg-primary px-4 text-xs font-bold text-primary-foreground shadow-xs ring-1 ring-white/20 ring-inset lg:h-10 lg:px-5 lg:text-sm"
				onclick={requestSave}
				disabled={saving || priceInvalid}
			>
				{saving ? '…' : 'حفظ'}
				<kbd class="hidden rounded border border-white/25 px-1 font-sans text-[10px] font-semibold opacity-70 lg:inline" dir="ltr">{modKey}+S</kbd>
			</Button>
		</div>

		{#if carrierReceived}
			<!-- The carrier already has the parcel; edits here stay local. -->
			<div class="mx-4 mt-4 flex shrink-0 items-start gap-2 rounded-2xl border-2 border-amber-500 bg-amber-500/10 p-3 text-amber-700 dark:text-amber-300 lg:mx-6">
				<AlertTriangle class="mt-0.5 size-5 shrink-0" />
				<p class="text-sm font-bold leading-relaxed">
					الوسيط استلم الطلب — لا يمكن تعديله لدى الوسيط. أي تعديل هنا محلي فقط ولن
					يصل إلى الوسيط.
				</p>
			</div>
		{/if}

		<div class="min-h-0 flex-1 overflow-y-auto lg:grid lg:grid-cols-[400px_minmax(0,1fr)] lg:overflow-hidden">
			<!-- ── Right column: who, where, how ───────────────────────────── -->
			<div class="space-y-4 p-4 lg:min-h-0 lg:overflow-y-auto lg:border-l lg:border-border/50 lg:p-6">
				<section class="section relative z-40">
					<h3 class="ep-title"><User class="size-3.5" /> الزبون</h3>
					<div class="space-y-1.5">
						<Label for="edit-name" class="text-xs font-semibold">اسم الزبون</Label>
						<Input id="edit-name" bind:value={name} class="ep-field" />
					</div>
					<div class="grid grid-cols-2 gap-3">
						<div class="space-y-1.5">
							<Label for="edit-phone" class="text-xs font-semibold">رقم الهاتف</Label>
							<Input id="edit-phone" type="tel" inputmode="tel" bind:value={phone} dir="ltr" class="ep-field tabular-nums" />
						</div>
						<div class="space-y-1.5">
							<Label for="edit-phone2" class="text-xs font-semibold">هاتف إضافي</Label>
							<Input id="edit-phone2" type="tel" inputmode="tel" bind:value={phone2} dir="ltr" class="ep-field tabular-nums" />
						</div>
					</div>
				</section>

				<section class="section relative z-30">
					<h3 class="ep-title"><MapPin class="size-3.5" /> العنوان والتوصيل</h3>
					<div class="grid grid-cols-2 gap-3">
						<div class="space-y-1.5">
							<Label for="edit-city" class="text-xs font-semibold">المدينة</Label>
							<!-- All 18, the most-ordered first (GET /admin/shipments/cities) -->
							<SearchableSelect id="edit-city" items={cities} bind:value={city} onSelect={onCityChange} limit={Infinity} />
						</div>
						<div class="space-y-1.5">
							<Label for="edit-region" class="text-xs font-semibold">المنطقة</Label>
							{#if city.id}
								<SearchableSelect
									id="edit-region"
									items={regions}
									bind:value={region}
									placeholder={regionsLoading ? 'جاري التحميل…' : 'ابحث…'}
									disabled={regionsLoading || regions.length === 0}
									invalid={regionTyped}
								/>
								{#if regionTyped && !regionsLoading}
									<p class="text-destructive text-[11px] font-semibold leading-4">
										مكتوبة يدوياً وليست من قائمة الوسيط — اخترها من القائمة
									</p>
								{/if}
							{:else}
								<Input disabled placeholder="اختر المدينة أولاً" class="rounded-xl border-border/60" />
							{/if}
						</div>
					</div>
					<div class="space-y-1.5">
						<Label for="edit-address" class="text-xs font-semibold">العنوان التفصيلي</Label>
						<Textarea
							id="edit-address"
							bind:value={address}
							rows={2}
							placeholder="المنطقة، الزقاق، الدار…"
							class="ep-field min-h-0 resize-none"
						/>
					</div>
				</section>

				<!-- LOCAL delivery — which of our drivers is carrying it -->
				{#if isLocal}
					<section class="space-y-3 rounded-2xl border border-cyan-500/40 bg-cyan-500/[0.07] p-4 shadow-sm ring-1 ring-cyan-500/15 ring-inset">
						<h3 class="ep-title"><Bike class="size-3.5 text-cyan-600 dark:text-cyan-400" /> المندوب المحلي</h3>

						{#if driverLocked}
							<p class="flex items-start gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-[11px] font-bold text-amber-700 dark:text-amber-300">
								<AlertTriangle class="size-3.5 shrink-0" />
								تمت تسوية حساب هذا الطلب مع {order?.shipment?.localDriverName || 'المندوب'} — ألغِ التسوية أولاً لتغيير المندوب.
							</p>
						{:else}
							<DriverPicker bind:drivers bind:selected={driverId} class="max-h-72" />
							{#if driverId && driverId !== initialDriverId}
								<p class="text-[11px] font-bold text-cyan-700 dark:text-cyan-300">
									سيُنقل الطلب من {order?.shipment?.localDriverName || 'غير محدد'} إلى
									{drivers.find((d) => d.id === driverId)?.name} عند الحفظ — وتنتقل معه الذمة.
								</p>

								<!-- Repricing lives here: a new driver is the only moment the
								     fee is genuinely in question, and the ledger is
								     (total − fee), so both belong together. -->
								<div class="grid grid-cols-2 gap-2 border-t border-cyan-500/20 pt-3">
									<div class="space-y-1.5">
										<Label for="edit-driver-fee" class="text-[11px] font-bold text-muted-foreground">
											أجور التوصيل (د.ع)
										</Label>
										<Input
											id="edit-driver-fee"
											type="number"
											inputmode="numeric"
											bind:value={deliveryFee}
											placeholder={String(driverFeeFor(order))}
											class="rounded-xl border-cyan-500/30 bg-background/70 font-bold tabular-nums"
										/>
									</div>
									<div class="space-y-1.5">
										<Label for="edit-driver-total" class="text-[11px] font-bold text-muted-foreground">
											المجموع الكلي (د.ع)
										</Label>
										<Input
											id="edit-driver-total"
											type="number"
											inputmode="numeric"
											bind:value={price}
											oninput={() => (manualTotal = true)}
											class="rounded-xl border-cyan-500/30 bg-background/70 font-bold tabular-nums"
										/>
									</div>
								</div>
								<p class="text-[11px] text-muted-foreground">
									يبقى بذمة المندوب: <span class="font-bold tabular-nums">
										{((Number(price) || 0) - (Number(deliveryFee) || 0)).toLocaleString('en-US')} د.ع
									</span>
									— المجموع ناقص أجوره.
								</p>
							{/if}
						{/if}
					</section>
				{/if}

				<section class="section">
					<Label for="edit-notes" class="ep-title"><StickyNote class="size-3.5" /> ملاحظات الطلب</Label>
					<Textarea id="edit-notes" bind:value={notes} rows={3} class="ep-field resize-none" />
				</section>

				{#if canLinkInvoice || erpDebtorEditable || erpStatusNow === 'QUEUED' || erpStatusNow === 'PROCESSING' || systemInvoiceReady || replacedCancelled}
					<!-- The ERP invoice: a hand-made one's link, and whose account the
					     system's will go on. Saved with the panel, each through its own
					     endpoint. -->
					<section class="section">
						<h3 class="ep-title"><ReceiptText class="size-3.5" /> فاتورة الـERP</h3>
						{#if systemInvoiceReady}
							<!-- The system's own invoice, raised and filled. Said here, not
							     on the order page (2026-11-18): the dock's «فاتورة ERP» is
							     how it is opened day to day. -->
							<div class="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
								<ReceiptText class="size-4 shrink-0" />
								<span class="min-w-0 flex-1">فاتورة النظام جاهزة</span>
								<!-- Only SETTLED proves the ERP posted it. A plain SUCCESS had
								     nothing to settle, or predates auto-settling. -->
								{#if erpStatusNow === 'SETTLED'}
									<span class="shrink-0 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[11px] text-white dark:bg-emerald-500">تم ترحيلها تلقائياً</span>
								{/if}
								<a
									href={erpUrlNow}
									target="_blank"
									rel="noopener"
									class="shrink-0 rounded-lg px-2 py-1 text-emerald-800 underline-offset-2 hover:bg-emerald-500/15 hover:underline dark:text-emerald-300"
								>
									فتح
								</a>
							</div>
						{/if}
						{#if replacedCancelled}
							<a
								href={order?.erpReplacedInvoiceUrl}
								target="_blank"
								rel="noopener"
								class="text-muted-foreground flex items-center gap-1.5 text-xs hover:underline"
							>
								<Check class="size-3.5 shrink-0" /> فاتورة النظام المستبدلة ملغاة
							</a>
						{/if}
						{#if canLinkInvoice}
							<div class="space-y-1.5">
								<Label for="edit-invoice-link" class="text-xs font-bold">
									رابط فاتورة يدوية <span class="text-muted-foreground font-semibold">(اختياري)</span>
								</Label>
								{#if pointAtInvoice && !invoiceLinkNorm}
									<!-- Sent here by the chat, which caught the link where it does
									     not belong. Points until something is pasted. -->
									<div class="flex animate-bounce items-center gap-1.5 text-xs font-black text-violet-700 dark:text-violet-300">
										الصق الرابط هنا <ArrowDown class="size-3.5" />
										<span class="text-muted-foreground font-semibold" dir="ltr">Ctrl+V</span>
									</div>
								{/if}
								<Input
									id="edit-invoice-link"
									type="text"
									dir="ltr"
									inputmode="url"
									autocomplete="off"
									placeholder={INVOICE_URL_HINT}
									bind:value={invoiceLink}
									class="ep-field text-left {invoiceLinkBad ? 'border-rose-500/70' : ''} {pointAtInvoice && !invoiceLinkNorm ? 'animate-pulse ring-2 ring-violet-500' : ''}"
								/>
								{#if invoiceLinkBad}
									<p class="text-xs font-semibold text-rose-600 dark:text-rose-400">رابط غير صالح — الصق رابط صفحة الفاتورة في الـERP أو رقمها</p>
								{:else if replacingSystemInvoice}
									<p class="flex items-start gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
										<AlertTriangle class="mt-0.5 size-3.5 shrink-0" />
										<span>سيحلّ رابطك محل فاتورة النظام. فاتورة النظام تبقى في الـERP — ألغِها بعد الحفظ حتى لا تُحسب مرتين.</span>
									</p>
								{:else if invoiceLinkNorm && ['PENDING_REVIEW', 'APPROVED'].includes(order?.status ?? '')}
									<p class="text-xs font-semibold text-emerald-700 dark:text-emerald-400">لن تُنشأ فاتورة عند التجهيز — هذه هي فاتورة الطلب</p>
								{:else if !invoiceLinkNorm && initialInvoiceLink}
									<p class="text-muted-foreground text-xs font-semibold">سيُزال الرابط عند الحفظ</p>
								{/if}
							</div>
						{:else if erpStatusNow === 'QUEUED' || erpStatusNow === 'PROCESSING'}
							<p class="text-muted-foreground text-xs font-semibold">فاتورة النظام قيد الإنشاء — يمكن إضافة رابط يدوي بعد انتهائها</p>
						{/if}
						{#if erpDebtorEditable && !invoiceLinkNorm}
							<div class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
								<span class="text-muted-foreground">تُسجّل الفاتورة على</span>
								<span class="font-bold">{erpPick ? `حساب ${erpPick.name}` : 'حساب الفرع'}</span>
								<button
									type="button"
									onclick={() => (erpSearchOpen = true)}
									class="rounded-lg px-2 py-1 font-bold text-violet-700 hover:bg-violet-500/10 dark:text-violet-300"
								>
									{erpPick ? 'تغيير' : 'اختيار حساب الزبون'}
								</button>
								{#if erpPick && !isOnAccount}
									<button
										type="button"
										onclick={() => (erpPick = null)}
										class="rounded-lg px-2 py-1 font-bold hover:bg-black/5 dark:hover:bg-white/5"
									>
										حساب الفرع
									</button>
								{/if}
							</div>
						{/if}
					</section>
					<ErpCustomerSearchDialog
						bind:open={erpSearchOpen}
						initialQuery={name}
						currentId={erpPick?.id ?? null}
						onPick={(m) => (erpPick = { id: m.id, name: m.name })}
					/>
				{/if}

				{#if canToggleOnAccount}
					<!-- Monthly distributors: the goods on their ERP account, only the
					     delivery collected. Set here when the new-order form missed it. -->
					<button
						type="button"
						role="switch"
						aria-checked={onAccountOn}
						onclick={toggleOnAccount}
						class="apple-press flex w-full items-center justify-between gap-3 rounded-2xl border p-4 text-start shadow-xs ring-1 ring-inset transition-colors
							{onAccountOn
								? 'border-foreground/25 bg-foreground/[0.06] text-foreground ring-foreground/10'
								: 'border-border/60 bg-card/65 text-muted-foreground ring-white/10 hover:bg-card'}"
					>
						<div class="flex items-center gap-3">
							<span class="grid size-9 place-items-center rounded-xl {onAccountOn ? 'bg-foreground/10' : 'bg-muted'}">
								<Wallet class="size-4.5" />
							</span>
							<div>
								<div class="text-sm font-bold text-foreground">على الحساب — يحصّل التوصيل فقط</div>
								<div class="text-xs text-muted-foreground">
									{onAccountOn && erpPick ? `البضاعة على ${erpPick.name} شهرياً` : 'موزع يسدّد البضاعة شهرياً على حسابه في الـERP'}
								</div>
							</div>
						</div>
						<span class="relative h-6 w-10 shrink-0 rounded-full transition-colors {onAccountOn ? 'bg-emerald-600' : 'bg-black/15 dark:bg-white/20'}">
							<span class="absolute top-0.5 size-5 rounded-full bg-white shadow transition-all {onAccountOn ? 'start-[1.125rem]' : 'start-0.5'}"></span>
						</span>
					</button>
				{/if}

				<button
					type="button"
					onclick={() => (returnOrder = !returnOrder)}
					aria-pressed={returnOrder}
					class="apple-press flex w-full items-center justify-between gap-3 rounded-2xl border p-4 text-start shadow-xs ring-1 ring-inset transition-colors
						{returnOrder
							? 'border-orange-500/50 bg-orange-500/10 text-orange-700 ring-orange-500/20 dark:text-orange-300'
							: 'border-border/60 bg-card/65 text-muted-foreground ring-white/10 hover:bg-card'}"
				>
					<div class="flex items-center gap-3">
						<span class="grid size-9 place-items-center rounded-xl {returnOrder ? 'bg-orange-500/15' : 'bg-muted'}">
							<Repeat class="size-4.5" />
						</span>
						<div>
							<div class="text-sm font-bold text-foreground">طلب استبدال</div>
							<div class="text-xs text-muted-foreground">تفعيل عند إرجاع أو استبدال بضاعة</div>
						</div>
					</div>
					<span
						class="relative h-6 w-10 shrink-0 rounded-full transition-colors {returnOrder ? 'bg-orange-500' : 'bg-border'}"
					>
						<span
							class="absolute top-0.5 size-5 rounded-full bg-white shadow-sm transition-[inset-inline-start] duration-200 {returnOrder ? 'start-[18px]' : 'start-0.5'}"
						></span>
					</span>
				</button>
			</div>

			<!-- ── Left column: the lines, and the money they add up to ────────── -->
			<div class="flex flex-col gap-4 px-4 pb-12 lg:min-h-0 lg:overflow-y-auto lg:p-6 lg:pb-0">
				<!-- Shown in the carrier edit too: the lines are ours and the ERP
				     invoice's, never the carrier's, and the save rewrites the
				     invoice to match (PATCH /:id). -->
				<section class="section relative z-20">
					<div class="flex items-center justify-between gap-2">
						<h3 class="ep-title"><Package class="size-3.5" /> المنتجات <span class="tabular-nums">({items.length})</span>
							{#if isDropship}<span class="border-elak/40 bg-elak/10 text-elak dark:border-elak-mint/40 dark:bg-elak-mint/10 dark:text-elak-mint rounded-full border px-2 py-0.5 text-[10px] font-extrabold">السعر = سعر الموزع</span>{/if}
						</h3>
						<Button type="button" variant="ghost" size="sm" class="apple-press hidden h-8 rounded-lg px-2.5 text-xs font-bold text-primary hover:bg-primary/10 lg:inline-flex" onclick={addItem}>
							<Plus class="size-3.5" /> إضافة منتج
						</Button>
					</div>
					{#if isDropship}
						<!-- The confusion this answers: an operator typed a lower line
						     price meaning a cheaper sale for the customer. -->
						<p class="text-elak dark:text-elak-mint text-[11px] font-semibold leading-relaxed">
							سعر المنتج هنا هو ما يدفعه الموزع لنا، وتعديله يغيّر ربح الموزع فقط. ما يدفعه الزبون يُعدّل من «يحصّله المندوب من الزبون» في الأسفل.
						</p>
					{/if}
					{#if hasErpInvoice && order}
						{#key order.id}<EditInvoiceHint />{/key}
					{/if}
					<div class="space-y-2">
						{#each items as item, i (i)}
							<EditItemRow
								{item}
								resellerPrice={isDropship ? resellerPrice : undefined}
								keepSaved
								onChange={(field, value) => updateItem(i, field, value)}
								onRemove={() => removeItem(i)}
							/>
						{/each}
						{#if items.length === 0}
							<p class="text-muted-foreground rounded-xl border border-dashed py-6 text-center text-xs font-semibold">لا منتجات في هذا الطلب</p>
						{/if}
					</div>
					<Button type="button" variant="outline" size="sm" class="apple-press w-full rounded-xl border-dashed border-primary/40 font-bold text-primary hover:bg-primary/5" onclick={addItem}>
						<Plus class="size-4" /> إضافة منتج
					</Button>
				</section>

				{#if isDropship && order}
					<!-- A wholesaler's order: the money is theirs. What their
					     customer paid them online is the figure that tells a
					     lower collection apart from a lower sell price. -->
					<section class="border-elak/35 bg-elak/[0.06] ring-elak/15 dark:border-elak-mint/35 dark:bg-elak-mint/[0.07] dark:ring-elak-mint/15 space-y-3 rounded-2xl border p-4 shadow-sm ring-1 ring-inset">
						<h3 class="ep-title">
							<Store class="text-elak dark:text-elak-mint size-3.5" />
							طلب موزّع — {order.resellerName || 'موزع'}
							{#if order.resellerPhone}<span class="font-bold tabular-nums" dir="ltr">{order.resellerPhone}</span>{/if}
						</h3>
						<p class="text-elak dark:text-elak-mint text-[11px] font-semibold leading-relaxed">
							أي تعديل على المبلغ أو المنتجات يغيّر حساب الموزع ويظهر له. اتفق معه أولاً، وأبلغه بعد الحفظ.
						</p>
						<div class="grid grid-cols-2 gap-3">
							<div class="space-y-1.5">
								<Label for="edit-prepaid" class="text-[11px] font-bold text-muted-foreground">
									المدفوع للموزع أونلاين (د.ع)
								</Label>
								<Input
									id="edit-prepaid"
									type="number"
									inputmode="numeric"
									bind:value={prepaid}
									placeholder="0"
									class="border-elak/30 dark:border-elak-mint/30 rounded-xl bg-background/70 font-bold tabular-nums"
								/>
							</div>
							<div class="space-y-1.5">
								<span class="text-[11px] font-bold text-muted-foreground">الزبون يدفع الكلي</span>
								<p class="flex h-9 items-center text-sm font-black tabular-nums">
									{formatPrice((Number(price) || 0) + (Number(prepaid) || 0))}
								</p>
							</div>
						</div>
						<p class="text-[11px] text-muted-foreground">
							الكلي = ما يحصّله المندوب + ما دفعه الزبون للموزع أونلاين. المنتج المضاف يُسعّر بسعر الموزع، ويرتفع المجموع بسعر متجرنا.
						</p>
						{#if profitDelta !== 0}
							<p class="text-[11px] font-bold {profitDelta < 0 ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'}">
								ربح الموزع {profitDelta < 0 ? 'ينقص' : 'يزيد'}
								<span class="tabular-nums" dir="ltr">{fmtN(Math.abs(profitDelta))}</span> د.ع
							</p>
						{/if}
						{#if collectionCutUnexplained}
							<p class="flex items-start gap-1.5 rounded-xl bg-amber-500/15 px-3 py-2 text-[11px] font-bold text-amber-800 dark:text-amber-200">
								<AlertTriangle class="mt-0.5 size-3.5 shrink-0" />
								خفّضت ما يحصّله المندوب. إذا دفع الزبون الفرق للموزع أونلاين فاكتبه في «المدفوع للموزع أونلاين»، وإلا يُحسب تخفيضاً لسعر البيع ويُنقص ربح الموزع.
							</p>
						{/if}
					</section>
				{/if}

				<!-- The money, pinned under the lines on a desktop so the total is
				     always beside what it adds up. The difference row is the
				     delivery/discount the total carries beyond the lines. -->
				<div class="lg:sticky lg:bottom-0 lg:-mx-6 lg:mt-auto lg:bg-gradient-to-t lg:from-background lg:from-70% lg:to-transparent lg:px-6 lg:pt-6 lg:pb-6">
					<section
						class="space-y-3 rounded-2xl border p-4 shadow-sm ring-1 ring-inset transition-colors
							{manualTotal
								? 'border-primary/50 bg-primary/10 ring-primary/20'
								: 'border-emerald-500/40 bg-emerald-500/10 ring-emerald-500/20'}
							lg:bg-card lg:shadow-lg"
					>
						<div class="grid gap-4 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] lg:items-end lg:gap-6">
							<!-- A small receipt: what the lines add up to, what the total
							     carries beyond them, and the piece count the carrier gets. -->
							<dl class="divide-y divide-dashed divide-border text-xs font-semibold">
								<div class="flex items-center justify-between gap-3 py-1.5">
									<dt class="text-muted-foreground">{isDropship ? 'على الموزع (سعر الموزع)' : isOnAccount ? 'على حساب الموزع (شهري)' : 'مجموع المنتجات'}</dt>
									<dd class="text-sm font-bold tabular-nums">{formatPrice(itemsSum())}</dd>
								</div>
								{#if showDiscount}
									<!-- What the ERP invoice takes off the lines. Changing it
									     moves the difference row below, never the total. -->
									<div class="py-1.5">
										<div class="flex items-center justify-between gap-3">
											<dt>
												<Label for="edit-discount" class="text-xs font-semibold text-amber-700 dark:text-amber-400">خصم الفاتورة</Label>
											</dt>
											<dd>
												<Input
													id="edit-discount"
													type="number"
													inputmode="numeric"
													min="0"
													placeholder="0"
													value={discountTouched ? discount : discountNum ? String(discountNum) : ''}
													oninput={(e) => {
														discountTouched = true;
														discount = (e.currentTarget as HTMLInputElement).value;
													}}
													aria-invalid={Boolean(discountProblem)}
													class="ep-field h-8 w-24 text-center text-sm font-bold tabular-nums {discountProblem ? 'border-rose-500/60' : ''}"
												/>
											</dd>
										</div>
										{#if discountProblem}
											<p class="pt-1 text-[11px] font-bold text-rose-700 dark:text-rose-300">{discountProblem}</p>
										{:else if foldPreview !== null}
											<p class="pt-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
												فرق التقريب على الخصم (<span class="tabular-nums" dir="ltr">{foldPreview > initialDiscount ? '+' : '−'}{formatPrice(Math.abs(foldPreview - initialDiscount))}</span>) — لتطابق فاتورة الـERP
											</p>
										{:else if discountNum !== initialDiscount}
											<p class="text-muted-foreground pt-1 text-[11px] font-medium">يتغيّر في فاتورة الـERP فقط — المجموع كما هو</p>
										{/if}
									</div>
								{/if}
								{#if !isDropship && !isOnAccount && (Number(price) || 0) - itemsSum() + discountNum !== 0}
									<div class="flex items-center justify-between gap-3 py-1.5">
										<dt class="text-muted-foreground">التوصيل / الفرق</dt>
										<dd class="text-sm font-bold tabular-nums" dir="ltr">
											{(Number(price) || 0) - itemsSum() + discountNum > 0 ? '+' : ''}{formatPrice((Number(price) || 0) - itemsSum() + discountNum)}
										</dd>
									</div>
								{/if}
								<div class="flex items-center justify-between gap-3 py-1.5">
									<dt><Label for="edit-items-number" class="text-muted-foreground text-xs font-semibold">القطع</Label></dt>
									<dd>
										<Input
											id="edit-items-number"
											type="number"
											inputmode="numeric"
											bind:value={itemsNumber}
											class="ep-field h-8 w-16 text-center text-sm font-bold tabular-nums"
										/>
									</dd>
								</div>
							</dl>

							<div class="space-y-1.5">
								<div class="flex items-center justify-between">
									<Label for="edit-price" class="text-xs font-extrabold tracking-wider {manualTotal ? 'text-primary' : 'text-emerald-700 dark:text-emerald-300'}">
										{isDropship ? 'يحصّله المندوب من الزبون (د.ع)' : isOnAccount ? 'يُحصّل: التوصيل فقط (د.ع)' : 'المجموع الكلي (د.ع)'}
									</Label>
									<label class="flex cursor-pointer items-center gap-1.5 text-xs font-bold text-muted-foreground">
										<input
											type="checkbox"
											class="size-4 rounded-md accent-primary"
											checked={manualTotal}
											onchange={toggleManualTotal}
										/>
										تعديل يدوي
									</label>
								</div>
								<Input
									id="edit-price"
									type="number"
									inputmode="numeric"
									class="h-12 rounded-xl border-border/60 bg-background/80 text-xl font-black tabular-nums shadow-xs disabled:opacity-100 lg:h-14 lg:text-2xl"
									bind:value={price}
									disabled={!manualTotal}
								/>
								<p class="text-[11px] font-medium text-muted-foreground">
									{isOnAccount
										? 'البضاعة على حساب الموزع تُسدّد شهرياً — يُحصّل التوصيل فقط. أسعار المنتجات تغيّر الفاتورة لا التحصيل.'
										: isDropship
										? manualTotal
											? 'سعر البيع لزبون الموزع مع التوصيل. تغييره يغيّر ربح الموزع.'
											: 'لتغيير ما يدفعه الزبون فعّل «تعديل يدوي». أسعار المنتجات لا تغيّره.'
										: manualTotal
										? 'تعديل يدوي — لن يتغير تلقائياً عند إضافة أو حذف منتجات'
										: 'يُحسب تلقائياً: مجموع أسعار المنتجات + فرق التوصيل'}
								</p>
							</div>
						</div>
						{#if priceInvalid}
							<div class="flex items-center justify-between gap-2 rounded-xl border border-rose-500/50 bg-rose-500/10 px-3 py-2">
								<p class="flex items-center gap-1.5 text-xs font-bold text-rose-700 dark:text-rose-300">
									<AlertTriangle class="size-3.5 shrink-0" /> السعر يجب أن يكون من مضاعفات 250
								</p>
								<button
									type="button"
									onclick={roundPrice}
									class="shrink-0 rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-rose-700"
								>
									تقريب لأقرب 250
								</button>
							</div>
						{/if}
					</section>
				</div>
			</div>
		</div>
	</SheetContent>
</Sheet>

<style>
	.section {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		border-radius: 1rem;
		border: 1px solid color-mix(in oklab, var(--border) 60%, transparent);
		background: color-mix(in oklab, var(--card) 70%, transparent);
		padding: 1rem;
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.05);
	}
	:global(.ep-title) {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		color: var(--muted-foreground);
		font-size: 0.75rem;
		font-weight: 800;
		letter-spacing: 0.02em;
	}
	:global(.ep-field) {
		border-radius: 0.75rem;
		border-color: color-mix(in oklab, var(--border) 60%, transparent);
		background: color-mix(in oklab, var(--muted) 30%, transparent);
	}
	:global(.ep-field:focus) {
		background: var(--background);
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		height: 1.75rem;
		padding: 0 0.6rem;
		border-width: 1px;
		border-radius: 999px;
		font-size: 0.6875rem;
		font-weight: 800;
		white-space: nowrap;
	}
</style>

{#if order}
	<SaveReview
		bind:open={reviewOpen}
		orderLabel={orderLabel(order)}
		changes={review.changes}
		items={review.items}
		effects={review.effects}
		reseller={isDropship && !onlyErp
			? { name: order.resellerName || 'الموزع', phone: order.resellerPhone, profitDelta }
			: null}
		{saving}
		onConfirm={() => void save(isDropship && !onlyErp)}
	/>
{/if}

<ConfirmDiscard
	bind:open={confirmLeave}
	onDiscard={discardAndClose}
	title="إغلاق التعديل بدون حفظ؟"
	body="التعديلات على هذا الطلب لم تُحفظ وسيتم فقدانها."
	discardLabel="إغلاق بدون حفظ"
/>
