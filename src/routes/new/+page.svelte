<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { goto, beforeNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { base } from '$app/paths';
	import { Button } from '$lib/components/ui/button';
	import { Switch } from '$lib/components/ui/switch';
	import { Toaster } from '$lib/components/ui/sonner';
	import { ChevronRight, Plus, MessageCircle, MapPin, Check, RotateCcw, X, AlertTriangle, Truck, ArrowLeftRight } from '@lucide/svelte';
	import { cn, NO_SPINNER } from '$lib/utils';
	import { toast } from 'svelte-sonner';
	import { api, type CityOrRegion, type OrderItem, type ContactLookup, type ContactAddressSuggestion, type ErpCustomerMatch } from '$lib/api';
	import { auth } from '$lib/stores/auth.svelte';
	import { carrierFeeFor, loadDeliveryFees } from '$lib/stores/delivery.svelte';
	import LoginScreen from '$lib/components/LoginScreen.svelte';
	import SearchableSelect from '$lib/components/SearchableSelect.svelte';
	import EditItemRow from '$lib/components/EditItemRow.svelte';
	import FloatingField from '$lib/components/FloatingField.svelte';
	import ConfirmDiscard from '$lib/components/ConfirmDiscard.svelte';
	import StickerScanner from '$lib/components/StickerScanner.svelte';
	import { haptic } from '$lib/utils/haptic';
	import { formatPrice, formatStockRelative } from '$lib/utils/format';
	import { isValidPhone, isInternationalPhone, composePhone, cleanPhone, IRAQ_DIAL, PHONE_COUNTRIES } from '$lib/utils/phone';
	import { exampleNational, isValidIntlMobile } from '$lib/utils/phoneCountry';
	import CountryCodeSelect from '$lib/components/CountryCodeSelect.svelte';
	import CustomerMagicSearch from '$lib/components/CustomerMagicSearch.svelte';
	import ErpCustomerSearchDialog from '$lib/components/ErpCustomerSearchDialog.svelte';
	import { normalizeInvoiceUrl, INVOICE_URL_HINT } from '$lib/utils/erpInvoiceUrl';
	import { parseOrderText, pickRegion } from '$lib/utils/smartPaste';
	import { getStatusLabel } from '$lib/utils/status';
	import { orderLabel, orderSlug } from '$lib/utils/orderSlug';
	import { HttpError, type CustomerWarnings } from '$lib/api';
	import { FileText, CloudOff, Loader2, CircleCheck, TriangleAlert, Trash2, User, Package, Receipt, Wallet } from '@lucide/svelte';
	import AnimatedNumber from '$lib/components/AnimatedNumber.svelte';
	import { fade } from 'svelte/transition';

	// Printerless operators can bind a preprinted Alwaseet sticker up front; it's
	// validated (011=free) by the scanner and saved on the order so packing
	// pre-fills it. Optional — an order can still be created without one.
	const printerless = $derived(auth.user?.printerless === true);
	let preStickerId = $state('');

	let name = $state('');
	let phone = $state('');
	let phone2 = $state('');
	// Country code per phone field. Iraq is the default and leaves the typed
	// number exactly as before; another country makes it +<code><number>.
	let dial = $state(IRAQ_DIAL);
	let dial2 = $state(IRAQ_DIAL);
	const fullPhone = $derived(composePhone(dial, phone));
	const fullPhone2 = $derived(composePhone(dial2, phone2));
	let price = $state('');
	let address = $state('');
	let notes = $state('');
	let itemsNumber = $state(1);
	let returnOrder = $state(false);
	let sendWhatsapp = $state(true);

	let city = $state<{ id: number | string | null; name: string }>({ id: null, name: '' });
	let region = $state<{ id: number | string | null; name: string }>({ id: null, name: '' });
	let cities = $state<CityOrRegion[]>([]);
	let regions = $state<CityOrRegion[]>([]);
	let regionsLoading = $state(false);
	let items = $state<OrderItem[]>([]);
	// Order assignment: where these lines' stock is. A typed order is the
	// typist's; when the stock sits at the other branch the form offers to hand
	// it there on creation (the turn picks the person). Default: mine.
	let stockHint = $state<{ branch: string; branchName: string; why: string; elsewhere: boolean } | null>(null);
	let sendToBranch = $state(false);
	const stockKey = $derived(
		items
			.filter((it) => it.sku)
			.map((it) => `${it.sku}×${Number(it.quantity) || 1}`)
			.join('|')
	);
	$effect(() => {
		const key = stockKey;
		if (!key) {
			stockHint = null;
			return;
		}
		// Settle first: every keystroke in a quantity is not a stock read.
		const t = setTimeout(async () => {
			try {
				const lines = items
					.filter((it) => it.sku)
					.map((it) => ({ sku: String(it.sku), quantity: Number(it.quantity) || 1 }));
				const res = await api.stockSuggest(lines);
				if (key !== stockKey) return;
				const next = res.data ?? null;
				if (next?.branch !== stockHint?.branch) sendToBranch = false;
				stockHint = next;
			} catch {
				// Only a hint: the ERP not answering leaves the order with me.
				if (key === stockKey) stockHint = null;
			}
		}, 900);
		return () => clearTimeout(t);
	});
	let manualTotal = $state(false);
	// «على الحساب — يحصّل التوصيل فقط»: a distributor who pays for goods monthly
	// on their ERP account. The parcel goes to their office and the courier
	// collects only the delivery, so the total IS the delivery. The goods still
	// go on the invoice, on the distributor's account — which is why one must be
	// picked. The server sets the total from the delivery again, whatever is sent.
	let onAccount = $state(false);

	// Delivery starts at the chosen city's price from Genelog's Settings page
	// (أجور التوصيل: zones, per-city prices, a default for the rest) and the
	// operator adjusts. regions.deliveryFee is not the source — it is 0 on
	// 6,273 of 6,283 rows. It is folded into `price`, not sent separately: the
	// edit panel recovers it later as (stored total − items sum).
	const DEFAULT_DELIVERY = $derived(String(carrierFeeFor(city.id)));
	let delivery = $state(String(carrierFeeFor(null)));
	// The fee moves when the city changes, or lands after the form opened
	// (first visit, or just changed in Settings). Follow it while the field
	// still holds the fee it started with; a typed value, or a draft's, stays.
	let followDefault = true;
	let seededDelivery = String(carrierFeeFor(null));
	$effect(() => {
		const d = DEFAULT_DELIVERY;
		if (followDefault && String(untrack(() => delivery)) === seededDelivery) delivery = d;
		seededDelivery = d;
	});

	// Plenty of orders arrive with a phone and nothing else. The backend still
	// requires a name (adminShipments.js: 'الاسم مطلوب'), so a blank one is
	// filled in here rather than blocking the save over something the operator
	// often cannot supply.
	const DEFAULT_NAME = 'عميل عام';

	// The second phone and the note are both exceptions, not the rule — kept
	// folded away so they are not fields to skip past on every order.
	let showPhone2 = $state(false);
	let showNotes = $state(false);

	let saving = $state(false);

	const itemsTotal = $derived(
		items.reduce((sum, it) => sum + (Number(it.quantity) || 1) * (Number(it.unitPrice) || 0), 0)
	);
	const deliveryFee = $derived(Number(delivery) || 0);
	// Pieces for the live summary: the item rows when there are any, else the
	// hand-entered count.
	const summaryPieces = $derived(
		items.length > 0 ? items.reduce((n, it) => n + (Number(it.quantity) || 1), 0) : Number(itemsNumber) || 0
	);

	// The total is derived whenever there are rows to derive it from. Keyed off
	// the summed price instead, a freshly added row read as "nothing priced yet"
	// and removing the last row left the stale figure behind in a field that had
	// quietly become editable again.
	const autoTotal = $derived(!manualTotal && items.length > 0);

	// With no product lines the total starts as the delivery fee and follows it
	// (5000 → 5000, delivery zeroed → 0), until the operator types a total of
	// their own. It was left empty, so the dock read 0 while the delivery field
	// beside it said 5000. `followed` is the figure last written here: a total
	// that still equals it is ours to move; anything else was typed.
	let followed = $state<string | null>(null);
	$effect(() => {
		if (onAccount) price = String(deliveryFee);
		else if (autoTotal) price = String(itemsTotal - discountAmt + deliveryFee);
		else if (!items.length && !manualTotal) {
			const now = String(price ?? '').trim();
			if ((followed === null && now === '') || now === followed) {
				price = String(deliveryFee);
				followed = price;
			}
		}
	});
	/** Back to following the delivery fee (no lines left, or on-account off). */
	function followDelivery() {
		price = String(deliveryFee);
		followed = price;
	}
	function toggleOnAccount() {
		haptic(10);
		onAccount = !onAccount;
		// Without an account there is no one to bill the goods to: ask now.
		if (onAccount && !erpPick) erpSearchOpen = true;
		if (!onAccount && !autoTotal && !manualTotal) followDelivery();
	}

	// Alwaseet rejects a COD price that is not a multiple of 250 IQD
	// («يجب أن يكون السعر من مضاعفات 250»), so it is invalid up front. Only flag a
	// real, non-empty amount — an empty form is not an error yet.
	const PRICE_STEP = 250;
	// `price` is typed as a string, but `bind:value` on <input type="number">
	// writes a NUMBER back the moment the operator types — so anything that
	// treats it as text has to go through this. Calling .trim() on it directly
	// threw inside a derived, which killed the whole reactive flush: the total in
	// the action dock then froze on its last good render while the field kept
	// accepting digits.
	const priceText = $derived(String(price ?? '').trim());
	const priceInvalid = $derived(priceText !== '' && (Number(price) || 0) % PRICE_STEP !== 0);
	function roundPrice() {
		const total = Number(price) || 0;
		const rounded = Math.round(total / PRICE_STEP) * PRICE_STEP;
		// A discounted total rounds through its discount, not by hand: the
		// invoice is then the total less the delivery (backend discountFold.js).
		const through = discountAmt + (total - rounded);
		if (autoTotal && discountAmt > 0 && discountMode === 'amount' && through >= 0 && through <= itemsTotal) {
			discountValue = String(through);
			haptic(8);
			return;
		}
		price = String(rounded);
		manualTotal = true; // a hand-rounded total must not be recomputed away
		haptic(8);
	}

	// ---- discount («خصم») ---------------------------------------------------
	// Off the goods, and invoiced as the ERP invoice's own discount, like a
	// storefront offer (backend _createOrder.js → opsDiscount). Everyone's by
	// default, unless Katalog locked it for this employee («الخصم على الطلب»);
	// never on an on-account order. Typed as an amount or a percentage.
	let discountMode = $state<'amount' | 'percent'>('amount');
	let discountValue = $state<string | number>('');
	const canDiscount = $derived(auth.user?.discount !== false);
	const discountOn = $derived(canDiscount && !onAccount && items.length > 0);
	const discountTyped = $derived(Math.max(0, Number(discountValue) || 0));
	const discountProblem = $derived(
		!discountOn || !discountTyped
			? null
			: discountMode === 'percent'
				? discountTyped > 100
					? 'النسبة أكثر من 100%'
					: null
				: discountTyped > itemsTotal
					? 'الخصم أكبر من مجموع المنتجات'
					: null
	);
	// The amount off. A percentage lands the total on Alwaseet's 250 in the
	// customer's favour — never less off than was promised — so the rounding
	// sits in the discount from the start, where the invoice expects it.
	const discountAmt = $derived.by(() => {
		if (!discountOn || !discountTyped || discountProblem) return 0;
		if (discountMode === 'amount') return discountTyped;
		const raw = Math.round(itemsTotal * discountTyped) / 100;
		const total = itemsTotal - raw + deliveryFee;
		const rounded = Math.floor((total + 1e-6) / PRICE_STEP) * PRICE_STEP;
		return Math.min(itemsTotal, Math.round((itemsTotal + deliveryFee - rounded) * 100) / 100);
	});
	function setDiscountMode(mode: 'amount' | 'percent') {
		if (mode === discountMode) return;
		haptic(8);
		// The same discount in the other unit, so a switch keeps what was typed.
		if (discountAmt > 0 && itemsTotal > 0) {
			discountValue =
				mode === 'amount'
					? String(discountAmt)
					: String(Number(((discountAmt / itemsTotal) * 100).toFixed(2)));
		}
		discountMode = mode;
	}

	// Phone → past-customer lookup (name + saved addresses)
	let lookup = $state<ContactLookup | null>(null);
	// The same place saved twice (old rows from before the order paths checked
	// for it, or a contact edit) is offered once: the first copy, which the
	// backend sorts as the default or the most recently used.
	const lookupAddresses = $derived.by(() => {
		const seen = new Set<string>();
		return (lookup?.addresses ?? []).filter((a) => {
			const key = [a.cityId, a.regionId ?? '', (a.fullAddress ?? '').trim().toLowerCase()].join('|');
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		});
	});
	let lookupTimer: ReturnType<typeof setTimeout> | null = null;
	let lastLookedUp = '';
	let selectedAddrId = $state<string | null>(null);
	// Open order / returned parcels for the typed number (contact-lookup)
	let warnings = $state<CustomerWarnings | null>(null);

	// Live WhatsApp existence check per phone field (idle | checking | yes | no)
	type WaState = 'idle' | 'checking' | 'yes' | 'no';
	let waStatus = $state<WaState>('idle');
	let wa2Status = $state<WaState>('idle');
	let waTimer: ReturnType<typeof setTimeout> | null = null;
	let wa2Timer: ReturnType<typeof setTimeout> | null = null;

	// Public, same-origin endpoint (fail-open: returns valid:true on any error).
	async function checkWhatsapp(num: string): Promise<WaState> {
		const res = await fetch('/api/public/check-whatsapp', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ numbers: [num] })
		});
		const data = await res.json();
		return data.success && data.valid ? 'yes' : 'no';
	}

	// Iraqi mobile as before (optional +964/964/0, then 7 and 9 digits), or
	// another country written with + / 00 and its code — utils/phone.ts
	// A foreign number must also be a real mobile for its country (length and
	// prefix), so a digit short is caught here rather than at the carrier.
	const validFull = (full: string) =>
		isValidPhone(full) && (!isInternationalPhone(full) || isValidIntlMobile(full));
	const phoneValid = $derived(validFull(fullPhone));
	const phone2Valid = $derived(!phone2.trim() || validFull(fullPhone2));

	// ---- Whose ERP account the invoice goes on («فوترة على حساب الزبون») -----
	// An ops order is invoiced in the ERP to the branch's own customer (بابلون /
	// عكد) unless the operator picks the customer's account, and most of the
	// shops we ship to already have one. So the name and phone are looked for
	// among the ERP's customers (Genelog's matcher, through the backend: same
	// phone, or the name whole) and a match is offered at the foot of the
	// customer section. Nothing is picked without the operator; «إبقاء حساب
	// الفرع» keeps the default, and is remembered for that set of matches only,
	// so a different customer typed next is asked about again.
	type ErpPick = { id: string; name: string; code: string | null };
	let erpMatches = $state<ErpCustomerMatch[]>([]);
	let erpPick = $state<ErpPick | null>(null);
	let erpDeclined = $state('');
	/**
	 * An invoice already raised by hand in the ERP. With its link the order is
	 * born MANUAL and packing raises no invoice of its own — the case of an order
	 * invoiced at the counter before it was typed in here. Folded away until
	 * asked for: most orders are invoiced by the system at packing.
	 */
	let showInvoiceLink = $state(false);
	let invoiceLink = $state('');
	const invoiceLinkNorm = $derived(normalizeInvoiceUrl(invoiceLink));
	const invoiceLinkBad = $derived(invoiceLinkNorm === null);
	/** A hand-made invoice names its own debtor, so the account choice steps aside. */
	const manualInvoice = $derived(Boolean(invoiceLinkNorm));
	// «ابحث في زبائن الـERP», for an account the suggestion did not find.
	let erpSearchOpen = $state(false);
	const erpKey = $derived(erpMatches.map((m) => m.id).join(','));
	const erpAsk = $derived(!erpPick && erpMatches.length > 0 && erpKey !== erpDeclined);
	let erpTimer: ReturnType<typeof setTimeout> | null = null;
	let erpSeq = 0;
	$effect(() => {
		const n = name.trim() === DEFAULT_NAME ? '' : name.trim();
		const p = phoneValid ? fullPhone : '';
		if (erpTimer) clearTimeout(erpTimer);
		const seq = ++erpSeq;
		if (n.length < 3 && !p) {
			erpMatches = [];
			return;
		}
		// Waits for the typing to settle: each look is several ERP searches.
		erpTimer = setTimeout(async () => {
			try {
				const res = await api.suggestErpCustomers(n, p);
				if (seq === erpSeq) erpMatches = res.data ?? [];
			} catch {
				if (seq === erpSeq) erpMatches = [];
			}
		}, 700);
	});
	function pickErp(m: ErpCustomerMatch) {
		haptic(10);
		erpPick = { id: m.id, name: m.name, code: m.code };
		toast.success(`ستُسجّل الفاتورة على حساب ${m.name}`);
	}
	function unpickErp() {
		haptic(8);
		erpPick = null;
		// Back to the branch on purpose: do not ask again about the same matches.
		erpDeclined = erpKey;
	}
	function declineErp() {
		haptic(8);
		erpDeclined = erpKey;
	}

	// Field reports (backend routes/adminShipments/diagnostics.js). Operators saw
	// «رقم غير صحيح» on numbers that looked right and went through once retyped,
	// and the check runs here, so nothing was left to read afterwards. A number
	// this form rejects is now reported once, every character as a code point (an
	// Arabic ٠ or a bidi mark looks like nothing on screen), with how the text got
	// into the field: typed, pasted, autofilled, a picked customer, a draft.
	type PhoneField = 'phone' | 'phone2';
	const phoneTrail: Record<PhoneField, string[]> = { phone: [], phone2: [] };
	const reportedPhones = new Set<string>();
	function notePhoneInput(field: PhoneField, how: string) {
		const t = phoneTrail[field];
		t.push(how);
		if (t.length > 40) t.shift();
	}
	/** 'insertText','insertText','insertText' → 'insertText×3' */
	const squeeze = (list: string[]) =>
		list.reduce<{ how: string; n: number }[]>((out, how) => {
			const last = out[out.length - 1];
			if (last?.how === how) last.n++;
			else out.push({ how, n: 1 });
			return out;
		}, []).map((r) => (r.n > 1 ? `${r.how}×${r.n}` : r.how));
	function reportPhone(field: PhoneField, trigger: string, force = false) {
		const raw = field === 'phone' ? phone : phone2;
		if (!raw.trim() || (!force && (field === 'phone' ? phoneValid : phone2Valid))) return;
		const key = `${field}:${trigger === 'server' ? 'server:' : ''}${raw}`;
		if (reportedPhones.has(key)) return;
		reportedPhones.add(key);
		void api.reportDiagnostic('phone_rejected', {
			field,
			trigger,
			raw,
			codepoints: [...raw].map((c) => 'U+' + c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')),
			dial: field === 'phone' ? dial : dial2,
			composed: field === 'phone' ? fullPhone : fullPhone2,
			cleaned: cleanPhone(raw),
			trail: squeeze(phoneTrail[field]),
			lang: navigator.languages?.join(',') || navigator.language,
			page: location.host + location.pathname
		});
	}
	const onPhoneInput = (field: PhoneField) => (e: Event) => {
		if (e.target instanceof HTMLInputElement && e.target.type === 'tel')
			notePhoneInput(field, (e as InputEvent).inputType || 'unknown');
	};
	const onPhoneLeave = (field: PhoneField) => (e: FocusEvent) => {
		if (e.target instanceof HTMLInputElement && e.target.type === 'tel') reportPhone(field, 'blur');
	};

	// Any script error on this page, too: a throw inside Svelte's update stops
	// the page redrawing, which would also leave a stale «رقم غير صحيح» on screen
	// until a refresh. A handful per visit is plenty.
	onMount(() => {
		let sent = 0;
		const send = (message: unknown, stack?: unknown) => {
			if (sent++ >= 5) return;
			void api.reportDiagnostic('page_error', {
				message: String(message).slice(0, 500),
				stack: typeof stack === 'string' ? stack.slice(0, 1500) : undefined,
				phoneLength: phone.length,
				phoneValid,
				page: location.host + location.pathname
			});
		};
		const onError = (e: ErrorEvent) => send(e.message, e.error?.stack);
		const onRejection = (e: PromiseRejectionEvent) =>
			send(e.reason?.message ?? e.reason, e.reason?.stack);
		window.addEventListener('error', onError);
		window.addEventListener('unhandledrejection', onRejection);
		return () => {
			window.removeEventListener('error', onError);
			window.removeEventListener('unhandledrejection', onRejection);
		};
	});

	// What a number looks like for the picked country, as dialled there.
	// Iraq keeps its familiar mask.
	const exampleFor = (d: string) =>
		d === IRAQ_DIAL ? '07XXXXXXXXX' : exampleNational(PHONE_COUNTRIES.find((c) => c.dial === d)?.iso ?? '');
	const example = $derived(exampleFor(dial));

	// Alwaseet refuses a foreign number, so a foreign-only order cannot go to
	// the carrier (backend lib/phone.js carrierPhones). Said here, while the
	// operator can still add the recipient's Iraqi number, not at approval.
	const noIraqiPhone = $derived(
		phoneValid &&
			isInternationalPhone(fullPhone) &&
			(!phone2.trim() || isInternationalPhone(fullPhone2))
	);
	const example2 = $derived(exampleFor(dial2));

	// What still blocks the save, in the order the fields appear. Drives both the
	// footer hint and where a blocked save jumps to — a greyed-out button told the
	// operator nothing about which field it was waiting on.
	const missing = $derived.by(() => {
		const out: { id: string; label: string }[] = [];
		if (!phoneValid) out.push({ id: 'new-phone', label: 'رقم الهاتف' });
		if (!phone2Valid) out.push({ id: 'new-phone2', label: 'الهاتف الإضافي' });
		if (!city.id) out.push({ id: 'new-city', label: 'المدينة' });
		// Alwaseet takes the region by id and refuses an order without one, so
		// it is picked from the list too — unless the city has none to pick.
		else if (!region.id && (regionsLoading || regions.length > 0)) out.push({ id: 'new-region', label: 'المنطقة' });
		if (invoiceLinkBad) out.push({ id: 'new-invoice-link', label: 'رابط الفاتورة' });
		if (onAccount && !erpPick) out.push({ id: 'new-on-account', label: 'حساب الموزع في الـERP' });
		return out;
	});

	// Folding the field away also drops whatever was typed into it, so a hidden
	// half-finished number can't sit there failing the save with nothing on
	// screen to explain it.
	function hidePhone2() {
		phone2 = '';
		dial2 = IRAQ_DIAL;
		wa2Status = 'idle';
		showPhone2 = false;
	}

	onMount(() => {
		void loadCities();
		void loadDeliveryFees();
		const fromDraft = page.url.searchParams.get('draft');
		if (fromDraft) {
			void openDraft(fromDraft);
			return;
		}
		// The screen exists to type a phone number into. Skipping the first tap
		// also puts the caret where the operator's eye already is.
		document.getElementById('new-phone')?.focus();
	});

	// ---- drafts («مسودة») ----------------------------------------------------
	// An order still being put together. Nothing on this page is required for a
	// draft; the form's own rules apply only when it becomes an order, through
	// the same checks as ever (backend drafts.js → _createOrder.js). Once a draft
	// exists every change autosaves, each save naming the version it edited, so
	// a colleague's edit is never silently overwritten. Offline, the latest
	// snapshot is kept on this device and sent when the connection returns.
	type SaveState = 'idle' | 'saving' | 'saved' | 'offline' | 'conflict' | 'gone' | 'converted';
	type Snapshot = Record<string, unknown>;
	let draftId = $state<string | null>(null);
	let draftVersion = 0;
	let saveState = $state<SaveState>('idle');
	let lastSavedAt = $state<Date | null>(null);
	let lastSavedJson = $state('');
	let loadingDraft = $state(false);
	let conflict = $state<{ updatedBy: string | null; updatedAt: string; version: number; data: Snapshot } | null>(null);
	let convertedTo = $state<string | null>(null);
	let saveTimer: ReturnType<typeof setTimeout> | null = null;
	let inFlight: Promise<void> | null = null;
	const BACKUP_KEY = (id: string) => `ops-draft-backup:${id}`;

	/** The whole form, as a draft stores it. */
	function snapshot(): Snapshot {
		return {
			v: 1,
			name, dial, phone: fullPhone, rawPhone: phone, dial2, phone2: fullPhone2, rawPhone2: phone2, showPhone2,
			city: $state.snapshot(city), region: $state.snapshot(region),
			address, notes, showNotes,
			items: $state.snapshot(items), delivery, price: priceText, manualTotal, itemsNumber,
			returnOrder, sendWhatsapp, preStickerId, onAccount,
			discountMode, discountValue: String(discountValue ?? ''),
			erpPick: $state.snapshot(erpPick), erpDeclined, invoiceLink
		};
	}
	const currentJson = $derived(JSON.stringify(snapshot()));

	async function applySnapshot(d: Snapshot) {
		const str = (v: unknown, dflt = '') => (typeof v === 'string' ? v : dflt);
		const place = (v: unknown) => {
			const o = v as { id?: number | string | null; name?: string } | null;
			return o && o.id != null ? { id: o.id, name: o.name ?? '' } : { id: null, name: '' };
		};
		name = str(d.name);
		dial = str(d.dial, IRAQ_DIAL);
		phone = str(d.rawPhone, str(d.phone));
		notePhoneInput('phone', 'draft');
		dial2 = str(d.dial2, IRAQ_DIAL);
		phone2 = str(d.rawPhone2, str(d.phone2));
		notePhoneInput('phone2', 'draft');
		showPhone2 = Boolean(d.showPhone2) || phone2 !== '';
		address = str(d.address);
		notes = str(d.notes);
		showNotes = Boolean(d.showNotes) || notes !== '';
		items = Array.isArray(d.items) ? (d.items as OrderItem[]) : [];
		followDefault = false;
		delivery = str(d.delivery, DEFAULT_DELIVERY);
		manualTotal = Boolean(d.manualTotal);
		price = str(d.price);
		itemsNumber = Number(d.itemsNumber) || 1;
		returnOrder = Boolean(d.returnOrder);
		sendWhatsapp = d.sendWhatsapp !== false;
		preStickerId = str(d.preStickerId);
		const ep = d.erpPick as ErpPick | null | undefined;
		erpPick = ep && typeof ep.id === 'string' && ep.id ? { id: ep.id, name: str(ep.name), code: ep.code ?? null } : null;
		erpDeclined = str(d.erpDeclined);
		onAccount = d.onAccount === true;
		discountMode = d.discountMode === 'percent' ? 'percent' : 'amount';
		discountValue = str(d.discountValue);
		invoiceLink = str(d.invoiceLink);
		showInvoiceLink = Boolean(invoiceLink);
		const c = place(d.city);
		city = c;
		region = { id: null, name: '' };
		regions = [];
		if (c.id != null) {
			await loadRegions(Number(c.id));
			region = place(d.region);
		}
	}

	/** Open ?draft=<id>: the server's copy, or this device's newer unsent one. */
	async function openDraft(id: string) {
		loadingDraft = true;
		try {
			const res = await api.getDraft(id);
			const d = res.data!;
			draftId = d.id;
			draftVersion = d.version;
			await applySnapshot(d.data);
			lastSavedJson = JSON.stringify(snapshot());
			lastSavedAt = new Date(d.updatedAt);
			saveState = 'saved';
			// Changes made here while offline, never sent. Same version = nobody
			// has saved since, so they are simply the latest; otherwise it is a
			// conflict the operator settles.
			const backup = readBackup(id);
			if (backup) {
				if (backup.version === d.version) {
					await applySnapshot(backup.data);
					toast.info('استُعيدت تغييرات لم تُرسل من هذا الجهاز');
				} else {
					conflict = {
						updatedBy: d.updatedBy?.name ?? null,
						updatedAt: d.updatedAt,
						version: d.version,
						data: d.data
					};
					await applySnapshot(backup.data);
					saveState = 'conflict';
				}
			}
			void checkPrices();
		} catch (err) {
			const body = (err as HttpError).body as { code?: string; submissionId?: string } | undefined;
			if (body?.code === 'CONVERTED') {
				toast.info('هذه المسودة أصبحت طلباً');
				await goto(`${base}/`);
			} else {
				toast.error((err as Error).message || 'تعذّر فتح المسودة');
				await goto(`${base}/?drafts=1`);
			}
		} finally {
			loadingDraft = false;
		}
	}

	function readBackup(id: string): { version: number; data: Snapshot } | null {
		try {
			const raw = localStorage.getItem(BACKUP_KEY(id));
			return raw ? JSON.parse(raw) : null;
		} catch {
			return null;
		}
	}
	function writeBackup(id: string, version: number, data: Snapshot) {
		try {
			localStorage.setItem(BACKUP_KEY(id), JSON.stringify({ version, data, at: Date.now() }));
		} catch {
			/* storage full or blocked — the server copy is all there is */
		}
	}
	function dropBackup(id: string) {
		try {
			localStorage.removeItem(BACKUP_KEY(id));
		} catch {
			/* nothing to drop */
		}
	}

	/** Send the current form. One save at a time; a change during one follows it. */
	async function persist(): Promise<void> {
		if (!draftId || saveState === 'conflict' || saveState === 'gone' || saveState === 'converted') return;
		// Queue behind any save in progress — a loop, because two callers waiting
		// on the same save would otherwise both go next with the same version and
		// the second would read as a conflict with itself
		while (inFlight) await inFlight;
		if (saveTimer) clearTimeout(saveTimer);
		const id = draftId;
		const data = snapshot();
		const json = JSON.stringify(data);
		// Nothing new since the last save that landed: no request, no spinner
		if (draftVersion > 0 && json === lastSavedJson && saveState === 'saved') return;
		saveState = 'saving';
		const mine = (async () => {
			try {
				const res = await api.saveDraft(id, data, draftVersion);
				draftVersion = res.data!.version;
				lastSavedJson = json;
				lastSavedAt = new Date(res.data!.updatedAt);
				saveState = 'saved';
				dropBackup(id);
			} catch (err) {
				if (err instanceof HttpError) {
					const body = err.body as {
						code?: string;
						submissionId?: string;
						current?: { updatedBy: string | null; updatedAt: string; version: number; data: Snapshot };
					};
					if (body?.code === 'CONFLICT' && body.current) {
						conflict = body.current;
						saveState = 'conflict';
						writeBackup(id, draftVersion, data);
					} else if (body?.code === 'CONVERTED') {
						convertedTo = body.submissionId ?? null;
						saveState = 'converted';
					} else if (err.status === 410 || err.status === 404) {
						saveState = 'gone';
					} else {
						saveState = 'offline';
						writeBackup(id, draftVersion, data);
					}
				} else {
					// No answer at all: the network. Keep it here, try again later.
					saveState = 'offline';
					writeBackup(id, draftVersion, data);
				}
			}
		})();
		inFlight = mine;
		await mine;
		// A save that started while this one ran owns inFlight now; leave it
		if (inFlight === mine) inFlight = null;
	}

	// Autosave: a second and a bit after the last change
	$effect(() => {
		const json = currentJson;
		if (!draftId || loadingDraft || saving) return;
		if (json === lastSavedJson) return;
		if (saveState === 'conflict' || saveState === 'gone' || saveState === 'converted') return;
		if (saveTimer) clearTimeout(saveTimer);
		saveTimer = setTimeout(() => void persist(), 1200);
	});

	// Offline → back online, or every 15s while offline: send what is waiting
	$effect(() => {
		if (saveState !== 'offline') return;
		const retry = () => void persist();
		window.addEventListener('online', retry);
		const t = setInterval(retry, 15000);
		return () => {
			window.removeEventListener('online', retry);
			clearInterval(t);
		};
	});

	/** «حفظ كمسودة» — make this form a draft; from here on it autosaves. */
	async function saveAsDraft({ exiting = false } = {}): Promise<boolean> {
		if (!draftId) {
			draftId = crypto.randomUUID();
			draftVersion = 0;
		}
		await persist();
		if (saveState === 'saved') {
			haptic(12);
			// Leaving: the next page shows it (a toast raised here dies with this page)
			if (!exiting) toast.success('حُفظت كمسودة', { description: 'تُحفظ التعديلات تلقائياً من الآن' });
			// Staying on the page: a reload or a shared link lands on the draft
			if (!exiting) history.replaceState(history.state, '', `${page.url.pathname}?draft=${draftId}`);
			return true;
		}
		if (saveState === 'offline') {
			toast.warning('غير متصل — حُفظت على هذا الجهاز وستُرسل عند الاتصال');
			return true;
		}
		return false;
	}

	/** The dock's «مسودة»: save it and go back to the list, where it now waits */
	async function saveDraftAndExit() {
		if (await saveAsDraft({ exiting: true })) {
			leaving = true;
			await goto(`${base}/`, { replaceState: true });
			window.dispatchEvent(new Event('ops:drafts-changed'));
			if (saveState === 'saved') toast.success('حُفظت كمسودة', { description: 'تجدها في «المسودات»' });
		}
	}

	/**
	 * Delete the open draft, from inside it. Same delete-with-undo as the list:
	 * gone now, «تراجع» on the toast (it outlives the page — sonner's toasts are
	 * one global queue and the home page renders them), erased a minute later.
	 */
	let deletingDraft = $state(false);
	async function deleteThisDraft() {
		if (!draftId || deletingDraft) return;
		const id = draftId;
		const label = name.trim() || fullPhone || 'مسودة';
		deletingDraft = true;
		if (saveTimer) clearTimeout(saveTimer);
		while (inFlight) await inFlight;
		// Nothing may save it back to life from here
		saveState = 'gone';
		try {
			await api.deleteDraft(id);
		} catch (err) {
			// Already gone elsewhere is still gone; anything else, stay and say so
			if (!(err instanceof HttpError && (err.status === 404 || err.status === 410))) {
				saveState = 'saved';
				deletingDraft = false;
				toast.error((err as Error).message || 'تعذّر حذف المسودة');
				return;
			}
		}
		dropBackup(id);
		haptic(20);
		leaving = true;
		// Navigate first: a toast raised on this page dies with it
		await goto(`${base}/`, { replaceState: true });
		toast('حُذفت المسودة', {
			description: label,
			duration: 6000,
			action: {
				label: 'تراجع',
				onClick: async () => {
					try {
						await api.restoreDraft(id);
						window.dispatchEvent(new Event('ops:drafts-changed'));
						toast.success('استُعيدت المسودة', {
							action: { label: 'فتح', onClick: () => void goto(`${base}/new?draft=${id}`) }
						});
					} catch (e) {
						toast.error((e as Error).message || 'تعذّر الاسترجاع');
					}
				}
			}
		});
	}

	/** Conflict: take the colleague's version, dropping ours. */
	async function takeTheirs() {
		if (!conflict || !draftId) return;
		loadingDraft = true;
		await applySnapshot(conflict.data);
		draftVersion = conflict.version;
		lastSavedJson = JSON.stringify(snapshot());
		lastSavedAt = new Date(conflict.updatedAt);
		loadingDraft = false;
		dropBackup(draftId);
		conflict = null;
		saveState = 'saved';
	}
	/** Conflict: ours goes on top, having now seen theirs. */
	async function keepMine() {
		if (!conflict) return;
		draftVersion = conflict.version;
		conflict = null;
		saveState = 'idle';
		await persist();
	}
	/** Deleted elsewhere while open here: keep it as a brand-new draft. */
	async function resaveAsNew() {
		draftId = crypto.randomUUID();
		draftVersion = 0;
		saveState = 'idle';
		await saveAsDraft();
	}

	// A reopened draft may be days old. Prices move: flag any line whose saved
	// price is no longer one of the warehouse's current tiers.
	let priceNotes = $state<{ name: string; saved: number; now: number }[]>([]);
	async function checkPrices() {
		const lines = items.filter((it) => it.sku && Number(it.unitPrice) > 0);
		const notes: { name: string; saved: number; now: number }[] = [];
		await Promise.all(
			lines.map(async (it) => {
				try {
					const r = await api.erpProduct(String(it.sku));
					const tiers = r.success && r.found ? (r.prices ?? []) : [];
					if (!tiers.length || tiers.some((t) => t.price === Number(it.unitPrice))) return;
					const retail = tiers.find((t) => (t.label ?? '').includes('مفرد')) ?? tiers[0];
					notes.push({ name: it.nameAr || it.name || String(it.sku), saved: Number(it.unitPrice), now: retail.price });
				} catch {
					/* the ERP being down is not a price change */
				}
			})
		);
		priceNotes = notes;
	}

	// Debounced contact lookup as the operator types the phone.
	$effect(() => {
		const digits = fullPhone.replace(/\D/g, '');
		if (lookupTimer) clearTimeout(lookupTimer);
		if (digits.length < 10) {
			lookup = null;
			warnings = null;
			lastLookedUp = '';
			selectedAddrId = null;
			return;
		}
		if (digits === lastLookedUp) return;
		lookupTimer = setTimeout(async () => {
			try {
				const res = await api.lookupContact(fullPhone);
				lastLookedUp = digits;
				lookup = res.success ? (res.data ?? null) : null;
				warnings = res.success ? (res.warnings ?? null) : null;
				// Prefill the name if the operator hasn't typed one yet.
				if (lookup && !name.trim()) name = lookup.name;
			} catch {
				lookup = null;
			}
		}, 350);
	});

	// Debounced live WhatsApp check for the primary phone.
	$effect(() => {
		const digits = fullPhone.replace(/\D/g, '');
		if (waTimer) clearTimeout(waTimer);
		if (digits.length < 10) { waStatus = 'idle'; return; }
		waStatus = 'checking';
		waTimer = setTimeout(async () => {
			try { waStatus = await checkWhatsapp(fullPhone); }
			catch { waStatus = 'idle'; }
		}, 450);
	});

	// Debounced live WhatsApp check for the secondary phone.
	$effect(() => {
		const digits = fullPhone2.replace(/\D/g, '');
		if (wa2Timer) clearTimeout(wa2Timer);
		if (digits.length < 10) { wa2Status = 'idle'; return; }
		wa2Status = 'checking';
		wa2Timer = setTimeout(async () => {
			try { wa2Status = await checkWhatsapp(fullPhone2); }
			catch { wa2Status = 'idle'; }
		}, 450);
	});

	async function applyAddress(addr: ContactAddressSuggestion) {
		haptic(8);
		selectedAddrId = addr.id;
		if (lookup && !name.trim()) name = lookup.name;
		city = { id: addr.cityId, name: addr.cityName };
		address = addr.fullAddress ?? '';
		region = { id: null, name: '' };
		await loadRegions(addr.cityId);
		if (addr.regionId) region = { id: addr.regionId, name: addr.regionName ?? '' };
	}

	// A customer picked from «ابحث عن زبون»: their numbers, name and the address
	// they were last sent to. Every other saved address stays one tap away in
	// the past-customer card, exactly as when the number is typed by hand.
	async function pickCustomer(contactId: string) {
		try {
			const res = await api.getCustomer(contactId);
			const c = res.data;
			if (!res.success || !c) throw new Error();
			const nums = c.phones?.length ? c.phones : [c.phone];
			dial = IRAQ_DIAL;
			phone = nums[0] ?? '';
			notePhoneInput('phone', 'customer-pick');
			if (nums[1]) {
				dial2 = IRAQ_DIAL;
				phone2 = nums[1];
				notePhoneInput('phone2', 'customer-pick');
				showPhone2 = true;
			}
			name = c.name;
			lookup = c;
			if (c.addresses[0]) await applyAddress(c.addresses[0]);
			toast.success(`تم اختيار ${c.name}`);
		} catch {
			toast.error('تعذّر جلب بيانات الزبون');
		}
	}

	// Smart paste: a customer's WhatsApp message → the fields. Every guess
	// lands in its field for the operator to check; nothing is saved from here.
	async function smartFill(text: string): Promise<boolean> {
		if (!cities.length) await loadCities();
		const p = parseOrderText(text, cities);
		const filled: string[] = [];
		if (p.phones[0]) {
			dial = IRAQ_DIAL;
			phone = p.phones[0];
			notePhoneInput('phone', 'smart-paste');
			filled.push('الهاتف');
		}
		if (p.phones[1]) {
			dial2 = IRAQ_DIAL;
			phone2 = p.phones[1];
			notePhoneInput('phone2', 'smart-paste');
			showPhone2 = true;
		}
		if (p.name) {
			name = p.name;
			filled.push('الاسم');
		}
		let addr = p.rest;
		if (p.city) {
			city = { id: p.city.id, name: p.city.nameAr || p.city.name };
			region = { id: null, name: '' };
			selectedAddrId = null;
			filled.push('المحافظة');
			await loadRegions(p.city.id);
			const r = pickRegion(p.rest, regions);
			if (r.region) {
				region = { id: r.region.id, name: r.region.nameAr || r.region.name };
				filled.push('المنطقة');
			}
			addr = r.address;
		}
		if (addr) {
			address = addr;
			filled.push('العنوان');
		}
		// Nothing found: the caller opens the how-to instead of a toast
		if (!filled.length) return false;
		haptic([10, 40, 10]);
		toast.success(`تمت التعبئة: ${filled.join('، ')}`, { description: 'راجع الحقول قبل الحفظ' });
		return true;
	}

	async function loadCities() {
		try {
			const res = await api.getCities();
			cities = res.data ?? [];
		} catch {
			cities = [];
		}
	}

	async function loadRegions(cityId: number) {
		regionsLoading = true;
		try {
			const res = await api.getRegions(cityId);
			regions = res.success && res.data ? res.data : [];
		} catch {
			regions = [];
		} finally {
			regionsLoading = false;
		}
	}

	function onCityChange(item: { id: number | string; name: string }) {
		region = { id: null, name: '' };
		regions = [];
		void loadRegions(Number(item.id));
	}

	async function addItem() {
		items = [...items, { name: '', quantity: 1, unitPrice: 0 } as OrderItem];
		// Adding a row is itself a piece. Without this the count only moved when
		// a quantity was typed by hand, so picking products from the search — the
		// normal way — left القطع stuck at 1 however many were added.
		recomputeItemsNumber();
		// Land in the new row's code field: that is what gets typed first, and it
		// drives the product search that fills the rest of the row.
		await tick();
		const skus = document.querySelectorAll<HTMLInputElement>('[data-item-sku]');
		skus[skus.length - 1]?.focus();
	}
	function removeItem(index: number) {
		items = items.filter((_, i) => i !== index);
		recomputeItemsNumber();
		// With no rows left there is nothing to derive from, so the effect below
		// stops writing and the last computed figure would sit in the field as
		// though it had been typed. Clear it.
		if (!items.length && !manualTotal) followDelivery();
	}
	function updateItem(index: number, field: keyof OrderItem, value: unknown) {
		items = items.map((it, i) => (i === index ? { ...it, [field]: value } : it));
		if (field === 'quantity') recomputeItemsNumber();
	}
	function recomputeItemsNumber() {
		itemsNumber = items.length
			? items.reduce((sum, it) => sum + (Number(it.quantity) || 1), 0)
			: 1;
	}

	// ---- leaving a half-written order ---------------------------------------
	// A whole order is typed on one screen, so a stray back gesture used to throw
	// away several minutes of an operator's phone typing without a word.
	//
	// "Filled" means the operator put something here: an empty form, or one where
	// only the delivery fee still sits at its default, leaves without a question.
	const dirty = $derived(
		name.trim() !== '' ||
			phone.trim() !== '' ||
			phone2.trim() !== '' ||
			address.trim() !== '' ||
			notes.trim() !== '' ||
			city.id !== null ||
			region.id !== null ||
			items.length > 0 ||
			returnOrder ||
			String(delivery) !== DEFAULT_DELIVERY ||
			String(discountValue ?? '').trim() !== '' ||
			// With no rows a total is there because it was typed — unless it is
			// still the delivery fee this page put there.
			(items.length === 0 && priceText !== '' && priceText !== followed)
	);

	// A draft that is saved is safe to leave; one with changes still on their
	// way is not. Plain forms keep the old rule.
	const unsaved = $derived(draftId ? currentJson !== lastSavedJson : dirty);

	let confirmLeave = $state(false);
	// Set once the operator has answered the question, or once the order has been
	// created — both mean the next navigation is intended and must not re-ask.
	let leaving = $state(false);
	let pendingLeave: (() => void) | null = null;

	// A double tap on رجوع used to go back twice — out of the app
	let backing = false;
	async function back() {
		if (backing || leaving) return;
		backing = true;
		try {
			await backNow();
		} finally {
			backing = false;
		}
	}
	async function backNow() {
		// A draft: send what is pending first, then go if it landed
		if (draftId && unsaved && saveState !== 'conflict' && saveState !== 'gone') {
			if (saveTimer) clearTimeout(saveTimer);
			await persist();
		}
		if (unsaved && !leaving) {
			pendingLeave = leaveNow;
			confirmLeave = true;
			return;
		}
		leaveNow();
	}

	function leaveNow() {
		leaving = true;
		if (history.length > 1) history.back();
		else void goto(`${base}/`);
	}

	/** Leave dialog → «حفظ كمسودة»: save, then carry on where they were going */
	async function saveDraftAndLeave() {
		const go = pendingLeave ?? leaveNow;
		if (await saveAsDraft({ exiting: true })) {
			pendingLeave = null;
			leaving = true;
			go();
			setTimeout(() => toast.success('حُفظت كمسودة', { description: 'تجدها في «المسودات»' }), 400);
		}
	}

	function discardAndLeave() {
		const go = pendingLeave ?? leaveNow;
		pendingLeave = null;
		leaving = true;
		go();
	}

	// Everything that is not the رجوع button: the phone's back gesture, the
	// header's own links, a swipe. beforeNavigate can cancel those; it cannot
	// cancel a tab close, which is what the beforeunload below is for.
	beforeNavigate((nav) => {
		if (!unsaved || leaving) return;
		// 'leave' is the browser leaving the app entirely — beforeunload owns it,
		// and cancelling here would do nothing.
		if (nav.type === 'leave') return;
		nav.cancel();
		const target = nav.to?.url;
		pendingLeave = () => void goto(target ? target.href : `${base}/`);
		confirmLeave = true;
	});

	$effect(() => {
		if (!unsaved || leaving) return;
		// The browser's own wording, in the browser's own dialog — the page cannot
		// draw this one, it can only ask for it.
		const warn = (e: BeforeUnloadEvent) => e.preventDefault();
		window.addEventListener('beforeunload', warn);
		return () => window.removeEventListener('beforeunload', warn);
	});

	// Saving with something missing jumps to the field instead of doing nothing.
	function attemptSubmit() {
		if (saving) return;
		if (missing.length) {
			if (!phoneValid) reportPhone('phone', 'save');
			if (!phone2Valid) reportPhone('phone2', 'save');
			haptic(30);
			const first = missing[0];
			const host = document.getElementById(first.id);
			const field = host instanceof HTMLInputElement ? host : host?.querySelector('input');
			host?.scrollIntoView({ block: 'center', behavior: 'smooth' });
			field?.focus();
			toast.error(`أكمل أولاً: ${missing.map((m) => m.label).join('، ')}`);
			return;
		}
		if (discountProblem) {
			haptic(30);
			document.getElementById('new-discount')?.focus();
			toast.error(discountProblem);
			return;
		}
		void submit();
	}

	async function submit() {
		saving = true;
		const t = toast.loading('جاري إنشاء الطلب…');
		if (saveTimer) clearTimeout(saveTimer);
		try {
			const order = {
				customerName: name.trim() || DEFAULT_NAME,
				customerPhone: fullPhone,
				customerPhone2: fullPhone2 || null,
				cityId: city.id,
				cityName: city.name,
				regionId: region.id || null,
				regionName: region.name || null,
				fullAddress: address.trim(),
				notes: notes.trim() || null,
				price: Number(price) || 0,
				// Kept apart from the total so the driver's fee at handoff starts here.
				deliveryCharge: deliveryFee,
				itemsNumber,
				replacement: returnOrder ? 1 : 0,
				items: items
					.filter((it) => (it.name ?? '').trim() || it.sku)
					.map((it) => ({
						sku: it.sku,
						name: it.name,
						nameAr: it.nameAr,
						// Carried from the product picked in the search menu — without it
						// the saved line has no image and the card shows a blank tile.
						imageUrl: it.imageUrl,
						quantity: Number(it.quantity) || 1,
						unitPrice: Number(it.unitPrice) || 0
					})),
				sendCustomerWhatsapp: sendWhatsapp,
				// Handed to the stock's branch after it is created; otherwise mine.
				assignTo: sendToBranch && stockHint?.elsewhere ? { branch: stockHint.branch, note: stockHint.why } : null,
				preStickerId: printerless && preStickerId ? preStickerId : null,
				// The customer's own ERP account, if picked; else the branch's.
				// On account it is the distributor's, and always sent.
				erpCustomerId: manualInvoice && !onAccount ? null : (erpPick?.id ?? null),
				erpCustomerName: manualInvoice && !onAccount ? null : (erpPick?.name ?? null),
				onAccount,
				// Off the goods; the server checks the level and the lines again.
				// The percentage only names it on the order («خصم 20%»).
				discountAmount: discountAmt > 0 ? discountAmt : null,
				discountPercent: discountAmt > 0 && discountMode === 'percent' ? discountTyped : null,
				// A hand-made invoice already in the ERP: no invoice is raised at packing.
				erpInvoiceUrl: invoiceLinkNorm || null
			};
			// From a draft: the same order, through convert — one order per draft
			// however many times this is pressed or retried
			const res = draftId ? await api.convertDraft(draftId, order) : await api.createOrder(order);
			if (draftId) dropBackup(draftId);
			toast.success(
				'alreadyConverted' in res && res.alreadyConverted ? 'هذه المسودة حُوّلت إلى طلب مسبقاً' : 'تم إنشاء الطلب',
				{ id: t }
			);
			haptic(15);
			// Saved — the form is no longer worth guarding.
			leaving = true;
			await goto(`${base}/`);
		} catch (err) {
			const msg = (err as Error).message;
			// The server's own check refused a number this page accepted
			if (msg.includes('الهاتف الإضافي')) reportPhone('phone2', 'server', true);
			else if (msg.includes('الهاتف')) reportPhone('phone', 'server', true);
			toast.error(msg, { id: t });
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head>
	<title>OPS</title>
</svelte:head>

<!-- Section titles with Apple badge -->
{#snippet legend(n: string, title: string)}
	<div class="mb-3 flex items-center gap-2">
		<span
			class="flex size-5.5 items-center justify-center rounded-full bg-primary/15 text-xs font-black text-primary ring-1 ring-primary/20 ring-inset"
		>
			{n}
		</span>
		<h2 class="text-sm font-extrabold tracking-tight text-foreground">{title}</h2>
	</div>
{/snippet}

<!-- Imported here from the start but never rendered, so every toast on this
     page — save errors included — went nowhere -->
<Toaster richColors position="top-center" dir="rtl" />

{#if !auth.isAuthenticated}
	<LoginScreen />
{:else}
	<div class="flex min-h-dvh flex-col bg-[#f2f3f7] [background-image:radial-gradient(ellipse_70%_50%_at_50%_-10%,rgba(120,160,240,0.12),transparent_70%),radial-gradient(ellipse_50%_40%_at_100%_100%,rgba(160,180,220,0.10),transparent_70%)] dark:bg-[#000000] dark:[background-image:radial-gradient(ellipse_75%_55%_at_50%_-10%,rgba(255,255,255,0.05),transparent_70%),radial-gradient(ellipse_55%_45%_at_100%_100%,rgba(255,255,255,0.03),transparent_70%)]">
		<!-- Apple Frosted Navigation Bar -->
		<header
			class="sticky top-0 z-30 flex shrink-0 items-center justify-between border-b border-black/10 bg-white/80 px-3 py-2.5 shadow-xs ring-1 ring-black/5 ring-inset backdrop-blur-2xl backdrop-saturate-200 dark:border-white/12 dark:bg-card/85 dark:ring-white/10"
		>
			<Button variant="ghost" class="apple-press h-9 px-2 text-sm font-bold text-primary hover:bg-primary/10 hover:text-primary [&_svg]:size-4.5" onclick={back}>
				<ChevronRight class="rotate-180" /> رجوع
			</Button>
			<h1 class="flex items-center gap-1.5 text-base font-bold text-foreground">
				{#if draftId}<FileText class="size-4 text-amber-600" />مسودة{:else}طلب جديد{/if}
			</h1>
			<!-- Balances the back button so the title sits centred; on a draft it
			     says whether the last change has reached the server -->
			<div class="flex w-20 shrink-0 justify-end">
				{#if draftId}
					<span
						class={cn(
							'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold whitespace-nowrap',
							saveState === 'saved' && 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
							saveState === 'saving' && 'bg-muted text-muted-foreground',
							saveState === 'offline' && 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
							(saveState === 'conflict' || saveState === 'gone' || saveState === 'converted') && 'bg-red-500/12 text-red-700 dark:text-red-300'
						)}
						title={lastSavedAt ? `آخر حفظ ${formatStockRelative(lastSavedAt)}` : undefined}
					>
						{#if saveState === 'saving' || (saveState === 'saved' && unsaved)}
							<Loader2 class="size-3 animate-spin" /> يحفظ
						{:else if saveState === 'saved'}
							<CircleCheck class="size-3" /> محفوظ
						{:else if saveState === 'offline'}
							<CloudOff class="size-3" /> على الجهاز
						{:else}
							<TriangleAlert class="size-3" /> انتبه
						{/if}
					</span>
				{/if}
			</div>
		</header>

		<div class="mx-auto w-full max-w-2xl flex-1 space-y-4 overflow-y-auto px-3.5 pb-8 pt-4">
			<!-- Draft states that need the operator: someone else saved, it was
			     deleted elsewhere, it is already an order, or it is offline -->
			{#if saveState === 'conflict' && conflict}
				<div class="space-y-2.5 rounded-2xl border border-red-500/30 bg-red-500/10 p-3.5 text-[13px] leading-5 text-red-800 dark:text-red-300">
					<p class="flex items-start gap-2 font-bold">
						<TriangleAlert class="mt-0.5 size-4 shrink-0" />
						عدّل {conflict.updatedBy ?? 'موظف آخر'} هذه المسودة {formatStockRelative(conflict.updatedAt)}، بعد آخر نسخة عندك.
					</p>
					<p class="text-xs opacity-90">لم يُحفظ شيء فوق تعديله. اختر أي نسخة تبقى:</p>
					<div class="grid grid-cols-2 gap-2">
						<Button variant="outline" class="h-10 bg-background font-bold" onclick={takeTheirs}>تحميل نسخته</Button>
						<Button class="h-10 font-bold" onclick={keepMine}>حفظ نسختي فوقها</Button>
					</div>
				</div>
			{:else if saveState === 'gone'}
				<div class="space-y-2.5 rounded-2xl border border-red-500/30 bg-red-500/10 p-3.5 text-[13px] leading-5 text-red-800 dark:text-red-300">
					<p class="flex items-start gap-2 font-bold">
						<TriangleAlert class="mt-0.5 size-4 shrink-0" /> حُذفت هذه المسودة من جهاز آخر.
					</p>
					<p class="text-xs opacity-90">ما تراه هنا لم يُحذف بعد من هذه الشاشة.</p>
					<Button class="h-10 w-full font-bold" onclick={resaveAsNew}>حفظها كمسودة جديدة</Button>
				</div>
			{:else if saveState === 'converted'}
				<div class="flex items-center gap-2 rounded-2xl border border-sky-500/30 bg-sky-500/10 p-3.5 text-[13px] font-bold text-sky-800 dark:text-sky-300">
					<CircleCheck class="size-4 shrink-0" /> حُوّلت هذه المسودة إلى طلب من جهاز آخر — لا حاجة لحفظها.
				</div>
			{:else if saveState === 'offline'}
				<div class="flex items-center gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[13px] leading-5 text-amber-800 dark:text-amber-300">
					<CloudOff class="size-4 shrink-0" /> غير متصل — تعديلاتك محفوظة على هذا الجهاز وستُرسل تلقائياً عند الاتصال.
				</div>
			{/if}

			<!-- ① Customer ------------------------------------------------------- -->
			<section class="relative z-40 space-y-3 rounded-3xl border border-black/[0.08] bg-white/78 p-4.5 shadow-[0_1px_3px_rgba(0,0,0,0.04),0_8px_24px_rgba(0,0,0,0.05),inset_0_1px_0_0_rgba(255,255,255,0.95)] ring-1 ring-white/80 ring-inset backdrop-blur-2xl dark:border-white/[0.12] dark:bg-card/75 dark:shadow-[0_4px_16px_rgba(0,0,0,0.35),0_12px_32px_rgba(0,0,0,0.25),inset_0_1px_0_0_rgba(255,255,255,0.12)] dark:ring-white/[0.08]">
				{@render legend('1', 'معلومات الزبون')}

				<CustomerMagicSearch onPick={pickCustomer} onSmartPaste={smartFill} />

				<div class="space-y-1">
					<div class="flex items-center gap-2" oninput={onPhoneInput('phone')} onfocusout={onPhoneLeave('phone')}>
						<FloatingField
							id="new-phone"
							label="الهاتف"
							type="tel"
							inputmode="tel"
							dir="ltr"
							placeholder={example}
							bind:value={phone}
							invalid={Boolean(phone.trim()) && !phoneValid}
							class="flex-1"
						/>
						<CountryCodeSelect id="new-phone-cc" bind:value={dial} />
					</div>
					<!-- Fixed-height slot: the WhatsApp check lands ~450ms after typing
					     stops, and a line appearing there used to shove every field
					     below it down mid-tap. The add-a-second-phone link shares the
					     row rather than taking one of its own. -->
					<div class="flex items-center justify-between gap-2">
						<p class="min-h-5 min-w-0 truncate text-[13px] leading-5">
							{#if phone.trim() && !phoneValid}
								<span class="font-semibold text-red-600">رقم غير صحيح — مثال: <span dir="ltr">{dial === IRAQ_DIAL ? '07701234567' : example}</span></span>
							{:else if waStatus === 'checking'}
								<span class="text-muted-foreground">جارٍ التحقق من واتساب…</span>
							{:else if waStatus === 'yes'}
								<span class="font-semibold text-green-600">✓ يمتلك واتساب</span>
							{:else if waStatus === 'no'}
								<span class="font-semibold text-red-600">✗ لا يمتلك واتساب</span>
							{/if}
						</p>
						{#if !showPhone2}
							<button
								type="button"
								class="apple-press inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-primary underline decoration-dashed underline-offset-4 hover:text-primary/80"
								onclick={() => {
									showPhone2 = true;
									void tick().then(() => document.getElementById('new-phone2')?.focus());
								}}
							>
								<Plus class="size-3.5" /> هاتف إضافي
							</button>
						{/if}
					</div>
				</div>

				{#if noIraqiPhone}
					<div class="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[13px] leading-5 text-amber-800 dark:text-amber-300">
						<AlertTriangle class="mt-0.5 size-4 shrink-0" />
						<p>
							الوسيط لا يقبل أرقاماً خارج العراق. أضف رقم المستلم في العراق كهاتف إضافي،
							وإلا فالطلب يُرسل مع مندوبنا فقط.
						</p>
					</div>
				{/if}

				<!-- Sits with the number it belongs to, folded until asked for -->
				{#if showPhone2}
					<div class="space-y-1">
						<div class="flex items-center gap-2" oninput={onPhoneInput('phone2')} onfocusout={onPhoneLeave('phone2')}>
							<FloatingField
								id="new-phone2"
								label="هاتف إضافي"
								type="tel"
								inputmode="tel"
								dir="ltr"
								placeholder={example2}
								bind:value={phone2}
								invalid={Boolean(phone2.trim()) && !phone2Valid}
								class="flex-1"
							/>
							<CountryCodeSelect id="new-phone2-cc" bind:value={dial2} />
							<Button
								variant="ghost"
								size="icon"
								class="apple-press size-12 shrink-0 rounded-xl"
								onclick={hidePhone2}
								aria-label="إلغاء الهاتف الإضافي"
							>
								<X class="size-5" />
							</Button>
						</div>
						<p class="min-h-5 text-[13px] leading-5">
							{#if phone2.trim() && !phone2Valid}
								<span class="font-semibold text-red-600">رقم غير صحيح — مثال: <span dir="ltr">{dial2 === IRAQ_DIAL ? '07701234567' : example2}</span></span>
							{:else if wa2Status === 'checking'}
								<span class="text-muted-foreground">جارٍ التحقق من واتساب…</span>
							{:else if wa2Status === 'yes'}
								<span class="font-semibold text-green-600">✓ واتساب</span>
							{:else if wa2Status === 'no'}
								<span class="font-semibold text-red-600">✗ لا واتساب</span>
							{/if}
						</p>
					</div>
				{/if}

				<div class="space-y-1">
					<FloatingField
						id="new-name"
						label="اسم الزبون (اختياري)"
						placeholder={DEFAULT_NAME}
						bind:value={name}
					/>
					<p class="min-h-5 text-[13px] leading-5 text-muted-foreground">
						{#if !name.trim()}يُحفظ باسم «{DEFAULT_NAME}» إن ترك فارغاً{/if}
					</p>
				</div>

				<!-- Past-customer addresses. Sits at the foot of the section on
				     purpose: it appears 350ms after the phone is typed, so anything
				     under it moves — put it where the next thing to move is the
				     next section, not the name field being typed into. -->
				{#if warnings?.openOrder}
					{@const o = warnings.openOrder}
					<div class="flex items-center gap-2.5 rounded-2xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[13px] leading-5 text-red-700 dark:text-red-300">
						<AlertTriangle class="size-4.5 shrink-0" />
						<p class="flex-1">
							<span class="font-extrabold">لهذا الرقم طلب لم يُرسل بعد</span>
							— {getStatusLabel(o.status)} · <span dir="ltr">{orderLabel(o)}</span>
							<span class="block text-xs opacity-80">تأكد أنه ليس طلباً مكرراً</span>
						</p>
						<a
							href="{base}/order/{orderSlug(o)}/"
							class="shrink-0 rounded-lg bg-red-500/15 px-2.5 py-1 text-xs font-bold hover:bg-red-500/25"
						>
							فتح
						</a>
					</div>
				{/if}
				{#if warnings?.draft && warnings.draft.id !== draftId}
					<div class="flex items-center gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[13px] leading-5 text-amber-800 dark:text-amber-300">
						<FileText class="size-4.5 shrink-0" />
						<p class="flex-1">
							<span class="font-extrabold">لهذا الرقم مسودة لم تكتمل</span>
							— {warnings.draft.itemsCount} منتج · {formatStockRelative(warnings.draft.updatedAt)}
						</p>
						<a
							href="{base}/new?draft={warnings.draft.id}"
							data-sveltekit-reload
							class="shrink-0 rounded-lg bg-amber-500/15 px-2.5 py-1 text-xs font-bold hover:bg-amber-500/25"
						>
							إكمالها
						</a>
					</div>
				{/if}
				{#if warnings?.inTransit}
					{@const o = warnings.inTransit}
					<div class="flex items-center gap-2.5 rounded-2xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2.5 text-[13px] leading-5 text-sky-800 dark:text-sky-300">
						<Truck class="size-4.5 shrink-0" />
						<p class="flex-1">
							<span class="font-extrabold">لديه طلب في الطريق</span>
							— أُرسل {formatStockRelative(o.createdAt)}{#if o.trackingNumber} · <span dir="ltr">{o.trackingNumber}</span>{/if}
						</p>
						<a
							href="{base}/order/{orderSlug(o)}/"
							class="shrink-0 rounded-lg bg-sky-500/15 px-2.5 py-1 text-xs font-bold hover:bg-sky-500/25"
						>
							فتح
						</a>
					</div>
				{/if}
				{#if warnings && warnings.returnedCount > 0}
					<div class="flex items-center gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[13px] leading-5 text-amber-800 dark:text-amber-300">
						<RotateCcw class="size-4.5 shrink-0" />
						<p>
							{#if warnings.lastReturned}<span class="font-extrabold">آخر طلب لهذا الرقم رُجِع.</span>{/if}
							رُجِع {warnings.returnedCount} من {warnings.shippedCount} طلبات أُرسلت له — يُفضّل الاتصال به قبل الإرسال.
						</p>
					</div>
				{/if}

				{#if lookup}
					<div class="space-y-2 rounded-2xl border border-primary/30 bg-primary/10 p-3.5 ring-1 ring-primary/20 ring-inset">
						<p class="text-sm font-extrabold text-primary">زبون سابق: {lookup.name}</p>
						{#if lookupAddresses.length}
							<p class="text-xs font-semibold text-muted-foreground">اضغط على عنوان لتعبئته:</p>
							<div class="space-y-1.5">
								{#each lookupAddresses as addr (addr.id)}
									<button
										type="button"
										onclick={() => applyAddress(addr)}
										class={cn(
											'apple-press flex w-full items-start gap-2.5 rounded-xl border p-2.5 text-right text-sm transition-all',
											selectedAddrId === addr.id
												? 'border-primary bg-primary/15 ring-2 ring-primary'
												: 'border-border/60 bg-card/60 hover:bg-card'
										)}
									>
										<MapPin class="mt-0.5 size-4 shrink-0 text-primary" />
										<span class="flex-1">
											<span class="font-bold text-foreground">{addr.cityName}{addr.regionName ? ' — ' + addr.regionName : ''}</span>
											{#if addr.fullAddress}<span class="block text-xs text-muted-foreground">{addr.fullAddress}</span>{/if}
										</span>
										{#if selectedAddrId === addr.id}
											<Check class="mt-0.5 size-4 shrink-0 text-primary" />
										{:else if addr.isDefault}
											<span class="shrink-0 text-[10px] font-black text-primary">افتراضي</span>
										{/if}
									</button>
								{/each}
							</div>
						{/if}
					</div>
				{/if}

				<!-- Whose ERP account the invoice goes on. Last in the section for the
				     same reason as the past-customer card: it lands after a pause in
				     the typing, and nothing the operator is typing into sits under it. -->
				{#if manualInvoice && !onAccount}
					<!-- The invoice exists already; whose account it is on is the ERP's. -->
				{:else if erpPick}
					<div class="flex items-center gap-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-[13px] leading-5 text-emerald-800 dark:text-emerald-300">
						<Receipt class="size-4.5 shrink-0" />
						<p class="min-w-0 flex-1">
							<span class="font-extrabold">{onAccount ? 'البضاعة على حساب الموزع — تُسدّد شهرياً' : 'الفاتورة على حساب الزبون في الـERP'}</span>
							— {erpPick.name}{#if erpPick.code}<span class="mx-1.5 opacity-50">·</span><span dir="ltr">{erpPick.code}</span>{/if}
						</p>
						<button
							type="button"
							onclick={() => (erpSearchOpen = true)}
							class="shrink-0 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs font-bold hover:bg-emerald-500/25"
						>
							تغيير
						</button>
						{#if !onAccount}
							<button
								type="button"
								onclick={unpickErp}
								class="shrink-0 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs font-bold hover:bg-emerald-500/25"
							>
								حساب الفرع
							</button>
						{/if}
					</div>
				{:else if onAccount}
					<!-- On account with no account yet: the order cannot be saved
					     until the distributor's ERP account is chosen. -->
					<div id="new-on-account" class="space-y-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-amber-800 dark:text-amber-300">
						<p class="flex items-start gap-2.5 text-[13px] leading-5">
							<Receipt class="mt-0.5 size-4.5 shrink-0" />
							<span>
								<span class="block text-sm font-extrabold">اختر حساب الموزع في الـERP</span>
								طلب «على الحساب» يُفوتر على الموزع، لا على الفرع.
							</span>
						</p>
						{#each erpMatches as m (m.id)}
							<button
								type="button"
								onclick={() => pickErp(m)}
								class="apple-press flex w-full items-center gap-2.5 rounded-xl border border-border/60 bg-card/70 p-2.5 text-right text-sm transition-all hover:bg-card"
							>
								<span class="min-w-0 flex-1">
									<span class="block truncate font-bold text-foreground">{m.name}</span>
									<span class="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
										{#if m.code}<span dir="ltr">{m.code}</span>{/if}
										{#if m.phone}<span dir="ltr">{m.phone}</span>{/if}
									</span>
								</span>
								<span class="shrink-0 text-xs font-bold text-foreground">اختيار</span>
							</button>
						{/each}
						<button
							type="button"
							onclick={() => (erpSearchOpen = true)}
							class="apple-press w-full rounded-xl px-2.5 py-1.5 text-xs font-bold hover:bg-amber-500/10"
						>
							ابحث في زبائن الـERP
						</button>
					</div>
				{:else if erpAsk}
					<div
						transition:fade={{ duration: 150 }}
						class="space-y-2 rounded-2xl border border-violet-500/30 bg-violet-500/10 p-3.5 ring-1 ring-violet-500/15 ring-inset"
					>
						<div class="flex items-start gap-2.5 text-violet-800 dark:text-violet-300">
							<Receipt class="mt-0.5 size-4.5 shrink-0" />
							<p class="text-[13px] leading-5">
								<span class="block text-sm font-extrabold">{erpMatches.length > 1 ? 'حسابات في الـERP تشبه هذا الزبون' : 'لهذا الزبون حساب في الـERP'}</span>
								سجّل الفاتورة على حسابه بدل حساب الفرع؟
							</p>
						</div>
						<div class="space-y-1.5">
							{#each erpMatches as m (m.id)}
								<button
									type="button"
									onclick={() => pickErp(m)}
									class="apple-press flex w-full items-center gap-2.5 rounded-xl border border-border/60 bg-card/70 p-2.5 text-right text-sm transition-all hover:bg-card"
								>
									<span class="min-w-0 flex-1">
										<span class="block truncate font-bold text-foreground">{m.name}</span>
										<span class="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
											{#if m.code}<span dir="ltr">{m.code}</span>{/if}
											{#if m.phone}<span dir="ltr">{m.phone}</span>{/if}
											{#if m.match.includes('phone')}<span class="rounded-md bg-emerald-500/15 px-1.5 font-bold text-emerald-700 dark:text-emerald-300">نفس الرقم</span>{/if}
											{#if m.match.includes('name')}<span class="rounded-md bg-violet-500/15 px-1.5 font-bold text-violet-700 dark:text-violet-300">نفس الاسم</span>{/if}
											{#if m.reseller}<span class="rounded-md bg-amber-500/15 px-1.5 font-bold text-amber-800 dark:text-amber-300">موزع: {m.reseller}</span>{/if}
											{#if m.sharedCode}<span class="rounded-md bg-red-500/12 px-1.5 font-bold text-red-700 dark:text-red-300">رمز مكرر</span>{/if}
										</span>
									</span>
									<span class="shrink-0 rounded-lg bg-violet-600 px-2.5 py-1.5 text-xs font-bold text-white">على حسابه</span>
								</button>
							{/each}
						</div>
						<div class="flex gap-1.5">
							<button
								type="button"
								onclick={() => (erpSearchOpen = true)}
								class="apple-press flex-1 rounded-xl px-2.5 py-1.5 text-xs font-bold text-violet-700 hover:bg-violet-500/10 dark:text-violet-300"
							>
								ليس هو؟ ابحث في الـERP
							</button>
							<button
								type="button"
								onclick={declineErp}
								class="apple-press flex-1 rounded-xl px-2.5 py-1.5 text-xs font-bold text-muted-foreground hover:bg-black/5 dark:hover:bg-white/5"
							>
								لا، أبقِها على حساب الفرع
							</button>
						</div>
					</div>
				{:else if name.trim() || phoneValid}
					<!-- No account offered (or turned down): the branch is billed, and
					     the customer's own account is still one search away. -->
					<div class="flex items-center gap-2 px-1 text-xs text-muted-foreground">
						<Receipt class="size-3.5 shrink-0" />
						<span class="flex-1">الفاتورة على حساب الفرع</span>
						<button
							type="button"
							onclick={() => (erpSearchOpen = true)}
							class="shrink-0 rounded-lg px-2 py-1 font-bold text-violet-700 hover:bg-violet-500/10 dark:text-violet-300"
						>
							اختيار حساب الزبون في الـERP
						</button>
					</div>
				{/if}
				<!-- A hand-made invoice, linked from the start. -->
				{#if showInvoiceLink}
					<div id="new-invoice-link" class="space-y-1.5">
						<div class="flex items-center gap-2">
							<Receipt class="text-muted-foreground size-3.5 shrink-0" />
							<span class="flex-1 text-xs font-bold">رابط فاتورة ERP يدوية</span>
							<button
								type="button"
								onclick={() => { invoiceLink = ''; showInvoiceLink = false; }}
								class="text-muted-foreground shrink-0 rounded-lg px-2 py-0.5 text-xs font-bold hover:bg-black/5 dark:hover:bg-white/5"
							>
								إزالة
							</button>
						</div>
						<input
							type="text"
							dir="ltr"
							inputmode="url"
							autocomplete="off"
							placeholder={INVOICE_URL_HINT}
							bind:value={invoiceLink}
							class="border-input bg-background/70 focus:ring-primary/30 h-10 w-full rounded-xl border px-3 text-left text-sm outline-none focus:ring-2 {invoiceLinkBad ? 'border-rose-500/70' : ''}"
						/>
						{#if invoiceLinkBad}
							<p class="text-xs font-semibold text-rose-600 dark:text-rose-400">رابط غير صالح — الصق رابط صفحة الفاتورة في الـERP أو رقمها</p>
						{:else if manualInvoice}
							<p class="text-xs font-semibold text-emerald-700 dark:text-emerald-400">لن تُنشأ فاتورة عند التجهيز — هذه هي فاتورة الطلب</p>
						{/if}
					</div>
				{:else}
					<button
						type="button"
						onclick={() => { showInvoiceLink = true; requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#new-invoice-link input')?.focus()); }}
						class="text-muted-foreground flex items-center gap-2 px-1 text-xs font-bold hover:text-foreground"
					>
						<Receipt class="size-3.5 shrink-0" />
						الفاتورة مسجّلة يدوياً؟ أضف رابطها
					</button>
				{/if}
				<ErpCustomerSearchDialog
					bind:open={erpSearchOpen}
					initialQuery={name}
					currentId={erpPick?.id ?? null}
					onPick={pickErp}
				/>
			</section>

			<!-- ② Address -------------------------------------------------------- -->
			<section class="relative z-30 space-y-3 rounded-3xl border border-black/[0.08] bg-white/78 p-4.5 shadow-[0_1px_3px_rgba(0,0,0,0.04),0_8px_24px_rgba(0,0,0,0.05),inset_0_1px_0_0_rgba(255,255,255,0.95)] ring-1 ring-white/80 ring-inset backdrop-blur-2xl dark:border-white/[0.12] dark:bg-card/75 dark:shadow-[0_4px_16px_rgba(0,0,0,0.35),0_12px_32px_rgba(0,0,0,0.25),inset_0_1px_0_0_rgba(255,255,255,0.12)] dark:ring-white/[0.08]">
				{@render legend('2', 'العنوان والتوصيل')}

				<div class="grid grid-cols-2 gap-2">
					<!-- Both pick-only: the carrier takes ids, never a typed name. The
					     cities come most-ordered first, all 18 of them. -->
					<div id="new-city">
						<SearchableSelect
							id="new-city-input"
							label="المدينة"
							items={cities}
							bind:value={city}
							onSelect={onCityChange}
							limit={Infinity}
						/>
					</div>

					<!-- Always the same control, disabled until a city is picked. -->
					<div id="new-region">
						<SearchableSelect
							id="new-region-input"
							label="المنطقة"
							items={regions}
							bind:value={region}
							placeholder={!city.id
								? 'اختر المدينة أولاً'
								: regionsLoading
									? 'جاري التحميل…'
									: 'ابحث…'}
							disabled={!city.id || regionsLoading || regions.length === 0}
						/>
					</div>
				</div>

				<FloatingField
					id="new-address"
					label="العنوان التفصيلي"
					placeholder="المنطقة، الزقاق، الدار…"
					bind:value={address}
				/>
			</section>

			<!-- ③ Products ------------------------------------------------------- -->
			{#if priceNotes.length}
				<div class="space-y-1.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-[13px] leading-5 text-amber-800 dark:text-amber-300">
					<p class="flex items-center gap-2 font-extrabold">
						<TriangleAlert class="size-4 shrink-0" /> أسعار تغيّرت منذ حفظ المسودة — راجعها:
					</p>
					{#each priceNotes as n (n.name)}
						<p class="flex justify-between gap-2 text-xs">
							<span class="truncate font-semibold">{n.name}</span>
							<span class="shrink-0 tabular-nums">المحفوظ {formatPrice(n.saved)} ← المفرد الآن {formatPrice(n.now)}</span>
						</p>
					{/each}
				</div>
			{/if}
			<section class="relative z-20 space-y-3 rounded-3xl border border-black/[0.08] bg-white/78 p-4.5 shadow-[0_1px_3px_rgba(0,0,0,0.04),0_8px_24px_rgba(0,0,0,0.05),inset_0_1px_0_0_rgba(255,255,255,0.95)] ring-1 ring-white/80 ring-inset backdrop-blur-2xl dark:border-white/[0.12] dark:bg-card/75 dark:shadow-[0_4px_16px_rgba(0,0,0,0.35),0_12px_32px_rgba(0,0,0,0.25),inset_0_1px_0_0_rgba(255,255,255,0.12)] dark:ring-white/[0.08]">
				{@render legend('3', `المنتجات (${items.length})`)}

				{#if items.length}
					<div class="space-y-2">
						{#each items as item, i (i)}
							<EditItemRow
								{item}
								onChange={(field, value) => updateItem(i, field, value)}
								onRemove={() => removeItem(i)}
							/>
						{/each}
					</div>
				{/if}

				<div class="flex items-center gap-2">
					<Button type="button" variant="outline" class="apple-press h-12 flex-1 rounded-2xl border-dashed border-primary/40 font-bold text-primary hover:bg-primary/5" onclick={addItem}>
						<Plus class="size-4" /> إضافة منتج
					</Button>
					<!-- Piece count follows the rows but stays editable -->
					<FloatingField
						id="new-items-number"
						label="القطع"
						type="number"
						inputmode="numeric"
						bind:value={itemsNumber}
						class="w-20 shrink-0"
						inputClass={cn('text-center font-bold tabular-nums', NO_SPINNER)}
					/>
				</div>
			</section>

			<!-- ④ Money ---------------------------------------------------------- -->
			<section
				class="relative z-10 space-y-3 rounded-3xl border p-4.5 shadow-[0_1px_3px_rgba(0,0,0,0.04),0_8px_24px_rgba(0,0,0,0.05),inset_0_1px_0_0_rgba(255,255,255,0.95)] ring-1 ring-inset backdrop-blur-2xl transition-colors dark:shadow-[0_4px_16px_rgba(0,0,0,0.35),0_12px_32px_rgba(0,0,0,0.25),inset_0_1px_0_0_rgba(255,255,255,0.12)]
					{autoTotal
						? 'border-emerald-500/40 bg-emerald-500/10 ring-emerald-500/20'
						: 'border-black/[0.08] bg-white/78 ring-white/80 dark:border-white/[0.12] dark:bg-card/75 dark:ring-white/[0.08]'}"
			>
				{@render legend('4', 'المبلغ والحسابات')}

				<div class="flex items-start gap-2">
					<FloatingField
						id="new-price"
						label={onAccount ? 'يُحصّل: التوصيل فقط (د.ع)' : 'المجموع الكلي (د.ع)'}
						type="number"
						inputmode="numeric"
						bind:value={price}
						disabled={autoTotal || onAccount}
						class="flex-1"
						inputClass={cn('text-xl font-black tabular-nums disabled:opacity-100', NO_SPINNER)}
					/>
					<FloatingField
						id="new-delivery"
						label="التوصيل"
						type="number"
						inputmode="numeric"
						bind:value={delivery}
						class="w-24 shrink-0"
						inputClass={cn('tabular-nums font-bold', NO_SPINNER)}
					/>
				</div>

				{#if canDiscount && !onAccount}
					<!-- On for everyone unless Katalog locked it (الفريق → «الخصم على الطلب»).
					     Off the goods; the ERP invoice carries it as its own discount. -->
					<div class="flex items-start gap-2">
						<FloatingField
							id="new-discount"
							label={discountMode === 'percent' ? 'خصم (%)' : 'خصم (د.ع)'}
							type="number"
							inputmode="decimal"
							bind:value={discountValue}
							disabled={items.length === 0}
							invalid={Boolean(discountProblem)}
							class="flex-1"
							inputClass={cn('tabular-nums font-bold', NO_SPINNER)}
						/>
						<div
							role="radiogroup"
							aria-label="وحدة الخصم"
							class="flex h-11 shrink-0 items-center gap-0.5 rounded-xl border border-border/60 bg-background p-1"
						>
							{#each [{ k: 'amount', l: 'د.ع' }, { k: 'percent', l: '%' }] as const as u (u.k)}
								<button
									type="button"
									role="radio"
									aria-checked={discountMode === u.k}
									disabled={items.length === 0}
									onclick={() => setDiscountMode(u.k)}
									class={cn(
										'h-full min-w-10 rounded-lg px-2.5 text-sm font-bold transition-colors disabled:opacity-50',
										discountMode === u.k
											? 'bg-foreground text-background'
											: 'text-muted-foreground hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
									)}
								>
									{u.l}
								</button>
							{/each}
						</div>
					</div>
					{#if discountProblem}
						<p class="text-[13px] font-bold text-rose-700 dark:text-rose-300">{discountProblem}</p>
					{:else if discountAmt > 0 && discountMode === 'percent'}
						<p class="text-[13px] font-medium text-amber-700 dark:text-amber-400">
							{discountTyped}% = <span class="font-bold tabular-nums">{formatPrice(discountAmt)}</span> د.ع — مقرّب لصالح الزبون ليكون المجموع من مضاعفات 250
						</p>
					{/if}
				{/if}

				<div class="flex items-center justify-between gap-2">
					<p class="min-h-5 truncate text-[13px] font-medium text-muted-foreground">
						{#if onAccount}
							المنتجات {formatPrice(itemsTotal)} على حساب الموزع — لا تُحصّل
						{:else if autoTotal}
							المنتجات {formatPrice(itemsTotal)}{discountAmt > 0 ? ` − الخصم ${formatPrice(discountAmt)}` : ''} + التوصيل {formatPrice(deliveryFee)}
						{:else if items.length}
							تلقائياً {formatPrice(itemsTotal - discountAmt + deliveryFee)} د.ع
						{:else if priceText !== '' && priceText === followed}
							التوصيل فقط حتى تضيف المنتجات أو تكتب المجموع
						{:else}
							أضف المنتجات ليُحسب المجموع تلقائياً
						{/if}
					</p>
					<label
						class={cn(
							'flex shrink-0 items-center gap-1.5 text-[13px] font-bold',
							items.length ? 'cursor-pointer text-muted-foreground' : 'text-muted-foreground/50'
						)}
					>
						<input
							type="checkbox"
							class="size-4 rounded-md accent-primary"
							bind:checked={manualTotal}
							disabled={items.length === 0 || onAccount}
						/>
						تعديل يدوي
					</label>
				</div>

				<!-- Monthly distributors: the goods go on their ERP account and only
				     the delivery is collected at their office. -->
				<button
					type="button"
					role="switch"
					aria-checked={onAccount}
					onclick={toggleOnAccount}
					class={cn(
						'apple-press flex w-full items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-right transition-colors',
						onAccount
							? 'border-foreground/25 bg-foreground/[0.06]'
							: 'border-border/60 hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
					)}
				>
					<Wallet class="size-4.5 shrink-0 text-muted-foreground" />
					<span class="min-w-0 flex-1">
						<span class="block text-sm font-extrabold">على الحساب — يحصّل التوصيل فقط</span>
						<span class="block text-xs text-muted-foreground">موزع يسدّد البضاعة شهرياً على حسابه في الـERP</span>
					</span>
					<span
						class={cn(
							'relative h-6 w-10 shrink-0 rounded-full transition-colors',
							onAccount ? 'bg-emerald-600' : 'bg-black/15 dark:bg-white/20'
						)}
					>
						<span
							class={cn(
								'absolute top-0.5 size-5 rounded-full bg-white shadow transition-all',
								onAccount ? 'start-[1.125rem]' : 'start-0.5'
							)}
						></span>
					</span>
				</button>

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

			<!-- ⑤ Options -------------------------------------------------------- -->
			<section class="relative space-y-3 rounded-3xl border border-black/[0.08] bg-white/78 p-4.5 shadow-[0_1px_3px_rgba(0,0,0,0.04),0_8px_24px_rgba(0,0,0,0.05),inset_0_1px_0_0_rgba(255,255,255,0.95)] ring-1 ring-white/80 ring-inset backdrop-blur-2xl dark:border-white/[0.12] dark:bg-card/75 dark:shadow-[0_4px_16px_rgba(0,0,0,0.35),0_12px_32px_rgba(0,0,0,0.25),inset_0_1px_0_0_rgba(255,255,255,0.12)] dark:ring-white/[0.08]">
				{@render legend('5', 'خيارات إضافية')}

				<!-- Routine and on by default -->
				<label class="apple-press flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-border/50 bg-card/50 p-3">
					<span class="flex min-w-0 items-center gap-2.5">
						<MessageCircle
							class={cn('size-5 shrink-0', sendWhatsapp ? 'text-emerald-600' : 'text-muted-foreground')}
						/>
						<span class="min-w-0">
							<span class="block text-sm font-bold text-foreground">إشعار واتساب للزبون</span>
							<span class="block text-[13px] text-muted-foreground">
								{sendWhatsapp
									? 'سيُرسل تأكيد الطلب للزبون'
									: 'لن يُرسل تأكيد الطلب، ولا رابط التتبع لاحقاً — يمكن تفعيله عند التجهيز'}
							</span>
						</span>
					</span>
					<Switch bind:checked={sendWhatsapp} class="shrink-0" />
				</label>

				<!-- Order assignment: the stock is at the other branch -->
				{#if stockHint?.elsewhere}
					<label class="apple-press flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-border/50 bg-card/50 p-3">
						<span class="flex min-w-0 items-center gap-2.5">
							<ArrowLeftRight class={cn('size-5 shrink-0', sendToBranch ? 'text-primary' : 'text-muted-foreground')} />
							<span class="min-w-0">
								<span class="block text-sm font-bold text-foreground">{stockHint.why} — تحويله؟</span>
								<span class="block text-[13px] text-muted-foreground">
									{sendToBranch
										? `يُحوَّل بعد إنشائه إلى ${stockHint.branchName}، والدور يختار الشخص`
										: 'يبقى الطلب لك'}
								</span>
							</span>
						</span>
						<Switch bind:checked={sendToBranch} class="shrink-0" />
					</label>
				{/if}

				<!-- Rare replacement -->
				<label
					class={cn(
						'apple-press flex cursor-pointer items-center justify-between gap-3 rounded-2xl border p-3 transition-colors',
						returnOrder
							? 'border-orange-500/50 bg-orange-500/10 text-orange-700 ring-1 ring-orange-500/20 ring-inset dark:text-orange-300'
							: 'border-border/50 bg-card/50 text-foreground'
					)}
				>
					<span class="flex min-w-0 items-center gap-2.5">
						<RotateCcw
							class={cn('size-5 shrink-0', returnOrder ? 'text-orange-600' : 'text-muted-foreground')}
						/>
						<span class="min-w-0">
							<span class="block text-sm font-bold text-foreground">طلب استبدال</span>
							<span class="block text-[13px] text-muted-foreground">
								عند إرجاع أو استبدال بضاعة
							</span>
						</span>
					</span>
					<Switch bind:checked={returnOrder} class="shrink-0" />
				</label>

				<!-- Printerless preprinted sticker -->
				{#if printerless}
					<div class="space-y-2 rounded-2xl border border-indigo-500/30 bg-indigo-500/10 p-3.5 ring-1 ring-indigo-500/20 ring-inset">
						<div class="flex items-center gap-2 text-sm font-extrabold text-indigo-700 dark:text-indigo-300">
							🏷️ ربط ملصق مطبوع مسبقاً <span class="text-[11px] font-normal text-muted-foreground">(اختياري)</span>
						</div>
						{#if preStickerId}
							<div class="flex items-center justify-between gap-2 rounded-xl bg-indigo-600 px-3.5 py-2.5 text-white shadow-xs">
								<span class="font-mono text-sm font-bold tabular-nums" dir="ltr">✓ {preStickerId}</span>
								<button
									type="button"
									class="apple-press text-xs font-bold underline underline-offset-2"
									onclick={() => {
										preStickerId = '';
										haptic(10);
									}}
								>
									إلغاء الربط
								</button>
							</div>
						{:else}
							<StickerScanner
								onValid={(code) => {
									preStickerId = code;
									haptic(20);
									toast.success(`تم قراءة الملصق: ${code}`);
								}}
								onReset={() => {
									preStickerId = '';
								}}
							/>
						{/if}
					</div>
				{/if}

				<!-- Notes toggle -->
				{#if showNotes}
					<div class="space-y-1.5">
						<FloatingField
							id="new-notes"
							label="ملاحظات الطلب"
							bind:value={notes}
							multiline
							rows={3}
						/>
					</div>
				{:else}
					<button
						type="button"
						class="apple-press inline-flex items-center gap-1.5 text-xs font-bold text-primary underline decoration-dashed underline-offset-4 hover:text-primary/80"
						onclick={() => {
							showNotes = true;
							void tick().then(() => document.getElementById('new-notes')?.focus());
						}}
					>
						<Plus class="size-3.5" /> إضافة ملاحظة
					</button>
				{/if}
			</section>
		</div>

		<!-- Apple Liquid Glass Action Dock (Sticky Bottom) -->
		<div
			class="sticky bottom-0 z-30 border-t border-black/10 bg-white/80 p-3.5 shadow-[0_-10px_35px_rgba(0,0,0,0.08)] ring-1 ring-black/5 ring-inset backdrop-blur-2xl backdrop-saturate-200 dark:border-white/15 dark:bg-card/85 dark:shadow-[0_-12px_40px_rgba(0,0,0,0.4)] dark:ring-white/15"
			style="padding-bottom: max(0.85rem, env(safe-area-inset-bottom));"
		>
			<!-- Live summary: the order as it is being built, one line, filling in
			     as each field is typed — who, where, how many, and how the total is
			     made. Missing parts show as a dash rather than vanishing, so the
			     line also says what is still empty. The total itself stays plain
			     below; only the products subtotal rolls. -->
			<div class="text-muted-foreground mx-auto mb-2.5 flex max-w-2xl flex-wrap items-center gap-x-3 gap-y-1 text-xs">
				<span class="flex min-w-0 items-center gap-1">
					<User class="size-3.5 shrink-0" />
					{#key name.trim() || '—'}
						<span in:fade={{ duration: 160 }} class={cn('truncate', name.trim() && 'text-foreground font-bold')}>{name.trim() || '—'}</span>
					{/key}
				</span>
				<span class="flex min-w-0 items-center gap-1">
					<MapPin class="size-3.5 shrink-0" />
					{#key city.name + region.name}
						<span in:fade={{ duration: 160 }} class={cn('truncate', city.name && 'text-foreground font-bold')}>
							{city.name ? city.name + (region.name ? ' — ' + region.name : '') : '—'}
						</span>
					{/key}
				</span>
				<span class="flex items-center gap-1">
					<Package class="size-3.5 shrink-0" />
					<span class={cn('tabular-nums', summaryPieces > 0 && 'text-foreground font-bold')}>{summaryPieces}</span> قطعة
				</span>
				{#if items.length > 0 && !manualTotal && !onAccount}
					<span class="flex items-center gap-1 tabular-nums" transition:fade={{ duration: 160 }}>
						منتجات
						<AnimatedNumber value={itemsTotal} format={(n) => formatPrice(n)} duration={600} class="text-foreground font-bold" />
						{#if discountAmt > 0}− خصم <span class="text-foreground font-bold">{formatPrice(discountAmt)}</span>{/if}
						+ توصيل <span class="text-foreground font-bold">{formatPrice(deliveryFee)}</span>
					</span>
				{/if}
			</div>
			<div class="mx-auto flex max-w-2xl items-center justify-between gap-3">
				<div class="min-w-0 flex-1 truncate">
					<div class="text-[11px] font-bold text-muted-foreground">{onAccount ? 'يُحصّل (التوصيل فقط — البضاعة على الحساب):' : 'المجموع مع التوصيل:'}</div>
					<!-- Plain text on purpose. This is the amount the courier collects, and
					     the operator checks it here before saving: it has to be the value in
					     the total field, always, with no animation between it and the truth. -->
					<div class="text-2xl font-black text-foreground tabular-nums">
						{formatPrice(Number(price) || 0)} <span class="text-xs font-bold text-muted-foreground">د.ع</span>
					</div>
				</div>
				{#if !draftId}
					<!-- Needs nothing filled in: a draft can be only the products.
					     Saves and goes back to the list, where it now waits -->
					<Button
						variant="outline"
						class="apple-press h-12 shrink-0 rounded-2xl px-3.5 text-sm font-bold"
						onclick={() => void saveDraftAndExit()}
						disabled={saving || !dirty || saveState === 'saving'}
						aria-label="حفظ كمسودة"
					>
						<FileText class="size-4" /> مسودة
					</Button>
				{:else if saveState !== 'converted'}
					<!-- An open draft: its changes save themselves, so the spare
					     button is for throwing it away (with undo) -->
					<Button
						variant="outline"
						class="apple-press h-12 shrink-0 rounded-2xl border-red-500/40 px-3.5 text-red-600 hover:bg-red-500/10"
						onclick={() => void deleteThisDraft()}
						disabled={saving || deletingDraft}
						aria-label="حذف المسودة"
					>
						<Trash2 class="size-4.5" />
					</Button>
				{/if}
				<Button
					class="apple-press h-12 shrink-0 rounded-2xl border border-emerald-400/30 bg-emerald-600 px-8 text-base font-bold text-white shadow-[0_4px_16px_rgba(16,185,129,0.35)] ring-1 ring-white/25 ring-inset transition-all hover:bg-emerald-500 active:bg-emerald-700"
					onclick={attemptSubmit}
					disabled={saving || priceInvalid || saveState === 'converted'}
				>
					{saving ? '…' : 'حفظ الطلب'}
				</Button>
			</div>
		</div>
	</div>

	<ConfirmDiscard
		bind:open={confirmLeave}
		onDiscard={discardAndLeave}
		onSaveDraft={saveState === 'conflict' || saveState === 'gone' ? undefined : saveDraftAndLeave}
		title={draftId ? 'تغييرات لم تُرسل بعد' : 'الطلب لم يُحفظ بعد'}
		body={draftId
			? 'آخر تعديلاتك على المسودة لم تصل للخادم بعد.'
			: 'احفظه كمسودة لتكمله لاحقاً، أو اخرج وسيتم فقدان ما أدخلته.'}
		discardLabel={draftId ? 'خروج بدون التعديلات' : 'تجاهل'}
	/>
{/if}
