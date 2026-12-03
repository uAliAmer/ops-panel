<script lang="ts">
	/** Weekly orders by destination, plus unresolved shipments from the prior fortnight.
	 * Vehicle positions illustrate the route. Carrier observations determine shipment stage. */
	import { onDestroy, untrack } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { api, type Order } from '$lib/api';
	import { IRAQ_GOVS, IRAQ_VIEWBOX, governorateOf } from '$lib/geo/iraqMap';
	import { ROADS, ROUTES, CITIES } from '$lib/geo/iraqRoads';
	import { baghdadPartsToIso, isoToBaghdadParts, nowBaghdadParts, formatBaghdadShort } from '$lib/utils/baghdadTime';
	import { mapStage, stageLabels, trackingLabel, type MapStage } from '$lib/geo/mapTracking';
	import { orderLabel } from '$lib/utils/orderSlug';
	import MapVan from './MapVan.svelte';
	import { formatPrice } from '$lib/utils/format';
	import { cn } from '$lib/utils';
	import { Plus, Minus, Maximize2, Pause, Play, RefreshCw, Search, X } from '@lucide/svelte';

	let { params = {}, onOpen }: { params?: Record<string, string>; onOpen: (o: Order) => void } = $props();

	const DAYS = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
	const MONTHS = ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول'];
	const LEFT_OUT = new Set(['REJECTED', 'CANCELLED']);
	const CARRY_DAYS = 14; // how far back a parcel still on the road is picked up

	/** Saturday 00:00 Baghdad of the current week, as y/m/d, and today's index in it. */
	function weekFrame() {
		const t = nowBaghdadParts();
		const dow = new Date(Date.UTC(t.y, t.m - 1, t.d)).getUTCDay(); // 0 = Sunday … 6 = Saturday
		const since = (dow + 1) % 7; // days since Saturday
		const start = new Date(Date.UTC(t.y, t.m - 1, t.d - since));
		return { y: start.getUTCFullYear(), m: start.getUTCMonth() + 1, d: start.getUTCDate(), today: since };
	}
	let frame = $state(weekFrame());
	const dayOf = (iso: string) => {
		const p = isoToBaghdadParts(iso);
		return Math.round((Date.UTC(p.y, p.m - 1, p.d) - Date.UTC(frame.y, frame.m - 1, frame.d)) / 86_400_000);
	};
	const dates = $derived(
		DAYS.map((name, i) => {
			const dt = new Date(Date.UTC(frame.y, frame.m - 1, frame.d + i));
			return { name, n: dt.getUTCDate(), month: dt.getUTCMonth() };
		})
	);

	let orders = $state<Order[]>([]);
	let carriedIds = $state(new Set<string>());
	/** the day an order sits on: its own, or -1 («من قبل») for one carried over */
	const BEFORE = -1;
	const dayIn = (o: Order) => (carriedIds.has(o.id) ? BEFORE : dayOf(o.createdAt));
	const dayLabel = (o: Order) => (carriedIds.has(o.id) ? 'من قبل' : (DAYS[dayOf(o.createdAt)] ?? ''));
	let loaded = $state(false);
	let failed = $state(false);
	let loading = $state(false);
	let updatedAt = $state('');
	const clockTime = new Intl.DateTimeFormat('ar-IQ', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Baghdad' });
	let seq = 0;

	async function load() {
		const mine = ++seq;
		loading = true;
		const next = weekFrame();
		const start = baghdadPartsToIso(next.y, next.m, next.d, 0, 0);
		const scope = { ...params };
		async function pages(filters: Record<string, string>) {
			const rows: Order[] = [];
			for (let page = 1; mine === seq; page++) {
				const res = await api.listOrders({ ...scope, ...filters, sortBy: 'createdAt', limit: 100, page });
				rows.push(...res.data);
				if (!res.data.length || page >= res.pagination.totalPages) break;
			}
			return rows;
		}
		try {
			const [week, older] = await Promise.all([
				pages({ dateFrom: start }),
				pages({
					status: 'SENT_TO_CARRIER',
					dateFrom: baghdadPartsToIso(next.y, next.m, next.d - CARRY_DAYS, 0, 0),
					dateTo: new Date(Date.parse(start) - 1).toISOString()
				})
			]);
			if (mine !== seq) return;
			const carried = older.filter((o) => ['out', 'attention'].includes(mapStage(o)) && !o.shipment?.carrierArchivedAt);
			const weekChanged = frame.d !== next.d || frame.m !== next.m || frame.y !== next.y;
			if (weekChanged || (day === BEFORE && !carried.length)) day = null;
			if (weekChanged || (hotDay === BEFORE && !carried.length)) hotDay = null;
			frame = next;
			carriedIds = new Set(carried.map((o) => o.id));
			orders = [...new Map([...carried, ...week].map((o) => [o.id, o])).values()].filter((o) => !LEFT_OUT.has(o.status));
			hideTip();
			updatedAt = clockTime.format(new Date());
			failed = false;
		} catch {
			if (mine === seq) failed = true;
		} finally {
			if (mine === seq) {
				loaded = true;
				loading = false;
			}
		}
	}

	// Reload when the channel changes, and every two minutes while the tab is
	// in view — the pane is on screen for hours and the week keeps moving.
	const paramKey = $derived(JSON.stringify(params));
	$effect(() => {
		paramKey;
		orders = [];
		updatedAt = '';
		hideTip();
		loaded = false;
		failed = false;
		pinned = null;
		query = '';
		stage = null;
		day = null;
		untrack(load);
	});
	const timer = setInterval(() => {
		if (!loading && document.visibilityState === 'visible') load();
	}, 120_000);
	onDestroy(() => { ++seq; clearInterval(timer); if (tween) cancelAnimationFrame(tween); });

	// ── the week, sliced ────────────────────────────────────────────────────
	let day = $state<number | null>(null); // pinned day filter
	let hotDay = $state<number | null>(null); // hover preview
	const shownDay = $derived(hotDay ?? day);

	const placed = $derived(orders.map((o) => ({ o, gov: governorateOf(o.cityName), day: dayIn(o) })));
	const perDay = $derived(DAYS.map((_, i) => placed.filter((p) => p.day === i).length));
	const carriedN = $derived(placed.filter((p) => p.day === BEFORE).length);
	const maxDay = $derived(Math.max(1, carriedN, ...perDay));
	const dayOrders = $derived(shownDay === null ? placed : placed.filter((p) => p.day === shownDay));
	let query = $state('');
	let stage = $state<MapStage | null>(null);
	const normalize = (s: string) => s.trim().toLowerCase().replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632));
	const term = $derived(normalize(query));
	const matched = $derived(term ? dayOrders.filter(({ o }) =>
		[name(o), orderLabel(o), o.submissionId, o.idempotencyKey, o.shipment?.trackingNumber]
			.some((value) => value && normalize(value).includes(term))) : dayOrders);
	const inView = $derived(stage ? matched.filter(({ o }) => mapStage(o) === stage) : matched);
	const stages = Object.keys(stageLabels) as MapStage[];
	const counts = $derived.by(() => {
		const totals = { wait: 0, out: 0, done: 0, returning: 0, attention: 0 };
		for (const { o } of matched) totals[mapStage(o)]++;
		return totals;
	});
	/** this week's own orders in view — the headline never counts the carried */
	const weekInView = $derived(inView.filter((p) => p.day !== BEFORE));
	const ownInView = $derived(weekInView.length);
	const weekGovCount = $derived(new Set(weekInView.map((p) => p.gov).filter(Boolean)).size);

	const olderCount = $derived(inView.length - ownInView);
	const byGov = $derived.by(() => {
		const m = new Map<string, Order[]>();
		for (const { gov, o } of inView) {
			if (!gov) continue;
			const list = m.get(gov);
			if (list) list.push(o);
			else m.set(gov, [o]);
		}
		return m;
	});
	const ranked = $derived([...byGov.entries()].map(([g, list]) => ({ g, n: list.length })).sort((a, b) => b.n - a.n));
	const rankOf = $derived(new Map(ranked.map((r, i) => [r.g, i])));
	const unplaced = $derived(inView.filter((p) => !p.gov).length);
	const max = $derived(Math.max(1, ...ranked.map((r) => r.n)));
	const level = (n: number) => (n > 0 ? Math.max(1, Math.ceil((Math.log(n + 1) / Math.log(max + 1)) * 5)) : 0);

	let hot = $state<string | null>(null);
	let pinned = $state<string | null>(null);
	const shown = $derived(pinned ?? hot);
	const pick = (g: string) => (pinned = pinned === g ? null : g);
	const govs = Object.entries(IRAQ_GOVS);

	const shownOrders = $derived(pinned ? (byGov.get(pinned) ?? []) : inView.map((p) => p.o));
	const noun = (n: number) => (n === 1 ? 'طلب' : n === 2 ? 'طلبان' : n >= 3 && n <= 10 ? 'طلبات' : 'طلباً');
	const name = (o: Order) => (o.suppressCustomerContact ? o.resellerName : o.customerName) || o.customerName || '-';

	// ── the roads ────────────────────────────────────────────────────────────
	const HUB_NAME = 'بغداد';
	const HUB = CITIES[HUB_NAME];
	const still = $derived(prefersReducedMotion.current);
	let paused = $state(false);
	/** 0..1 from an order id, stable across reloads: where along its road a van starts. */
	const spread = (id: string) => {
		let h = 2166136261;
		for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
		return ((h >>> 0) % 1000) / 1000;
	};
	const routes = $derived(
		ranked
			.filter((r) => r.g === HUB_NAME || ROUTES[r.g])
			.map((r, i) => {
				const route = ROUTES[r.g];
				const list = byGov.get(r.g) ?? [];
				const vehicles = list.filter((o) => mapStage(o) === 'out').slice(0, 4);
				// seconds: an unhurried drive — Hilla ~9s, Basra ~20s. Fast vans read
				// as a screensaver; slow ones as traffic you can follow.
				const dur = 9 + (route?.len ?? 0) / 32;
				return { g: r.g, i, n: r.n, d: route?.d, to: CITIES[r.g], vehicles, dur };
			})
	);
	let svgEl = $state<SVGSVGElement | null>(null);
	let boxEl = $state<HTMLDivElement | null>(null);
	let tip = $state<{ o: Order; x: number; y: number; above: boolean } | null>(null);
	$effect(() => {
		if (paused || still || tip) svgEl?.pauseAnimations();
		else svgEl?.unpauseAnimations();
	});
	function showTip(e: Event, o: Order) {
		const r = (e.currentTarget as Element).getBoundingClientRect();
		const b = boxEl?.getBoundingClientRect();
		if (!b) return;
		const half = Math.min(120, b.width / 2);
		tip = { o, x: Math.max(half, Math.min(b.width - half, r.left + r.width / 2 - b.left)), y: r.top - b.top > b.height / 2 ? r.top - b.top - 6 : r.bottom - b.top + 6, above: r.top - b.top > b.height / 2 };
	}
	function hideTip() { tip = null; }
	// ── zoom ─────────────────────────────────────────────────────────────────
	// The viewBox is the camera: the wheel zooms toward the pointer, a drag
	// pans, a double-click zooms in, and the corner buttons step and reset.
	// Lines are non-scaling, so roads and borders stay hairlines; the things
	// that MARK a place — count pills, vans, capitals, the depot — are drawn
	// at 1/zoom, so zooming spreads them apart instead of blowing them up.
	const [bx, by, bw, bh] = IRAQ_VIEWBOX.split(/\s+/).map(Number);
	let vb = $state({ x: bx, y: by, w: bw, h: bh });
	const zoom = $derived(bw / vb.w);
	const k = $derived(Math.max(0.3, 1 / zoom)); // marker scale
	const zoomed = $derived(zoom > 1.01);
	const MAX_ZOOM = 8;
	function clampBox(b: { x: number; y: number; w: number; h: number }) {
		const w = Math.min(bw, Math.max(bw / MAX_ZOOM, b.w));
		const h = (w * bh) / bw;
		const cx = Math.min(bx + bw, Math.max(bx, b.x + b.w / 2));
		const cy = Math.min(by + bh, Math.max(by, b.y + b.h / 2));
		const x = Math.min(bx + bw - w, Math.max(bx, cx - w / 2));
		const y = Math.min(by + bh - h, Math.max(by, cy - h / 2));
		return { x, y, w, h };
	}
	/** a client point in map units */
	function toMap(cx: number, cy: number) {
		const m = svgEl?.getScreenCTM();
		if (!m) return { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 };
		const pt = new DOMPoint(cx, cy).matrixTransform(m.inverse());
		return { x: pt.x, y: pt.y };
	}
	function scaledAt(f: number, at: { x: number; y: number }, from = vb) {
		const w = from.w / f;
		const h = from.h / f;
		return clampBox({ x: at.x - ((at.x - from.x) / from.w) * w, y: at.y - ((at.y - from.y) / from.h) * h, w, h });
	}
	let tween = 0;
	function glide(to: { x: number; y: number; w: number; h: number }) {
		cancelAnimationFrame(tween);
		if (still) {
			vb = to;
			return;
		}
		const from = { ...vb };
		const t0 = performance.now();
		const step = (t: number) => {
			const u = Math.min(1, (t - t0) / 260);
			const e = 1 - Math.pow(1 - u, 3);
			vb = {
				x: from.x + (to.x - from.x) * e,
				y: from.y + (to.y - from.y) * e,
				w: from.w + (to.w - from.w) * e,
				h: from.h + (to.h - from.h) * e
			};
			if (u < 1) tween = requestAnimationFrame(step);
		};
		tween = requestAnimationFrame(step);
	}
	const stepZoom = (f: number) => glide(scaledAt(f, { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 }));
	const resetZoom = () => glide({ x: bx, y: by, w: bw, h: bh });

	$effect(() => {
		const el = boxEl;
		if (!el) return;
		const onWheel = (e: WheelEvent) => {
			if (!(e.target instanceof Element) || !svgEl?.contains(e.target)) return;
			e.preventDefault();
			cancelAnimationFrame(tween);
			if (tip) hideTip();
			const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022));
			vb = scaledAt(f, toMap(e.clientX, e.clientY));
		};
		el.addEventListener('wheel', onWheel, { passive: false });
		return () => el.removeEventListener('wheel', onWheel);
	});

	// drag to pan; a drag is not a click on what it started over
	let drag: { id: number; x: number; y: number; vb: typeof vb } | null = null;
	let dragged = false;
	let panning = $state(false); // for the cursor only
	function panDown(e: PointerEvent) {
		if (e.button !== 0 || !zoomed) return;
		drag = { id: e.pointerId, x: e.clientX, y: e.clientY, vb: { ...vb } };
		dragged = false;
	}
	function panMove(e: PointerEvent) {
		if (!drag || e.pointerId !== drag.id || !svgEl) return;
		const dx = e.clientX - drag.x;
		const dy = e.clientY - drag.y;
		if (!dragged && Math.hypot(dx, dy) < 4) return;
		if (!dragged) {
			dragged = true;
			panning = true;
			try {
				svgEl.setPointerCapture(e.pointerId);
			} catch {
				/* a pointer the browser no longer tracks: pan without capture */
			}
			if (tip) hideTip();
		}
		const per = 1 / (svgEl.getScreenCTM()?.a || 1);
		vb = clampBox({ ...drag.vb, x: drag.vb.x - dx * per, y: drag.vb.y - dy * per });
	}
	function panUp(e: PointerEvent) {
		if (!drag || e.pointerId !== drag.id) return;
		drag = null;
		panning = false;
		// the click that ends a drag lands after this; let it see `dragged`
		setTimeout(() => (dragged = false), 0);
	}
	const pickG = (g: string) => !dragged && pick(g);
	const openO = (o: Order) => !dragged && onOpen(o);

</script>

<div class="wm">
	<header class="head">
		<div>
			<span class="eyebrow">
				{shownDay === null
					? 'هذا الأسبوع'
					: shownDay === BEFORE
						? 'شحنات من قبل السبت'
						: `${dates[shownDay].name} ${dates[shownDay].n} ${MONTHS[dates[shownDay].month]}`}
			</span>
			<p class="total">
				{#if shownDay === BEFORE}
					<b>{inView.length.toLocaleString('en-US')}</b>
					{noun(inView.length)}
				{:else}
					<b>{ownInView.toLocaleString('en-US')}</b>
					{noun(ownInView)}
				{/if}
				<span class="muted">في {shownDay === BEFORE ? ranked.length : weekGovCount} من 18 محافظة</span>
				{#if shownDay === null && olderCount}
					<span class="muted">· و{olderCount.toLocaleString('en-US')} من قبل</span>
				{/if}
			</p>
		</div>
		<div class="sync">
			<span class="muted range">{updatedAt ? `آخر تحديث ${updatedAt}` : `من السبت ${dates[0].n} ${MONTHS[dates[0].month]}`}</span>
			<button class="zb" aria-label="تحديث الخريطة" disabled={loading} onclick={() => load()}><RefreshCw class="size-4" /></button>
		</div>
	</header>

	<div class="body">
		<div class="mapbox">
			<div class="canvas" bind:this={boxEl}>
				<svg
					bind:this={svgEl}
					viewBox="{vb.x} {vb.y} {vb.w} {vb.h}"
					class={[zoomed && 'zoomed', panning && 'panning']}
					onpointerdown={panDown}
					onpointermove={panMove}
					onpointerup={panUp}
					onpointercancel={panUp}
					ondblclick={(e) => glide(scaledAt(2, toMap(e.clientX, e.clientY)))}
					role="group"
					aria-label={`طلبات هذا الأسبوع حسب المحافظة: ${ranked.map((r) => `${r.g} ${r.n}`).join('، ')}`}
				>
					{#each govs as [g, p] (g)}
						{@const n = byGov.get(g)?.length ?? 0}
						<path
							d={p.d}
							class={['gov', `l${level(n)}`, shown && shown !== g && 'dim']}
							style:animation-delay={`${(rankOf.get(g) ?? ranked.length) * 40}ms`}
							onpointerenter={() => (hot = g)}
							onpointerleave={() => (hot = null)}
							onclick={() => pickG(g)}
							role="presentation"
						/>
					{/each}
					{#if shown && IRAQ_GOVS[shown]}
						<path d={IRAQ_GOVS[shown].d} class="ring" />
					{/if}

					<!-- Iraq's main roads, under everything that moves -->
					<path d={ROADS.minor} class="road" />
					<path d={ROADS.major} class="road major" />

					<!-- the drives out of Baghdad, drawn in one after another -->
					{#each routes as r (r.g)}
						{#if r.d && (r.vehicles.length || shown === r.g)}
							<path
								d={r.d}
								pathLength="1"
								class={['arc', shown && shown !== r.g && 'dim', shown === r.g && 'lit']}
								style:--w={`${1.5 + Math.min(r.n, 8) * 0.35}px`}
								style:animation-delay={`${r.i * 90}ms`}
							/>
						{/if}

					{/each}

					<!-- the capitals the vans drive to -->
					{#each routes as r (r.g)}
						<circle cx={r.to.x} cy={r.to.y} r={5 * k} class={['city', shown && shown !== r.g && 'dim']} />
					{/each}

					<circle cx={HUB.x} cy={HUB.y} r={12 * k} class="city" />
					{#each govs as [g, p] (g)}
						{@const n = byGov.get(g)?.length ?? 0}
						{#if n > 0}
							{@const t = String(n)}
							{@const w = 22 + t.length * 15}
							<g
								class={['tag', shown === g && 'on']}
								style:animation-delay={`${(rankOf.get(g) ?? 0) * 40 + 180}ms`}
								onpointerenter={() => (hot = g)}
								onpointerleave={() => (hot = null)}
								onclick={() => pickG(g)}
								role="presentation"
								transform="translate({p.cx} {p.cy}) scale({k}) translate({-p.cx} {-p.cy})"
							>
								<rect x={p.cx - w / 2} y={p.cy - 18} width={w} height="36" rx="18" />
								<text x={p.cx} y={p.cy + 1}>{t}</text>
							</g>
						{/if}
					{/each}
					{#each routes as r (r.g)}
						{#each r.vehicles as o, i (o.id)}
							<MapVan order={o} path={r.d} duration={r.dur}
								phase={(i + 0.15 + 0.65 * spread(o.id)) / r.vehicles.length}
								position={r.d ? undefined : `translate(${HUB.x + (i % 2 ? 24 : -24) * k} ${HUB.y + (i < 2 ? -27 : 27) * k})`}
								scale={k} dim={!!shown && shown !== r.g}
								onInspect={showTip} onLeave={hideTip} onOpen={openO} />
						{/each}
					{/each}
				</svg>
				{#if shown}
					<span class="place-label">{shown} · {byGov.get(shown)?.length ?? 0}</span>
				{/if}

				<!-- zoom: the wheel and a drag do the same; these are for a trackpad-less hand -->
				<div class="zoomer">
					{#if !still && routes.some((r) => r.d && r.vehicles.length)}
						<button type="button" class="glass zb" title={paused ? 'استئناف حركة السيارات' : 'إيقاف حركة السيارات'} aria-label="إيقاف حركة السيارات" aria-pressed={paused} onclick={() => (paused = !paused)}>
							{#if paused}<Play class="size-4" />{:else}<Pause class="size-4" />{/if}
						</button>
					{/if}
					<button type="button" class="glass zb" aria-label="تكبير" onclick={() => stepZoom(1.6)} disabled={zoom >= MAX_ZOOM - 0.01}><Plus class="size-4" /></button>
					<button type="button" class="glass zb" aria-label="تصغير" onclick={() => stepZoom(1 / 1.6)} disabled={!zoomed}><Minus class="size-4" /></button>
					{#if zoomed}
						<button type="button" class="glass zb" aria-label="عرض العراق كاملاً" onclick={resetZoom}><Maximize2 class="size-4" /></button>
					{/if}
				</div>

				{#if tip}
					<!-- what the parcel under the pointer is -->
					<div class="tip" class:above={tip.above} style:left={`${tip.x}px`} style:top={`${tip.y}px`} aria-live="polite">
						<div class="tip-top">
							<b class="tip-name">{name(tip.o)}</b>
							<b class="tip-price">{formatPrice(tip.o.price)} <span class="muted">د.ع</span></b>
						</div>
						<div class="muted">{tip.o.cityName || ''}{tip.o.regionName ? ` · ${tip.o.regionName}` : ''}</div>
						<div class="tip-meta">
							<span class="dot leg-{mapStage(tip.o)}"></span>
							<span>{trackingLabel(tip.o)}</span>
							<span class="muted">· {dayLabel(tip.o)}</span>
							{#if tip.o.shipment?.trackingNumber}
								<span class="muted">·</span>
								<span class="muted tabular-nums" dir="ltr">{tip.o.shipment.trackingNumber}</span>
							{/if}
						</div>
						<div class="tip-hint"><bdi>{orderLabel(tip.o)}</bdi>{#if tip.o.shipment?.localDriverName} · {tip.o.shipment.localDriverName}{/if}</div>
					</div>
				{/if}

			</div>
			<p class="map-note">تمثّل السيارات الشحنات في الطريق. الحركة توضيحية والموقع الفعلي غير متاح.</p>
			<!-- The week, Saturday first. Hover previews a day, a click holds it. -->
			<div class={cn('days', carriedN && 'with-before')} role="group" aria-label="أيام الأسبوع">
				{#if carriedN}
					<!-- Still on the road from before Saturday: its own slot, so no
					     day of this week is credited with orders it did not take. -->
					<button
						type="button"
						class={cn('day before', day === BEFORE && 'on')}
						aria-pressed={day === BEFORE}
						title="شحنات من قبل السبت ما زالت قيد المتابعة"
						onpointerenter={() => (hotDay = BEFORE)}
						onpointerleave={() => (hotDay = null)}
						onclick={() => (day = day === BEFORE ? null : BEFORE)}
					>
						<span class="bar"><span class="fill" style:--h={`${(carriedN / maxDay) * 100}%`}></span></span>
						<span class="dn">من قبل</span>
						<span class="dc">{carriedN}</span>
					</button>
				{/if}
				{#each dates as dt, i (i)}
					{@const future = i > frame.today}
					<button
						type="button"
						class={cn('day', day === i && 'on', i === frame.today && 'today')}
						disabled={future}
						aria-pressed={day === i}
						onpointerenter={() => !future && (hotDay = i)}
						onpointerleave={() => (hotDay = null)}
						onclick={() => (day = day === i ? null : i)}
					>
						<span class="bar"><span class="fill" style:--h={`${(perDay[i] / maxDay) * 100}%`}></span></span>
						<span class="dn">{dt.name}</span>
						<span class="dc">{future ? '·' : perDay[i]}</span>
					</button>
				{/each}
			</div>
		</div>

		<aside class="side">
			<label class="lookup">
				<Search class="size-4 shrink-0" />
				<input type="search" placeholder="اسم الزبون، رقم الطلب أو التتبع" aria-label="بحث في طلبات الخريطة" bind:value={query} oninput={() => (pinned = null)} />
			</label>
			<div class="legend" role="group" aria-label="تصفية حسب حالة الشحنة">
				{#each stages as item (item)}
					{#if counts[item] || stage === item}
						<button type="button" aria-pressed={stage === item} onclick={() => { stage = stage === item ? null : item; pinned = null; }}>
							<i class="dot leg-{item}"></i>{stageLabels[item]} <b>{counts[item]}</b>
						</button>
					{/if}
				{/each}
			</div>
			{#if failed}
				<p class="hint" role="status">تعذّر تحديث طلبات الأسبوع.</p>
			{/if}
			{#if !loaded}
				<p class="hint">جاري التحميل…</p>
			{:else if pinned || term || stage}
				<div class="focus">
					<b class="name">{pinned ?? (term ? 'نتائج البحث' : stageLabels[stage!])}</b>
					<span class="muted">{shownOrders.length} {noun(shownOrders.length)}</span>
					{#if pinned}
						<button class="back" aria-label="كل المحافظات" onclick={() => (pinned = null)}><X class="size-4" /></button>
					{/if}
				</div>
				<ul class="orders">
					{#each shownOrders as o (o.id)}
						<li>
							<button type="button" class="ord" onclick={() => onOpen(o)}>
								<span class="dot leg-{mapStage(o)}"></span>
								<span class="order-main">
									<b>{name(o)}</b>
									<small>{[o.cityName, o.regionName].filter(Boolean).join(' · ')} · {dayLabel(o)}</small>
									<small>{trackingLabel(o)}{#if o.shipment?.alwaseetStatusAt} · {formatBaghdadShort(o.shipment.alwaseetStatusAt)}{/if}</small>
								</span>
								<span class="refs">
									<bdi>{orderLabel(o)}</bdi>
									{#if o.shipment?.trackingNumber}<small>تتبع <bdi>{o.shipment.trackingNumber}</bdi></small>{/if}
									<small>{formatPrice(o.price)} د.ع</small>
								</span>
							</button>
						</li>
					{:else}
						<li class="hint">لا توجد طلبات مطابقة.</li>
					{/each}
				</ul>
			{:else if !failed || orders.length}
				<ol class="list">
					{#each ranked as r, i (r.g)}
						<li>
							<button
								type="button"
								class="row"
								onpointerenter={() => (hot = r.g)}
								onpointerleave={() => (hot = null)}
								onclick={() => pick(r.g)}
							>
								<span class="gn">{r.g}</span>
								<span class="bar"><span class="fill" style:--w={`${Math.max(4, (r.n / max) * 100)}%`} style:--d={`${Math.min(i * 35, 420)}ms`}></span></span>
								<span class="n">{r.n}</span>
							</button>
						</li>
					{:else}
						<li class="hint">لا طلبات {shownDay === null ? 'هذا الأسبوع بعد' : 'في هذا اليوم'}.</li>
					{/each}
				</ol>
				{#if unplaced}<p class="hint">{unplaced} بلا محافظة معروفة.</p>{/if}
				<p class="hint">اختر محافظة لعرض طلباتها.</p>
			{/if}
		</aside>
	</div>
</div>

<style>
	/* Katalog's tokens, mapped onto the panel's:
	     --accent → --primary · --well → --muted · --text → --foreground
	     --text2 → --muted-foreground · --line2 → --border · --sel → --accent */
	/* ops: Katalog shades with its accent; the panel's --primary is near
	   black, which turned the country grey, so the map carries its own blue,
	   and the parcels their own three: waiting amber, on the way blue,
	   delivered green. */
	.wm {
		container-type: inline-size;
		--wm-accent: oklch(0.66 0.13 245);
		--wm-route: oklch(0.52 0.16 255);
		--wm-wait: oklch(0.78 0.15 75);
		--wm-out: oklch(0.6 0.19 258);
		--wm-done: oklch(0.7 0.16 155);
		--wm-bad: oklch(0.63 0.21 25);
		/* ops: on the light panel the page is near white, and so was an
		   empty governorate — the country vanished. A soft slate holds its
		   shape; the dark panel keeps the muted well it looks right on. */
		--wm-well: oklch(0.9 0.012 250);
		--wm-ease: cubic-bezier(0.23, 1, 0.32, 1);
		display: flex;
		flex-direction: column;
		gap: 18px;
		width: 100%;
		max-width: 980px;
		margin: 0 auto;
		padding: 28px 28px 32px;
		color: var(--foreground);
	}
	.sync { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
	.place-label {
		position: absolute;
		top: 8px;
		inset-inline-start: 8px;
		background: var(--card);
		border: 1px solid var(--border);
		border-radius: 8px;
		padding: 3px 10px;
		font-size: 12px;
		pointer-events: none;
	}
	.head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 12px;
	}
	.eyebrow {
		color: var(--muted-foreground);
		font-size: 12px;
		font-weight: 600;
	}
	.total {
		margin: 2px 0 0;
		font-size: 14px;
	}
	.total b {
		font-size: 28px;
		font-weight: 650;
		letter-spacing: -0.02em;
		font-variant-numeric: tabular-nums;
		margin-inline-end: 4px;
	}
	.muted {
		color: var(--muted-foreground);
	}
	.range {
		font-size: 12px;
	}
	.body {
		display: grid;
		grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
		gap: 28px;
		align-items: start;
	}
	.mapbox {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 14px;
		min-width: 0;
	}
	svg {
		display: block;
		width: 100%;
		touch-action: none;
		user-select: none;
		max-height: min(58vh, 560px);
		height: auto;
		overflow: hidden;
	}
	.gov {
		stroke: var(--background);
		stroke-width: 1.4px;
		stroke-linejoin: round;
		vector-effect: non-scaling-stroke;
		cursor: pointer;
		transition: opacity 0.2s var(--wm-ease);
		animation: rise 0.6s var(--wm-ease) both;
	}
	.gov.dim {
		opacity: 0.5;
	}
	.l0 { fill: var(--wm-well); }
	.l1 { fill: color-mix(in oklab, var(--wm-accent) 14%, var(--wm-well)); }
	.l2 { fill: color-mix(in oklab, var(--wm-accent) 32%, var(--wm-well)); }
	.l3 { fill: color-mix(in oklab, var(--wm-accent) 52%, var(--wm-well)); }
	.l4 { fill: color-mix(in oklab, var(--wm-accent) 74%, var(--wm-well)); }
	.l5 { fill: color-mix(in oklab, var(--wm-accent) 88%, var(--wm-well)); }
	:global(.dark) .wm {
		--wm-well: color-mix(in oklab, var(--muted) 80%, var(--background));
		--wm-accent: oklch(0.6 0.12 245);
		--wm-route: oklch(0.78 0.12 240);
		--wm-out: oklch(0.72 0.16 250);
	}

	/* ── roads ── */
	.road {
		fill: none;
		stroke: color-mix(in oklab, var(--foreground) 16%, transparent);
		stroke-width: 0.8px;
		stroke-linejoin: round;
		stroke-linecap: round;
		vector-effect: non-scaling-stroke;
		pointer-events: none;
	}
	.road.major {
		stroke: color-mix(in oklab, var(--foreground) 26%, transparent);
		stroke-width: 1.3px;
	}
	.city {
		fill: var(--card);
		stroke: var(--wm-route);
		stroke-width: 2px;
		vector-effect: non-scaling-stroke;
		pointer-events: none;
		transition: opacity 0.2s ease-out;
	}
	.city.dim {
		opacity: 0.3;
	}

	/* ── routes ── */
	.arc {
		fill: none;
		stroke: var(--wm-route);
		stroke-width: var(--w);
		stroke-linecap: round;
		vector-effect: non-scaling-stroke;
		opacity: 0.55;
		stroke-dasharray: 1;
		stroke-dashoffset: 1;
		animation: draw 0.9s var(--wm-ease) both;
		transition: opacity 0.2s ease-out;
		pointer-events: none;
	}
	.arc.lit {
		opacity: 1;
	}
	.arc.dim { opacity: .15; }
	@keyframes draw {
		to { stroke-dashoffset: 0; }
	}
	.canvas {
		position: relative;
		isolation: isolate;
		border: 1px solid var(--border);
		border-radius: 16px;
		background: color-mix(in oklab, var(--wm-well) 24%, var(--card));
		overflow: hidden;
	}
	.map-note {
		margin: -6px 0 0;
		font-size: 12px;
		text-align: center;
		color: var(--muted-foreground);
	}
	.lookup {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 12px;
		border: 1px solid var(--border);
		border-radius: 10px;
		color: var(--muted-foreground);
		background: var(--card);
	}
	.lookup:focus-within { outline: 2px solid var(--wm-route); }
	.lookup input { width: 100%; min-width: 0; font-size: 13px; color: var(--foreground); outline: none; }
	.legend { display: flex; gap: 6px; flex-wrap: wrap; }
	.legend:empty { display: none; }
	.legend button {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 4px 9px;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--card);
		font-size: 12px;
		cursor: pointer;
	}
	.legend button[aria-pressed='true'] { border-color: var(--wm-route); background: color-mix(in oklab, var(--wm-out) 12%, var(--card)); }
	.dot.leg-wait { background: var(--wm-wait); }
	.dot.leg-out { background: var(--wm-out); }
	.dot.leg-done { background: var(--wm-done); }
	.dot.leg-attention { background: var(--wm-bad); }
	.dot.leg-returning { background: #9a67c5; }
	.ring {
		fill: none;
		stroke: var(--foreground);
		stroke-width: 2px;
		stroke-linejoin: round;
		vector-effect: non-scaling-stroke;
		pointer-events: none;
	}
	.tag {
		cursor: pointer;
		animation: rise 0.5s var(--wm-ease) both;
	}
	.tag rect {
		fill: var(--card);
		stroke: var(--border);
		stroke-width: 1px;
		vector-effect: non-scaling-stroke;
	}
	.tag text {
		font-size: 21px;
		font-weight: 650;
		text-anchor: middle;
		dominant-baseline: central;
		fill: var(--foreground);
		font-variant-numeric: tabular-nums;
	}
	.tag.on rect {
		fill: var(--foreground);
		stroke: var(--foreground);
	}
	.tag.on text {
		fill: var(--background);
	}
	@keyframes rise {
		from { opacity: 0; }
	}

	/* ── zoom ── */
	svg.zoomed {
		cursor: grab;
	}
	svg.panning {
		cursor: grabbing;
	}
	svg.panning * {
		pointer-events: none;
	}
	.zoomer {
		position: absolute;
		top: 4px;
		inset-inline-end: 4px;
		z-index: 4;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.zb {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border-radius: 999px;
		color: var(--foreground);
		cursor: pointer;
	}
	.zb:disabled {
		opacity: 0.4;
		cursor: default;
	}

	/* ── the parcel card ── */
	.tip {
		position: absolute;
		z-index: 5;
		width: 240px;
		translate: -50% 0;
		max-width: 100%;
		padding: 10px 12px;
		border-radius: 14px;
		border: 1px solid color-mix(in oklab, var(--foreground) 10%, transparent);
		background: color-mix(in oklab, var(--card) 88%, transparent);
		-webkit-backdrop-filter: blur(16px) saturate(180%);
		backdrop-filter: blur(16px) saturate(180%);
		box-shadow: 0 12px 32px -12px rgb(0 0 0 / 0.3), 0 2px 6px rgb(0 0 0 / 0.06);
		font-size: 12.5px;
		line-height: 1.5;
		pointer-events: none;
	}
	.tip.above { translate: -50% -100%; }
	.tip-top {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
	}
	.tip-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 14px;
		font-weight: 650;
	}
	.tip-price {
		flex: none;
		font-weight: 650;
		font-variant-numeric: tabular-nums;
	}
	.tip-meta {
		display: flex;
		align-items: center;
		gap: 5px;
		margin-top: 2px;
	}
	.tip-hint {
		margin-top: 6px;
		padding-top: 6px;
		border-top: 1px solid var(--border);
		color: var(--muted-foreground);
		font-size: 11px;
	}

	/* ── the week strip ── */
	.days {
		display: grid;
		grid-template-columns: repeat(7, minmax(0, 1fr));
		gap: 6px;
	}
	.days.with-before {
		grid-template-columns: repeat(8, minmax(0, 1fr));
	}
	.day.before .dn {
		font-style: italic;
	}
	.day {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		padding: 6px 2px;
		border: 0;
		border-radius: 10px;
		background: transparent;
		color: var(--muted-foreground);
		font: inherit;
		cursor: pointer;
		transition: background-color 0.15s ease-out, color 0.15s ease-out;
	}
	.day:hover:not(:disabled),
	.day.on {
		background: color-mix(in oklab, var(--foreground) 6%, transparent);
		color: var(--foreground);
	}
	.day:disabled {
		cursor: default;
		opacity: 0.45;
	}
	.day .bar {
		display: flex;
		align-items: flex-end;
		width: 60%;
		height: 34px;
		border-radius: 4px;
		background: var(--wm-well);
		overflow: hidden;
	}
	.day .fill {
		width: 100%;
		height: var(--h);
		background: color-mix(in oklab, var(--wm-accent) 70%, var(--wm-well));
		border-radius: 4px 4px 0 0;
		transform-origin: bottom;
		animation: up 0.6s var(--wm-ease) both;
	}
	.day.on .fill,
	.day.today .fill {
		background: var(--wm-accent);
	}
	@keyframes up {
		from { transform: scaleY(0); }
	}
	.dn {
		font-size: 11.5px;
		font-weight: 600;
	}
	.day.today .dn {
		color: var(--foreground);
	}
	.dc {
		font-size: 12px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		color: var(--foreground);
	}

	/* ── the side ── */
	.side {
		display: flex;
		flex-direction: column;
		gap: 10px;
		min-width: 0;
	}
	.focus {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding-bottom: 8px;
		border-bottom: 1px solid var(--border);
	}
	.name {
		font-size: 20px;
		font-weight: 650;
		letter-spacing: -0.01em;
	}
	.list,
	.orders {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		max-height: min(56vh, 520px);
		overflow-y: auto;
	}
	.row,
	.ord {
		display: grid;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 36px;
		padding: 0 8px;
		border: 0;
		border-radius: 9px;
		background: transparent;
		color: var(--foreground);
		font: inherit;
		font-size: 13px;
		text-align: start;
		cursor: pointer;
		transition: background-color 0.15s ease-out;
	}
	.row {
		grid-template-columns: minmax(0, 7em) minmax(40px, 1fr) auto;
	}
	.ord {
		grid-template-columns: 8px minmax(0, 1fr) auto;
		padding: 8px;
		border-bottom: 1px solid var(--border);
	}
	.row:hover,
	.ord:hover {
		background: color-mix(in oklab, var(--foreground) 6%, transparent);
	}
	.gn, .order-main b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.order-main, .refs { display: flex; flex-direction: column; gap: 2px; }
	.refs { align-items: end; font-variant-numeric: tabular-nums; }
	.ord small { color: var(--muted-foreground); font-size: 11.5px; }
	.back { position: absolute; inset-inline-end: 0; top: 0; padding: 8px; cursor: pointer; }
	.dot {
		width: 8px;
		height: 8px;
		border-radius: 999px;
	}
	.row .bar {
		height: 6px;
		border-radius: 3px;
		background: var(--wm-well);
		overflow: hidden;
	}
	.row .fill {
		display: block;
		height: 100%;
		width: var(--w);
		border-radius: 3px;
		background: var(--wm-accent);
		transform-origin: right;
		animation: grow 0.7s var(--wm-ease) var(--d) both;
	}
	@keyframes grow {
		from { transform: scaleX(0); }
	}
	.n {
		min-width: 28px;
		text-align: end;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
	.hint {
		margin: 0;
		padding: 4px 8px;
		color: var(--muted-foreground);
		font-size: 12px;
	}
	@container (max-width: 620px) {
		.body {
			grid-template-columns: 1fr;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.gov,
		.tag,
		.fill {
			animation: none;
		}
		.arc {
			animation: none;
			stroke-dashoffset: 0;
		}
	}
</style>
