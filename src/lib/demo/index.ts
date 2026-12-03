/**
 * Demo mode — the panel with no backend behind it.
 *
 * `rawFetch` in $lib/api hands every request here when `DEMO` is on, and this
 * module answers it from the fixtures in `./fixtures`. Mutations are applied to
 * the in-memory store, so approving an order really does move it out of the
 * review tab for the rest of the session; a reload resets everything.
 *
 * Scope: the endpoints the panel calls while an operator works — auth, the
 * order list and detail, the lifecycle actions, packing, chat, reminders,
 * drivers and the reference data. Anything else falls through to a generic
 * empty-but-successful answer, which keeps a screen we have not seeded from
 * throwing rather than pretending it has data.
 *
 * Nothing in here runs when DEMO is off; the whole module is behind a dynamic
 * import so a production build does not carry the fixtures.
 */

import type { Order } from '../api';
import {
	demoCities,
	demoConversations,
	demoDrivers,
	demoMessages,
	demoOperators,
	demoOrders,
	demoRegions,
	demoReminders,
	demoRooms,
	demoUser
} from './fixtures';
import { assignRoutes, filterByAssignee, seedAssignments } from './assign';

// Mutable session state. Cloned so a reload is a clean slate.
const orders: Order[] = structuredClone(demoOrders);
// Order assignment: owners for the fixtures, and the handover routes.
seedAssignments(orders);
const reminders = structuredClone(demoReminders);
const messages = structuredClone(demoMessages);
const conversations = structuredClone(demoConversations);

const ok = (data: unknown, extra: Record<string, unknown> = {}) =>
	json({ success: true, data, ...extra });

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json' }
	});

const fail = (error: string, status = 400) => json({ success: false, error }, status);

/**
 * Resolve an order by any of the identifiers the panel routes on.
 *
 * The URL carries the slug, not the key: orderSlug() drops the `ORD-` prefix,
 * so `/order/2026-000344` has to find `ORD-2026-000344`, and an older order is
 * addressed by the first eight characters of its submissionId. Matching only
 * the full key works while the row is already in memory and fails the moment
 * someone opens or reloads the link directly.
 */
const findOrder = (id: string) =>
	orders.find(
		(o) =>
			o.id === id ||
			o.submissionId === id ||
			o.idempotencyKey === id ||
			o.idempotencyKey === `ORD-${id}` ||
			(o.submissionId ?? o.id).slice(0, 8) === id
	);

const touch = (o: Order) => {
	o.updatedAt = new Date().toISOString();
	return o;
};

/**
 * Append to an order's audit trail. Demo actions write here for the same reason
 * the real ones do: an operator checks the trail to see what happened, and a
 * status that moved without leaving a line behind is the thing the trail exists
 * to rule out.
 */
let demoHistSeq = 1000;
function logHistory(
	order: Order,
	action: string,
	extra: { note?: string | null; changes?: Record<string, unknown> | null } = {}
) {
	(order.history ??= []).push({
		id: `h-${++demoHistSeq}`,
		action,
		createdAt: new Date().toISOString(),
		changedBy: { id: demoUser.id, name: demoUser.name },
		note: extra.note ?? null,
		changes: extra.changes ?? null
	} as never);
}

/** Network is not instant, and a demo that answers in 0ms hides every spinner. */
const latency = () => new Promise((r) => setTimeout(r, 120 + Math.random() * 180));

type Handler = (ctx: {
	path: string;
	params: URLSearchParams;
	method: string;
	body: Record<string, unknown>;
	seg: string[];
}) => Response | undefined;

/* ── auth ─────────────────────────────────────────────────────────────────── */

/** api.ts reads `accessToken ?? token`; the auth store reads `token`. Send both. */
const session = () => ({
	token: 'demo-access-token',
	accessToken: 'demo-access-token',
	refreshToken: 'demo-refresh-token',
	user: demoUser
});

const auth: Handler = ({ path, method }) => {
	if (path === '/auth/login' && method === 'POST')
		return ok(session());
	if (path === '/auth/sso' && method === 'POST')
		return ok(session());
	if (path === '/auth/refresh' && method === 'POST')
		return ok(session());
	if (path === '/auth/me') return ok(demoUser);
	if (path === '/auth/logout') return ok(null);
	return undefined;
};

/* ── reference data ───────────────────────────────────────────────────────── */

const reference: Handler = ({ path, seg }) => {
	if (path === '/admin/shipments/cities' || path === '/public/cities') return ok(demoCities);
	if (path.startsWith('/public/regions/')) return ok(demoRegions[Number(seg[2])] ?? []);
	return undefined;
};

/* ── orders: list, detail, lifecycle ──────────────────────────────────────── */

const orderRoutes: Handler = ({ path, params, method, body, seg }) => {
	// GET /admin/shipments — the list.
	//
	// Every filter the board sends is honoured, because the counts it derives
	// from them are visible: ignoring one does not degrade quietly, it puts the
	// full set behind a label that promises a subset — eight orders under
	// "failed delivery" when none failed.
	if (path === '/admin/shipments' && method === 'GET') {
		let rows = [...orders];
		const from = params.get('dateFrom');
		const to = params.get('dateTo');
		if (from) rows = rows.filter((o) => Date.parse(o.createdAt) >= Date.parse(from));
		if (to) rows = rows.filter((o) => Date.parse(o.createdAt) <= Date.parse(to));

		const status = params.get('status');
		if (status) {
			const wanted = status.split(',').map((s) => s.trim());
			rows = rows.filter((o) => wanted.includes(o.status));
		}

		// The carrier's own reading, which lives on the shipment, not the order.
		const carrierClass = params.get('carrierClass');
		if (carrierClass) {
			const wanted = carrierClass.split(',').map((s) => s.trim());
			rows = rows.filter((o) => !!o.shipment?.carrierClass && wanted.includes(o.shipment.carrierClass));
		}

		if (params.get('returns') === '1') rows = rows.filter((o) => !!o.returnOrder);

		// «لي» / «فرعي» on the paged tabs (order assignment).
		rows = filterByAssignee(rows, params.get('assignee'));

		// Channel: a reseller's storefront versus our own. Both directions are
		// used — the dropship tab includes, the store tab excludes.
		const storeName = params.get('storeName');
		if (storeName) {
			const wanted = storeName.split(',').map((s) => s.trim().toLowerCase());
			rows = rows.filter((o) => wanted.includes((o.storeName ?? '').toLowerCase()));
		}
		const excludeStoreName = params.get('excludeStoreName');
		if (excludeStoreName) {
			const unwanted = excludeStoreName.split(',').map((s) => s.trim().toLowerCase());
			rows = rows.filter((o) => !unwanted.includes((o.storeName ?? '').toLowerCase()));
		}

		const q = params.get('search')?.trim() || params.get('q')?.trim();
		if (q)
			rows = rows.filter((o) =>
				[o.customerName, o.customerPhone, o.idempotencyKey, o.submissionId, o.cityName]
					.filter(Boolean)
					.some((v) => String(v).toLowerCase().includes(q.toLowerCase()))
			);

		const sortKey = params.get('sortBy') === 'updatedAt' ? 'updatedAt' : 'createdAt';
		rows.sort((a, b) => {
			const av = (a[sortKey] as string) ?? a.createdAt;
			const bv = (b[sortKey] as string) ?? b.createdAt;
			return av < bv ? 1 : -1;
		});

		const page = Number(params.get('page') || 1);
		const limit = Number(params.get('limit') || 20);
		const total = rows.length;
		const slice = rows.slice((page - 1) * limit, page * limit);
		// The list is deliberately lighter than the detail — same as the backend.
		return json({
			success: true,
			data: slice.map(({ history, ...rest }) => rest),
			pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
		});
	}

	// POST /admin/shipments — create
	if (path === '/admin/shipments' && method === 'POST') {
		const n = orders.length + 1;
		const created: Order = {
			id: `o-new-${n}`,
			submissionId: crypto.randomUUID(),
			idempotencyKey: `ORD-2026-${String(400 + n).padStart(6, '0')}`,
			source: 'ADMIN_PANEL',
			customerName: String(body.customerName ?? 'زبون جديد'),
			customerPhone: String(body.customerPhone ?? '07700000000'),
			cityId: Number(body.cityId ?? 1),
			cityName: demoCities.find((c) => c.id === Number(body.cityId))?.name ?? 'بغداد',
			regionId: Number(body.regionId ?? 101),
			regionName:
				demoRegions[Number(body.cityId ?? 1)]?.find((r) => r.id === Number(body.regionId))?.name ??
				'الكرادة',
			fullAddress: String(body.fullAddress ?? ''),
			price: Number(body.price ?? 0),
			itemsNumber: Number(body.itemsNumber ?? 1),
			status: 'PENDING_REVIEW',
			createdAt: new Date().toISOString(),
			items: (body.items as Order['items']) ?? []
		};
		orders.unshift(created);
		return ok(created);
	}

	if (!path.startsWith('/admin/shipments/')) return undefined;

	// Literal sub-routes come before /:id, exactly as the real API mounts them.
	// What is still on our shelf when a driver walks in. The board reduces over
	// branches reading `alwaseet.toPack`, so the nested shape is not optional —
	// a flat object here is what put "undefined is not an object" on the page.
	if (path === '/admin/shipments/pickup-counts') {
		const onShelf = orders.filter((o) => o.status === 'APPROVED' || o.status === 'PACKED');
		const awaiting = orders.filter(
			(o) =>
				o.status === 'SENT_TO_CARRIER' &&
				o.shipment?.carrierMethod !== 'LOCAL' &&
				!o.shipment?.pickedUpAt
		);
		const localOrders = orders.filter(
			(o) => o.shipment?.carrierMethod === 'LOCAL' && o.status === 'SENT_TO_CARRIER'
		);
		const localDrivers = demoDrivers.map((d) => ({
			id: d.id,
			name: d.name,
			phone: d.phone ?? null,
			count: localOrders.filter((o) => o.shipment?.localDriverId === d.id).length
		}));
		const preview = (rows: Order[]) =>
			rows.slice(0, 5).map((o) => ({
				slug: o.idempotencyKey ?? o.id,
				label: o.idempotencyKey ?? `#${o.id.slice(0, 8)}`,
				customerName: o.customerName,
				cityName: o.cityName,
				price: o.price
			}));

		const alwaseet = { toPack: onShelf.length, awaitingPickup: awaiting.length };
		const local = { total: localOrders.length, drivers: localDrivers };

		return ok({
			myBranch: 'main',
			branches: [
				{
					key: 'main',
					label: 'الفرع الرئيسي',
					alwaseet,
					local,
					orders: preview([...onShelf, ...awaiting]),
					ordersTotal: onShelf.length + awaiting.length
				}
			],
			alwaseet,
			local
		});
	}

	if (path === '/admin/shipments/delivery-fees') return ok({ carrier: 5000, local: 5000, by_city: { '8': 8000, '16': 8000, '6': 8000 } });

	// The wallet snapshot is per carrier app account, not per operator.
	if (path === '/admin/shipments/wallets')
		return ok([
			{
				key: 'main',
				label: 'الفرع الرئيسي',
				ok: true,
				merchantName: 'حساب تجريبي',
				safe: 1250000,
				openGross: 185000
			}
		]);

	if (path === '/admin/shipments/settlement/invoices')
		return ok({
			invoices: [],
			totals: { count: 0, merchantPrice: 0, pendingCount: 0, pendingAmount: 0 }
		});

	if (path === '/admin/shipments/local-drivers' && method === 'GET') return ok(demoDrivers);
	if (path === '/admin/shipments/sticker/validate')
		return ok({ valid: true, labelId: String(body.labelId ?? '4470999'), status: 'AVAILABLE' });
	if (path.startsWith('/admin/shipments/search-products')) return ok([]);
	if (path.startsWith('/admin/shipments/contact-lookup/')) return ok(null);

	if (path.startsWith('/admin/shipments/local-drivers/')) {
		const driver = demoDrivers.find((d) => d.id === seg[3]);
		if (!driver) return fail('Driver not found', 404);
		if (seg[4] === 'ledger' || seg[4] === 'day-sheet' || seg[4] === 'page')
			return ok({ driver, orders: [], totals: { outstanding: driver.outstanding ?? 0 } });
		return ok(driver);
	}

	// /admin/shipments/:id[/action]
	const order = findOrder(seg[2]);
	if (!order) return fail('Order not found', 404);
	const action = seg[3];

	// Live stock per warehouse, made up but stable per SKU: one branch out of
	// each third product, so the folded bars show both colours and grey.
	if (action === 'erp-stock') {
		const names = ['بابلون', 'مستودع رئيسي', 'كمب ساره'];
		const items = (order.items ?? [])
			.filter((it) => it.sku)
			.map((it, i) => {
				const seed = [...String(it.sku)].reduce((n, ch) => n + ch.charCodeAt(0), 0);
				const branches = names.map((name, b) => ({
					name,
					qty: (i + b) % 3 === 2 ? 0 : ((seed * (b + 3)) % 40) + 1
				}));
				const total = branches.reduce((n, b) => n + b.qty, 0);
				const needed = Number(it.quantity) || 1;
				return { sku: it.sku, found: true, matchedBy: 'exact', total, enough: total >= needed, needed, branches };
			});
		const coveredBy = names.filter((n) =>
			items.every((it) => (it.branches.find((b) => b.name === n)?.qty ?? 0) >= it.needed)
		);
		// The real endpoint answers at the top level, not under `data`.
		return json({
			success: true,
			items,
			branches: names,
			suggestion: {
				suggested: coveredBy[0] ?? null,
				coveredBy,
				splitRequired: !coveredBy.length,
				perBranch: [],
				unknown: [],
				partial: false
			},
			checkedAt: new Date().toISOString()
		});
	}

	if (!action) {
		if (method === 'GET') return ok(order);
		if (method === 'PATCH') {
			const changes: Record<string, unknown> = {};
			for (const [k, v] of Object.entries(body)) {
				const before = (order as Record<string, unknown>)[k];
				if (before !== v) changes[k] = [before ?? null, v ?? null];
			}
			Object.assign(order, body);
			if (Object.keys(changes).length) logHistory(order, 'SAVED', { changes });
			return ok(touch(order));
		}
		if (method === 'DELETE') {
			orders.splice(orders.indexOf(order), 1);
			return ok(null);
		}
	}

	switch (action) {
		case 'approve':
			order.status = 'APPROVED';
			order.approvedAt = new Date().toISOString();
			logHistory(order, 'APPROVED');
			return ok(touch(order));
		case 'reject':
			order.status = 'REJECTED';
			order.rejectedAt = new Date().toISOString();
			logHistory(order, 'REJECTED', { note: body.reason ? String(body.reason) : null });
			return ok(touch(order));
		case 'pack':
			order.status = 'PACKED';
			order.packedAt = new Date().toISOString();
			logHistory(order, 'PACKED');
			return ok(touch(order));
		case 'cancel':
			order.status = 'CANCELLED';
			return ok(touch(order), { carrier: null, invoice: null });
		case 'status':
			logHistory(order, 'SAVED', { changes: { status: [order.status, String(body.status ?? order.status)] } });
			order.status = String(body.status ?? order.status);
			return ok(touch(order));
		case 'customer-history':
			return json({
				success: true,
				data: {
					orders: orders
						.filter((o) => o.customerPhone === order.customerPhone && o.id !== order.id)
						.map((o) => ({
							id: o.id,
							submissionId: o.submissionId,
							status: o.status,
							price: o.price,
							createdAt: o.createdAt,
							cityName: o.cityName
						})),
					total: 1
				}
			});
		case 'whatsapp-check':
			return ok({ hasWhatsApp: true, checked: true });
		case 'sticker-live-status':
			return ok({ status: 'AVAILABLE', labelId: order.shipment?.stickerLabelId ?? null });
		case 'confirm-customer':
			order.customerConfirmation = 'CONFIRMED';
			return ok(touch(order));
		case 'resend-confirmation':
			return ok({ sent: true });
		case 'erp-retry':
			order.erpInvoiceStatus = 'SETTLED';
			logHistory(order, 'RETRIED', { note: 'إعادة إصدار قيد المحاسبة' });
			return ok({ status: 'SETTLED' });
		case 'reprint':
			return ok({ message: 'أُرسل الطلب إلى الطابعة (تجريبي)' });
		default:
			// Any other lifecycle verb: acknowledge without inventing a state change.
			return ok(touch(order));
	}
};

/* ── chat ─────────────────────────────────────────────────────────────────── */

/**
 * Chat. Every order gets its own thread, created on first open exactly as the
 * real API does, so the line an operator sees on an order card and the thread
 * behind it are the same conversation rather than two unrelated fixtures.
 *
 * The envelopes matter here: `chatOrderThread` answers with a bare
 * `{ conversationId }`, and a page of messages carries its own conversation and
 * read state alongside them. Returning a plain array instead renders as a
 * thread with nothing in it.
 */
function orderConversationId(submissionId: string): string {
	const order = findOrder(submissionId);
	const key = order?.id ?? submissionId;
	const id = `c-order-${key}`;
	if (!conversations.some((c) => c.id === id)) {
		conversations.push({
			id,
			kind: 'ORDER',
			lastMessageAt: null,
			mutedUntil: null,
			order: order
				? {
						id: order.id,
						submissionId: order.submissionId,
						idempotencyKey: order.idempotencyKey,
						customerName: order.customerName,
						cityName: order.cityName,
						price: order.price
					}
				: null,
			members: demoOperators.slice(0, 3)
		} as never);
	}
	return id;
}

const demoGifs = [
	{
		"kind": "gif",
		"provider": "giphy",
		"id": "rtDrv0YpuiVnedWH93",
		"url": "https://media4.giphy.com/media/v1.Y2lkPThlYTNkNTI3cm9raWdwNWwxY3JlcW84cHNvNGE0ZGFlMHoybGwzeXF0ZjdkdHBheCZlcD12MV9naWZzX3RyZW5kaW5nJmN0PWc/rtDrv0YpuiVnedWH93/giphy-downsized-medium.gif",
		"previewUrl": "https://media4.giphy.com/media/v1.Y2lkPThlYTNkNTI3cm9raWdwNWwxY3JlcW84cHNvNGE0ZGFlMHoybGwzeXF0ZjdkdHBheCZlcD12MV9naWZzX3RyZW5kaW5nJmN0PWc/rtDrv0YpuiVnedWH93/200w.webp",
		"width": 480,
		"height": 480,
		"title": "Costume Happy Halloween GIF by Halloween Party"
	},
	{
		"kind": "gif",
		"provider": "giphy",
		"id": "I3wsrN9ndx11m",
		"url": "https://media3.giphy.com/media/v1.Y2lkPThlYTNkNTI3cm9raWdwNWwxY3JlcW84cHNvNGE0ZGFlMHoybGwzeXF0ZjdkdHBheCZlcD12MV9naWZzX3RyZW5kaW5nJmN0PWc/I3wsrN9ndx11m/giphy.gif",
		"previewUrl": "https://media3.giphy.com/media/v1.Y2lkPThlYTNkNTI3cm9raWdwNWwxY3JlcW84cHNvNGE0ZGFlMHoybGwzeXF0ZjdkdHBheCZlcD12MV9naWZzX3RyZW5kaW5nJmN0PWc/I3wsrN9ndx11m/200w.webp",
		"width": 480,
		"height": 270,
		"title": "Angry Mark Cuban GIF"
	},
	{
		"kind": "gif",
		"provider": "giphy",
		"id": "W6bvE5QSSDZWOs1ocR",
		"url": "https://media2.giphy.com/media/v1.Y2lkPThlYTNkNTI3cm9raWdwNWwxY3JlcW84cHNvNGE0ZGFlMHoybGwzeXF0ZjdkdHBheCZlcD12MV9naWZzX3RyZW5kaW5nJmN0PWc/W6bvE5QSSDZWOs1ocR/giphy-downsized-medium.gif",
		"previewUrl": "https://media2.giphy.com/media/v1.Y2lkPThlYTNkNTI3cm9raWdwNWwxY3JlcW84cHNvNGE0ZGFlMHoybGwzeXF0ZjdkdHBheCZlcD12MV9naWZzX3RyZW5kaW5nJmN0PWc/W6bvE5QSSDZWOs1ocR/200w.webp",
		"width": 480,
		"height": 480,
		"title": "Latino Ok GIF by PBS"
	},
	{
		"kind": "gif",
		"provider": "giphy",
		"id": "1ojn1S7BTXUry8elNi",
		"url": "https://media1.giphy.com/media/v1.Y2lkPThlYTNkNTI3cm9raWdwNWwxY3JlcW84cHNvNGE0ZGFlMHoybGwzeXF0ZjdkdHBheCZlcD12MV9naWZzX3RyZW5kaW5nJmN0PWc/1ojn1S7BTXUry8elNi/giphy-downsized-medium.gif",
		"previewUrl": "https://media1.giphy.com/media/v1.Y2lkPThlYTNkNTI3cm9raWdwNWwxY3JlcW84cHNvNGE0ZGFlMHoybGwzeXF0ZjdkdHBheCZlcD12MV9naWZzX3RyZW5kaW5nJmN0PWc/1ojn1S7BTXUry8elNi/200w.webp",
		"width": 216,
		"height": 216,
		"title": "Will Ferrell GIF"
	},
	{
		"kind": "gif",
		"provider": "giphy",
		"id": "GR9fVPF7xWXAY",
		"url": "https://media2.giphy.com/media/v1.Y2lkPThlYTNkNTI3cm9raWdwNWwxY3JlcW84cHNvNGE0ZGFlMHoybGwzeXF0ZjdkdHBheCZlcD12MV9naWZzX3RyZW5kaW5nJmN0PWc/GR9fVPF7xWXAY/giphy.gif",
		"previewUrl": "https://media2.giphy.com/media/v1.Y2lkPThlYTNkNTI3cm9raWdwNWwxY3JlcW84cHNvNGE0ZGFlMHoybGwzeXF0ZjdkdHBheCZlcD12MV9naWZzX3RyZW5kaW5nJmN0PWc/GR9fVPF7xWXAY/200w.webp",
		"width": 480,
		"height": 270,
		"title": "My Love Reaction GIF by i-love-you"
	},
	{
		"kind": "gif",
		"provider": "giphy",
		"id": "Mm8cLPAifUSE8",
		"url": "https://media3.giphy.com/media/v1.Y2lkPThlYTNkNTI3cm9raWdwNWwxY3JlcW84cHNvNGE0ZGFlMHoybGwzeXF0ZjdkdHBheCZlcD12MV9naWZzX3RyZW5kaW5nJmN0PWc/Mm8cLPAifUSE8/giphy.gif",
		"previewUrl": "https://media3.giphy.com/media/v1.Y2lkPThlYTNkNTI3cm9raWdwNWwxY3JlcW84cHNvNGE0ZGFlMHoybGwzeXF0ZjdkdHBheCZlcD12MV9naWZzX3RyZW5kaW5nJmN0PWc/Mm8cLPAifUSE8/200w.webp",
		"width": 250,
		"height": 250,
		"title": "harry potter GIF"
	}
];

const chat: Handler = ({ path, method, body, seg }) => {
	if (!path.startsWith('/chat')) return undefined;
	if (path === '/chat/users') return ok(demoOperators);
	if (path === '/chat/conversations')
		return ok({
			conversations: conversations.filter((c) => c.kind !== 'ROOM').map((c) => {
				const order = c.order && findOrder(c.order.id);
				if (!order || !c.order) return c;
				return {
					...c,
					order: {
						...c.order,
						status: order.status,
						erpInvoiceStatus: order.erpInvoiceStatus,
						lockedById: order.lock?.by.id
					}
				};
			}),
			rooms: demoRooms,
			roomId: demoRooms[0]?.id ?? null
		});
	// ChatMention[], not a count envelope — the panel filters this list, and an
	// object here threw while the sheet was rendering, which read as the
	// conversations button doing nothing at all.
	if (path === '/chat/mentions') return ok([]);
	if (path === '/chat/push/key') return ok({ enabled: false, publicKey: '' });
	if (path.startsWith('/chat/push/subscribe')) return ok(null);
	// GIF search: a few real GIPHY media URLs (they load without a key), the
	// same handful for every query.
	if (path === '/chat/gifs') return ok({ enabled: true, provider: 'giphy', gifs: demoGifs, nextOffset: null });

	// GET /chat/order/:submissionId — the thread id, created on first open.
	if (path.startsWith('/chat/order/')) {
		return ok({ conversationId: orderConversationId(decodeURIComponent(seg[2])) });
	}

	if (seg[1] === 'conversations' && seg[3] === 'messages') {
		const id = seg[2];
		if (method === 'POST') {
			const msg = {
				id: `m-${Date.now()}`,
				conversationId: id,
				authorId: demoUser.id,
				body: String(body.body ?? ''),
				media: body.gif ?? null,
				createdAt: new Date().toISOString(),
				author: demoOperators[0],
				mentions: ((body.mentions as string[]) ?? []).map((userId) => ({ userId })),
				// The quote, as the server would attach it.
				replyTo: (() => {
					const o = (messages[id] ?? []).find((x) => x.id === body.replyToId) as
						| { id: string; authorId: string; body: string | null; createdAt: string; author: { id: string; name: string } }
						| undefined;
					return o ? { id: o.id, authorId: o.authorId, body: o.body, createdAt: o.createdAt, author: o.author } : null;
				})()
			};
			(messages[id] ??= []).push(msg as never);
			const conv = conversations.find((c) => c.id === id);
			if (conv) conv.lastMessageAt = msg.createdAt;
			return ok(msg);
		}
		const conv = conversations.find((c) => c.id === id);
		return ok({
			messages: messages[id] ?? [],
			hasMore: false,
			lastReadAt: null,
			conversation: {
				id,
				kind: conv?.kind ?? 'ORDER',
				name: null,
				messageTtlMinutes: null,
				pruneByAnyMember: false
			},
			readers: demoOperators.slice(0, 3).map((u) => ({
				userId: u.id,
				name: u.name,
				lastReadAt: null
			}))
		});
	}

	// A DM is created on first open, same as an order thread.
	if (seg[1] === 'dm') {
		const id = `c-dm-${seg[2]}`;
		if (!conversations.some((c) => c.id === id)) {
			conversations.push({
				id,
				kind: 'DM',
				lastMessageAt: null,
				mutedUntil: null,
				order: null,
				members: [demoOperators[0], ...demoOperators.filter((u) => u.id === seg[2])]
			} as never);
		}
		return ok({ conversationId: id });
	}

	if (seg[1] === 'conversations') return ok(null); // read / prune
	if (seg[1] === 'messages') return ok(null); // edit / delete / pin
	return undefined;
};

/* ── reminders ────────────────────────────────────────────────────────────── */

const reminderRoutes: Handler = ({ path, params, method, body, seg }) => {
	if (!path.startsWith('/reminders')) return undefined;
	if (path === '/reminders/assignable-users') return ok(demoOperators);
	if (path === '/reminders' && method === 'GET') {
		// The order detail asks by submissionId and the header chip by status.
		// Ignoring either puts the same reminder on every order.
		let rows = reminders;
		const submissionId = params.get('submissionId');
		if (submissionId) rows = rows.filter((r) => r.submissionId === submissionId);
		const status = params.get('status');
		if (status) {
			const wanted = status.split(',').map((x) => x.trim());
			rows = rows.filter((r) => wanted.includes(r.status));
		}
		return ok(rows);
	}
	if (path === '/reminders' && method === 'POST') {
		const r = {
			...structuredClone(demoReminders[0]),
			id: `r-${Date.now()}`,
			message: String(body.message ?? ''),
			dueAt: String(body.dueAt ?? new Date().toISOString()),
			status: 'PENDING' as const,
			createdAt: new Date().toISOString()
		};
		reminders.push(r);
		return ok(r);
	}
	const r = reminders.find((x) => x.id === seg[1]);
	if (!r) return fail('Reminder not found', 404);
	if (method === 'DELETE') {
		reminders.splice(reminders.indexOf(r), 1);
		return ok(null);
	}
	Object.assign(r, body);
	return ok(r);
};

/* ── drafts («مسودة») — the same contract as backend drafts.js, in memory ── */

type DemoDraft = {
	id: string;
	data: Record<string, unknown>;
	version: number;
	createdAt: string;
	updatedAt: string;
	deletedAt: number | null;
	converted: string | null;
};
const drafts = new Map<string, DemoDraft>();

function draftView(d: DemoDraft) {
	const data = d.data as Record<string, any>;
	const items = Array.isArray(data.items) ? data.items : [];
	const missing: string[] = [];
	if (!String(data.phone ?? '').replace(/\D/g, '')) missing.push('الهاتف');
	if (!data.city?.id) missing.push('المدينة');
	if (!data.region?.id) missing.push('المنطقة');
	if (!String(data.address ?? '').trim()) missing.push('العنوان');
	if (!items.length) missing.push('المنتجات');
	return {
		id: d.id,
		branchCode: '612',
		customerName: data.name || null,
		customerPhone: data.phone || null,
		cityName: data.city?.name || null,
		regionName: data.region?.name || null,
		itemsCount: items.length,
		total: Number(data.price) || 0,
		version: d.version,
		missing,
		stale: Date.now() - Date.parse(d.updatedAt) > 7 * 86400_000,
		createdBy: { id: demoUser.id, name: demoUser.name },
		updatedBy: { id: demoUser.id, name: demoUser.name },
		createdAt: d.createdAt,
		updatedAt: d.updatedAt
	};
}

const draftRoutes: Handler = ({ path, method, body, seg }) => {
	if (!path.startsWith('/admin/shipments/drafts')) return undefined;
	const live = () => [...drafts.values()].filter((d) => !d.deletedAt && !d.converted);
	if (path === '/admin/shipments/drafts/count') return json({ success: true, count: live().length });
	if (path === '/admin/shipments/drafts' && method === 'GET')
		return ok(live().sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).map(draftView));
	const id = seg[3];
	const d = drafts.get(id);
	const action = seg[4];
	if (!action && method === 'GET') {
		if (!d || d.deletedAt) return fail('المسودة غير موجودة أو حُذفت', 404);
		return ok({ ...draftView(d), data: d.data });
	}
	if (!action && method === 'PUT') {
		const version = Number(body.version ?? 0);
		const now = new Date().toISOString();
		if (!d) {
			if (version !== 0) return json({ success: false, code: 'GONE', error: 'حُذفت هذه المسودة' }, 410);
			const nd: DemoDraft = { id, data: body.data as Record<string, unknown>, version: 1, createdAt: now, updatedAt: now, deletedAt: null, converted: null };
			drafts.set(id, nd);
			return json({ success: true, data: { id, version: 1, updatedAt: now } }, 201);
		}
		if (d.deletedAt) return json({ success: false, code: 'GONE', error: 'حُذفت هذه المسودة' }, 410);
		if (d.version !== version)
			return json({ success: false, code: 'CONFLICT', error: 'عُدّلت المسودة من شخص آخر', current: { version: d.version, updatedAt: d.updatedAt, updatedBy: demoUser.name, data: d.data } }, 409);
		d.data = body.data as Record<string, unknown>;
		d.version += 1;
		d.updatedAt = now;
		return ok({ id, version: d.version, updatedAt: now });
	}
	if (!action && method === 'DELETE') {
		if (!d) return fail('المسودة غير موجودة أو حُذفت', 404);
		d.deletedAt = Date.now();
		return json({ success: true, undoMs: 60000 });
	}
	if (action === 'restore' && d) {
		d.deletedAt = null;
		return json({ success: true });
	}
	if (action === 'convert' && d) {
		if (!d.converted) d.converted = `o-draft-${id.slice(0, 8)}`;
		return ok({ submissionId: d.converted, id: d.converted, status: 'PENDING_REVIEW' });
	}
	return fail('not found', 404);
};

// assignRoutes before orderRoutes: /admin/shipments/team would otherwise be read as an order id.
const handlers: Handler[] = [auth, reference, draftRoutes, assignRoutes(orders), orderRoutes, chat, reminderRoutes];

/**
 * Answer one API call from the fixtures. `endpoint` is the path as api.ts
 * builds it — already relative to /api, with its query string attached.
 */
export async function demoRespond(endpoint: string, opts: RequestInit): Promise<Response> {
	await latency();

	const [rawPath, rawQuery = ''] = endpoint.split('?');
	const path = rawPath.replace(/\/+$/, '') || '/';
	const params = new URLSearchParams(rawQuery);
	const method = (opts.method ?? 'GET').toUpperCase();
	const seg = path.split('/').filter(Boolean);

	let body: Record<string, unknown> = {};
	if (typeof opts.body === 'string') {
		try {
			body = JSON.parse(opts.body);
		} catch {
			/* not JSON — handlers that care will read the defaults */
		}
	}

	const ctx = { path, params, method, body, seg };
	for (const h of handlers) {
		const res = h(ctx);
		if (res) return res;
	}

	// Unseeded endpoint: succeed emptily rather than throw. A screen we have not
	// modelled then renders its own empty state, which is the honest answer.
	return ok(method === 'GET' ? [] : null);
}

export { demoImage } from './image';
