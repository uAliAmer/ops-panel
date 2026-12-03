<script lang="ts">
	/**
	 * One conversation: the message list and the composer. Shared by the order
	 * detail's thread and the chat sheet's room/DM view, so the two cannot drift
	 * apart in how a message renders, how mentions are picked, or when a
	 * conversation is marked read.
	 *
	 * Knows nothing about WHICH conversation it is — order, room or DM. The
	 * caller resolves that and hands over an id.
	 */
	import { api, type ChatGif, type ChatMessage, type ChatQuote, type ChatUser } from '$lib/api';
	import { socketStore, type ChatEvent } from '$lib/stores/socket.svelte';
	import { auth } from '$lib/stores/auth.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Send, Trash2, AtSign, Loader2, Pencil, Check, X, Package, Users, Pin, Reply, Copy, ReceiptText, Bot, Smile } from '@lucide/svelte';
	import GifPicker from '$lib/components/GifPicker.svelte';
	import EmojiPicker from '$lib/components/EmojiPicker.svelte';
	import ContextMenu from '$lib/components/ContextMenu.svelte';
	import { Dialog, DialogContent, DialogTitle, DialogDescription } from '$lib/components/ui/dialog';
	import { normalizeInvoiceUrl, INVOICE_IN_TEXT } from '$lib/utils/erpInvoiceUrl';
	import { keepNative, tidy, type MenuItem } from '$lib/stores/contextMenu.svelte';
	import { toast } from 'svelte-sonner';
	import { haptic, copyText } from '$lib/utils/haptic';
	import { cn } from '$lib/utils';
	import { avatarFor } from '$lib/utils/avatar.svelte';
	import { profile } from '$lib/stores/profile.svelte';
	import { crossfade, fly, scale } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { formatPrice } from '$lib/utils/format';
	import { clockTime, dayLabel, sameDay } from '$lib/utils/chatTime';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { playChatIn, playChatOut } from '$lib/utils/chatSound';

	type Props = {
		conversationId: string | null;
		/** Tailwind max-height for the scroller — a sheet has more room than a card. */
		heightClass?: string;
		placeholder?: string;
		emptyText?: string;
		/**
		 * Focus the composer once the conversation is up. Only for the chat
		 * panel: the order detail renders a thread inline on every order, and
		 * focusing there would throw a keyboard over the page each time an
		 * operator opened an order to read it.
		 */
		autofocus?: boolean;
		/**
		 * Called just before this thread navigates to an order. The chat panel
		 * uses it to shut itself: on a phone the sheet is the whole screen, so
		 * tapping an order card inside a message opened the order behind a sheet
		 * that was still covering it, and nothing looked like it had happened.
		 */
		onNavigate?: () => void;
		/**
		 * The order this thread belongs to (its UUID), when it is an order's.
		 * Turns on the ERP-link catch below; a room or a DM has no order.
		 */
		orderId?: string | null;
		/** Open this order's edit panel pointing at the invoice-link field. */
		onPointInvoice?: () => void;
		invoiceModal?: boolean;
	};
	let {
		conversationId,
		heightClass = 'max-h-[22rem]',
		// Kept short on purpose: a textarea placeholder wraps, and this box is one
		// row tall, so a longer string loses its second line to the crop.
		placeholder = 'اكتب رسالة… @ لإشارة زميل',
		emptyText = 'لا توجد رسائل بعد.',
		autofocus = false,
		onNavigate,
		orderId = null,
		onPointInvoice,
		invoiceModal = $bindable(false)
	}: Props = $props();

	/** Every route out of a message goes through here, so the caller always hears. */
	function openOrder(slug: string) {
		onNavigate?.();
		void goto(`${base}/order/${slug}/`);
	}

	let messages = $state<ChatMessage[]>([]);
	let draft = $state('');
	/**
	 * Sending GIFs is switched off by the owner's call. GIFs already in a
	 * thread still render; flip this to bring the composer button back.
	 */
	const GIFS_ENABLED = false;
	/**
	 * The GIF attached to the next message. Picking one does not send it: a GIF
	 * usually goes with a line of text, so it waits above the box until the
	 * operator sends — with words, or with Enter on its own.
	 */
	let gif = $state<ChatGif | null>(null);
	let gifOpen = $state(false);
	let emojiOpen = $state(false);
	/** The composer row; the GIF picker positions itself against it. */
	let composer = $state<HTMLDivElement | null>(null);
	let loading = $state(true);
	let sending = $state(false);
	let users = $state<ChatUser[]>([]);
	let mentionOpen = $state(false);
	let mentionQuery = $state('');
	/**
	 * Does the picker open upward?
	 *
	 * Upward is right on a phone, where the keyboard owns the bottom of the
	 * screen and a list under the input is unreachable. It is wrong in the order
	 * detail, where the thread is a short card partway down a scrolling column:
	 * there the list opened up out of the card and was clipped by the scroller.
	 * Measured when it opens, so each surface gets the answer that fits it.
	 */
	let mentionAbove = $state(true);
	let box = $state<HTMLDivElement | null>(null);
	let input = $state<HTMLTextAreaElement | null>(null);
	// The first message this operator had not read when the thread opened. Fixed
	// at that moment and kept until the conversation is re-opened: a marker that
	// moved as messages arrived would be a pointer to "the end", which is where
	// the eye already is.
	let firstUnreadId = $state<string | null>(null);
	/** TTL and name of the conversation, as the message page reported them. */
	let convMeta = $state<{ messageTtlMinutes: number | null } | null>(null);

	/** Where every OTHER member has read up to, for the seen faces under the lines. */
	let readers = $state<{ userId: string; name: string; lastReadAt: string | null }[]>([]);
	let editingId = $state<string | null>(null);
	/**
	 * The line the next message answers. In the room an answer like «تمام ارسله»
	 * lost what it was about as soon as two other lines landed between them; the
	 * quote rides above the answer and a tap goes back to the original.
	 */
	let replyingTo = $state<ChatMessage | null>(null);
	/** The original just jumped to, lit for a moment so the eye lands on it. */
	let flashId = $state<string | null>(null);
	let editDraft = $state('');
	let savingEdit = $state(false);
	// userId → the timer that clears them. A typing hint has to expire on its
	// own: the sender may close the tab mid-word and no "stopped" ever arrives.
	let typingUntil = $state<Record<string, number>>({});
	let lastTypingSent = 0;

	/**
	 * Messages that arrived while the eye was somewhere else.
	 *
	 * Every incoming message used to jump the scroller to the bottom. An operator
	 * scrolling back to read why a parcel was returned was thrown to the end of
	 * the thread the moment anyone else typed, which is the single most annoying
	 * thing a chat can do. Now the list only follows when it was already at the
	 * bottom; otherwise this counts what was missed and a pill offers the trip.
	 */
	let pendingNew = $state(0);

	/**
	 * Is this thread actually being looked at?
	 *
	 * The order detail mounts a thread on EVERY order, so without this a message
	 * landing in a background tab — or in a thread scrolled off the page — was
	 * marked read on arrival and its unread badge never appeared. Read means seen.
	 */
	let onScreen = $state(true);
	let tabVisible = $state(true);
	const beingRead = $derived(onScreen && tabVisible);

	/**
	 * Does Enter send? Only where there is a real keyboard.
	 *
	 * Keyed on (pointer: fine) rather than a width breakpoint: it asks whether
	 * this machine has a mouse-and-keyboard kind of input, which is the actual
	 * question. A narrow laptop window still sends on Enter; a tablet the size of
	 * a laptop still breaks the line, because its on-screen Return is where your
	 * thumb goes for a second line.
	 */
	let enterSends = $state(false);
	$effect(() => {
		if (typeof window === 'undefined') return;
		const mq = window.matchMedia('(pointer: fine)');
		const sync = () => (enterSends = mq.matches);
		sync();
		mq.addEventListener('change', sync);
		return () => mq.removeEventListener('change', sync);
	});

	/** The 2-day edit window the backend enforces — mirrored so the button is
	 *  simply absent rather than failing. */
	const EDIT_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;
	const editable = (m: ChatMessage) =>
		m.authorId === auth.user?.id &&
		!m.deletedAt &&
		Date.now() - new Date(m.createdAt).getTime() < EDIT_WINDOW_MS;

	// VIEWER reads but does not post — the same rule the backend enforces,
	// mirrored so the composer is absent rather than failing on submit.
	const canPost = $derived(auth.user?.role === 'ADMIN' || auth.user?.role === 'OPERATOR');

	const typingPeople = $derived(
		Object.keys(typingUntil)
			.map((id) => ({ id, name: users.find((u) => u.id === id)?.name ?? '' }))
			.filter((p) => p.name)
	);
	const typingNames = $derived(typingPeople.map((p) => p.name));

	/**
	 * "Everyone", offered like a colleague.
	 *
	 * Its id is not a user id and never travels as one — the server decides who
	 * everyone is, because that differs per conversation (the whole team in the
	 * shared room, the people already in an order's thread anywhere else).
	 */
	const EVERYONE = { id: '@everyone', name: 'الجميع', email: '', role: 'الكل مرة واحدة' } as ChatUser & {
		role: string;
	};
	const everyoneMatches = (q: string) =>
		!q || ['الجميع', 'الكل', 'everyone', 'all'].some((w) => w.startsWith(q.toLowerCase()));

	const mentionMatches = $derived([
		...(everyoneMatches(mentionQuery.trim()) ? [EVERYONE] : []),
		...(mentionQuery
			? users.filter((u) => u.name.toLowerCase().includes(mentionQuery.toLowerCase())).slice(0, 5)
			: users.slice(0, 5))
	]);

	/**
	 * Add or replace by id. Both the POST response and the socket echo carry the
	 * message you just sent, and either can land first — appending blind put the
	 * same id in the list twice, which throws each_key_duplicate. Svelte kills
	 * the render effect when that happens, so the send button also stopped
	 * repainting and span forever.
	 */
	function upsert(list: ChatMessage[], m: ChatMessage) {
		const i = list.findIndex((x) => x.id === m.id);
		if (i === -1) return [...list, m];
		const next = [...list];
		next[i] = m;
		return next;
	}

	/**
	 * Order links unfurl into a card.
	 *
	 * An operator pasting /order/2026-000528/ means "look at this one", and a
	 * bare URL makes the reader open it to find out whether it is theirs. The
	 * card answers that in place — customer, city, total — and still opens the
	 * order on a tap.
	 */
	type Unfurl = { slug: string; name: string; where: string; total: string | null };
	let unfurls = $state<Record<string, Unfurl>>({});
	// Plain Set, deliberately not $state: the effect below must not re-run
	// because of its own writes.
	const requested = new Set<string>();

	// Any URL whose path contains /order/<slug>, whatever host it came from —
	// the panel is served from three of them.
	const ORDER_LINK = /\/order\/([A-Za-z0-9][A-Za-z0-9-]{3,})\/?/g;

	function slugsIn(text: string | null | undefined): string[] {
		if (!text) return [];
		const out: string[] = [];
		for (const m of text.matchAll(ORDER_LINK)) if (!out.includes(m[1])) out.push(m[1]);
		return out;
	}

	$effect(() => {
		for (const m of messages) {
			for (const slug of slugsIn(m.body)) {
				if (requested.has(slug)) continue;
				requested.add(slug);
				void (async () => {
					try {
						const res = await api.getOrder(slug);
						const o = res.data;
						if (!res.success || !o) return;
						unfurls = {
							...unfurls,
							[slug]: {
								slug,
								name: o.customerName ?? 'طلب',
								where: [o.cityName, o.regionName].filter(Boolean).join(' — '),
								total: o.price != null ? `${formatPrice(Number(o.price))} د.ع` : null
							}
						};
					} catch {
						// An order this operator cannot see, or a dead link. The raw
						// text stays exactly as it was typed.
					}
				})();
			}
		}
	});

	/**
	 * Who has seen what, the way Instagram shows it: each colleague's face sits
	 * under the LAST message they have seen, and moves down as they read on. A
	 * face under a line says they saw it and everything above it, which answers
	 * "was THAT message seen?" when scrolling back, without a tick on every line.
	 *
	 * Writing a line counts as having seen it and everything above it — sending
	 * does not move the author's lastReadAt, so without this a colleague who had
	 * just answered sat one line up, under the message they were answering.
	 * Someone whose last read is older than the loaded page has no line to sit
	 * under and is simply not shown.
	 */
	type Reader = { userId: string; name: string; lastReadAt: string | null };
	const seenAt = $derived.by(() => {
		const out: Record<string, Reader[]> = {};
		for (const r of readers) {
			const t = r.lastReadAt ? new Date(r.lastReadAt).getTime() : -Infinity;
			for (let i = messages.length - 1; i >= 0; i--) {
				const m = messages[i];
				if (m.authorId === r.userId || new Date(m.createdAt).getTime() <= t) {
					(out[m.id] ??= []).push(r);
					break;
				}
			}
		}
		return out;
	});
	/** More faces than this collapse into a «+N». */
	const SEEN_FACES = 6;
	// A face that moves from one line to the next slides there instead of
	// blinking out and in, so the eye follows who just read on.
	const [sendFace, receiveFace] = crossfade({
		duration: 260,
		easing: cubicOut,
		fallback: (node) => scale(node, { duration: 180, start: 0.4 })
	});

	/**
	 * The quote to draw above a reply. The original as it stands in the loaded
	 * thread wins over the server's copy, so an edit or a delete shows in every
	 * answer to it at once; the copy covers an original older than the page.
	 */
	function quoteOf(m: ChatMessage): ChatQuote | null {
		if (!m.replyTo) return null;
		const live = messages.find((x) => x.id === m.replyTo!.id);
		return live
			? { id: live.id, authorId: live.authorId, body: live.body, media: live.media, deletedAt: live.deletedAt, createdAt: live.createdAt, author: live.author }
			: m.replyTo;
	}

	const quoteText = (q: { body: string | null; media?: ChatGif | null; deletedAt?: string | null }) =>
		q.deletedAt || (q.body === null && !q.media)
			? 'حُذفت الرسالة'
			: q.body?.trim()
				? q.body.replace(/\s+/g, ' ').trim()
				: 'GIF 🎞️';

	function startReply(m: ChatMessage) {
		if (editingId) cancelEdit();
		replyingTo = m;
		haptic(8);
		requestAnimationFrame(() => input?.focus());
	}

	/** Go to the line a reply quotes, and light it up for a moment. */
	function jumpTo(id: string) {
		const el = box?.querySelector<HTMLElement>(`[data-mid="${id}"]`);
		if (!el || !box) {
			toast.info('الرسالة الأصلية أقدم مما هو معروض');
			return;
		}
		box.scrollTo({ top: Math.max(0, el.offsetTop - box.offsetTop - 48), behavior: 'smooth' });
		flashId = id;
		setTimeout(() => {
			if (flashId === id) flashId = null;
		}, 1400);
	}

	/** Put the divider near the top, with a little of the read history above it. */
	function scrollToUnread() {
		requestAnimationFrame(() => {
			if (!box || !firstUnreadId) return;
			const el = box.querySelector<HTMLElement>(`[data-mid="${firstUnreadId}"]`);
			if (!el) return scrollToEnd();
			box.scrollTop = Math.max(0, el.offsetTop - box.offsetTop - 48);
		});
	}

	function scrollToEnd() {
		// After the DOM settles — the new row has no height before it paints.
		requestAnimationFrame(() => {
			if (box) box.scrollTop = box.scrollHeight;
			pendingNew = 0;
		});
	}

	/** Within a line or two of the end — close enough that following is wanted. */
	const NEAR_BOTTOM_PX = 120;
	function atBottom() {
		if (!box) return true;
		return box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_BOTTOM_PX;
	}

	/** Scrolling back down by hand clears the pill just as tapping it would. */
	function onScroll() {
		if (pendingNew && atBottom()) pendingNew = 0;
	}

	$effect(() => {
		const el = box;
		if (!el || typeof window === 'undefined') return;
		const io = new IntersectionObserver(([e]) => (onScreen = e.isIntersecting), {
			threshold: 0.05
		});
		io.observe(el);
		const onVis = () => {
			tabVisible = document.visibilityState === 'visible';
			// Coming back is the other end of a gap: a hidden window is frozen
			// within seconds on desktop Chrome, and the socket it was holding
			// was dropped by the server long before anyone looked again.
			if (tabVisible) void catchUp();
		};
		onVis();
		// A PWA window moved behind another one is not always "hidden", but it
		// is throttled the same way, so regaining focus counts too.
		const onFocus = () => void catchUp();
		document.addEventListener('visibilitychange', onVis);
		window.addEventListener('focus', onFocus);
		return () => {
			io.disconnect();
			document.removeEventListener('visibilitychange', onVis);
			window.removeEventListener('focus', onFocus);
		};
	});

	// Looking at a thread again is reading it — the catch-up for everything that
	// landed while it was off screen or in a background tab.
	$effect(() => {
		const id = conversationId;
		if (!beingRead || !id) return;
		void api.chatMarkRead(id);
	});

	/** Bumped on every load; a reply from an older one is dropped on arrival. */
	let loadSeq = 0;
	let lastLoadAt = 0;
	let catchingUp = false;

	/**
	 * Read the conversation back from the server.
	 *
	 * `silent` is the catch-up read, and it is deliberately invisible: no
	 * spinner, no jump to the end, no unread divider moved. The operator is
	 * looking at the thread while it runs, and a screen that blinks and scrolls
	 * itself every time the connection wobbles is worse than one that is a few
	 * seconds behind. Messages that turn up land in the list and count towards
	 * the unread pill exactly as a live one would.
	 */
	async function loadMessages(id: string, { silent = false } = {}) {
		const seq = ++loadSeq;
		if (!silent) loading = true;
		const follow = silent && atBottom();
		const knownBefore = silent ? new Set(messages.map((m) => m.id)) : null;
		try {
			const page = await api.chatMessages(id);
			// A newer load started, or the caller moved to another conversation.
			if (seq !== loadSeq || id !== conversationId) return;
			const next = page.data?.messages ?? [];
			readers = page.data?.readers ?? [];
			convMeta = page.data?.conversation ?? null;
			messages = next;
			lastLoadAt = Date.now();

			if (silent && knownBefore) {
				const added = next.filter(
					(m) => !knownBefore.has(m.id) && m.authorId !== auth.user?.id
				).length;
				if (added) {
					if (follow) scrollToEnd();
					else pendingNew += added;
				}
			} else {
				// Your own messages never count as unread — you wrote them.
				const readUpTo = page.data?.lastReadAt ? new Date(page.data.lastReadAt).getTime() : 0;
				firstUnreadId =
					next.find(
						(m) => m.authorId !== auth.user?.id && new Date(m.createdAt).getTime() > readUpTo
					)?.id ?? null;

				// Land on the line, not the bottom: dropping someone at the end of a
				// thread they have not read leaves them scrolling back to find where
				// they stopped.
				if (firstUnreadId) scrollToUnread();
				else scrollToEnd();

				// After the list paints, so the caret is not scrolled away from.
				if (autofocus && canPost) requestAnimationFrame(() => input?.focus());
			}

			// Opening a conversation is reading it — unless it opened somewhere
			// nobody is looking, which is every other order in a list.
			if (next.length && beingRead) void api.chatMarkRead(id);
		} catch {
			if (!silent && seq === loadSeq) toast.error('تعذّر تحميل الرسائل');
		} finally {
			if (!silent && seq === loadSeq) loading = false;
		}
	}

	/**
	 * Re-read after a gap in the live feed.
	 *
	 * The socket replays nothing: every message the server sent while this tab
	 * was disconnected — a frozen PWA window on Windows, a tunnel, a backend
	 * rebuild — is gone as far as the client is concerned, and the thread sat
	 * there looking dead until it was closed and opened again. Meanwhile the
	 * push notification DID arrive, because the backend only pushes to members
	 * it cannot see in the room, so the gap announced itself on the desktop and
	 * nowhere else. This is the repair.
	 */
	const CATCHUP_MIN_GAP_MS = 3000;
	async function catchUp(force = false) {
		const id = conversationId;
		if (!id || catchingUp || loading) return;
		if (!force && Date.now() - lastLoadAt < CATCHUP_MIN_GAP_MS) return;
		catchingUp = true;
		try {
			await loadMessages(id, { silent: true });
		} finally {
			catchingUp = false;
		}
	}

	$effect(() => {
		const id = conversationId;
		if (!id) {
			messages = [];
			loading = false;
			return;
		}
		socketStore.joinConversation(id);
		void loadMessages(id);

		return () => {
			loadSeq++;
			socketStore.leaveConversation(id);
		};
	});

	// The connection came back — a reconnect is exactly the hole this repairs,
	// so it does not wait out the throttle.
	$effect(() => socketStore.onReconnect(() => void catchUp(true)));

	/**
	 * Safety net, and the reason it is unconditional: a socket can be up and
	 * still be deaf. The server's room membership dies with the socket it was
	 * on, so a reconnect that raced the re-join, or a join refused while the
	 * membership row was being written, leaves a connection that looks healthy
	 * and receives nothing for this conversation. Thirty seconds, only while
	 * the thread is actually being looked at — the same rhythm `useRefresh`
	 * gives the order lists.
	 */
	$effect(() => {
		if (typeof window === 'undefined') return;
		const timer = setInterval(() => {
			if (beingRead) void catchUp();
		}, 30_000);
		return () => clearInterval(timer);
	});

	$effect(() => {
		const offNew = socketStore.onChatMessage((m: ChatEvent) => {
			if (m.conversationId !== conversationId) return;
			const known = messages.some((x) => x.id === m.id);
			// Measured BEFORE the row is added: once it is in the list the scroller
			// is taller and the answer is always "no".
			const follow = m.authorId === auth.user?.id || atBottom();
			messages = upsert(messages, m as ChatMessage);
			if (known) return;
			// Whoever just sent it stops "typing" the moment it lands.
			if (typingUntil[m.authorId]) {
				const { [m.authorId]: _gone, ...rest } = typingUntil;
				typingUntil = rest;
			}
			if (m.authorId !== auth.user?.id) playChatIn();
			if (follow) scrollToEnd();
			else pendingNew += 1;
			if (conversationId && beingRead) void api.chatMarkRead(conversationId);
		});
		const offEdit = socketStore.onChatEdited((m: ChatEvent) => {
			if (m.conversationId !== conversationId) return;
			messages = messages.map((x) => (x.id === m.id ? (m as ChatMessage) : x));
		});
		const offDel = socketStore.onChatDeleted(({ id, gone }) => {
			// `gone`: removed outright (an assignment undone), not a soft delete.
			if (gone) {
				messages = messages.filter((x) => x.id !== id);
				return;
			}
			messages = messages.map((x) =>
				x.id === id ? { ...x, body: null, media: null, deletedAt: new Date().toISOString() } : x
			);
		});
		const offPinned = socketStore.onChatPinned(({ conversationId: cid, messageId }) => {
			if (cid !== conversationId) return;
			messages = messages.map((x) =>
				x.id === messageId
					? { ...x, pinnedAt: new Date().toISOString() }
					: x.pinnedAt
						? { ...x, pinnedAt: null }
						: x
			);
		});
		const offPruned = socketStore.onChatPruned(({ conversationId: cid, expired }) => {
			if (cid !== conversationId) return;
			// Wiped by a member, or aged out by the retention worker. Either way the
			// server has forgotten them, so the screen must not keep showing them.
			messages = [];
			firstUnreadId = null;
			if (!expired) toast.info('مُسحت رسائل الغرفة');
		});
		const offReadBy = socketStore.onChatReadBy(({ conversationId: cid, userId, readAt }) => {
			if (cid !== conversationId) return;
			readers = readers.map((r) => (r.userId === userId ? { ...r, lastReadAt: readAt } : r));
		});
		const offTyping = socketStore.onChatTyping(({ conversationId: cid, userId }) => {
			if (cid !== conversationId || userId === auth.user?.id) return;
			typingUntil = { ...typingUntil, [userId]: Date.now() + 3000 };
			setTimeout(() => {
				if ((typingUntil[userId] ?? 0) <= Date.now()) {
					const { [userId]: _gone, ...rest } = typingUntil;
					typingUntil = rest;
				}
			}, 3200);
		});
		return () => {
			offNew();
			offEdit();
			offDel();
			offTyping();
			offReadBy();
			offPinned();
			offPruned();
		};
	});

	// Loaded for every role, not just posters: the directory also supplies the
	// names used to highlight mentions, and VIEWER reads mentions like anyone else.
	$effect(() => {
		if (users.length) return;
		void (async () => {
			try {
				const res = await api.chatUsers();
				users = res.data ?? [];
			} catch {
				/* the composer and highlighting both degrade to plain text */
			}
		})();
	});

	/**
	 * Split a body into plain text and mention runs. Matching is on "@" + a known
	 * name, longest first, so "@علي أحمد" wins over "@علي" when both exist.
	 * Cosmetic only — MessageMention rows, not this, decide who gets notified.
	 */
	type Seg =
		| { kind: 'text'; text: string }
		| { kind: 'mention'; text: string; self: boolean }
		| { kind: 'link'; text: string; href: string; slug: string | null };

	const URL_RE = /https?:\/\/[^\s<>"']+/g;

	/** Trailing punctuation belongs to the sentence, not to the address. */
	function trimUrl(raw: string) {
		return raw.replace(/[.,!?؟)\]]+$/, '');
	}

	/**
	 * Split a body into plain text, mentions and links.
	 *
	 * Links were rendered as text, so the address an operator pasted to say
	 * "look at this one" could not be clicked — only the card underneath it
	 * could, which is not where anyone aims. An order link navigates in-app;
	 * anything else opens in a new tab.
	 */
	/** Spellings the server accepts for "everyone" — kept in step with chat.js. */
	const EVERYONE_WORDS = ['الجميع', 'الكل', 'everyone'];

	function segments(text: string, me: string | undefined): Seg[] {
		const names = [...users.map((u) => u.name), auth.user?.name ?? '', ...EVERYONE_WORDS]
			.filter(Boolean)
			.sort((a, b) => b.length - a.length);

		const mentionsIn = (chunk: string): Seg[] => {
			const out: Seg[] = [];
			let i = 0;
			while (i < chunk.length) {
				if (chunk[i] === '@') {
					const hit = names.find((n) => chunk.startsWith('@' + n, i));
					if (hit) {
						// "Everyone" includes you, so it wears the same amber as being
						// named — it IS being named, along with everybody else.
						const self = hit === me || EVERYONE_WORDS.includes(hit);
						out.push({ kind: 'mention', text: '@' + hit, self });
						i += hit.length + 1;
						continue;
					}
				}
				const last = out[out.length - 1];
				if (last && last.kind === 'text') last.text += chunk[i];
				else out.push({ kind: 'text', text: chunk[i] });
				i += 1;
			}
			return out;
		};

		const out: Seg[] = [];
		let cursor = 0;
		for (const m of text.matchAll(URL_RE)) {
			const start = m.index ?? 0;
			if (start > cursor) out.push(...mentionsIn(text.slice(cursor, start)));
			const href = trimUrl(m[0]);
			const slug = href.match(/\/order\/([A-Za-z0-9][A-Za-z0-9-]{3,})\/?/)?.[1] ?? null;
			out.push({ kind: 'link', text: href, href, slug });
			cursor = start + href.length;
		}
		if (cursor < text.length) out.push(...mentionsIn(text.slice(cursor)));
		return out;
	}

	/**
	 * The composer grows with the message, up to about six lines.
	 *
	 * It was a fixed single row with resize disabled, and on a phone Enter makes
	 * a new line — so anything longer than one line was typed blind, with only
	 * the last line visible. Past the cap it scrolls instead of eating the thread.
	 */
	const COMPOSER_MAX_PX = 140;
	function growComposer() {
		const el = input;
		if (!el) return;
		el.style.height = 'auto';
		el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_PX)}px`;
	}

	function onInput() {
		growComposer();
		// One ping every 2s while typing, not one per keystroke — the hint expires
		// after 3s on the receiving end, so this keeps it alive with no spam.
		if (conversationId && Date.now() - lastTypingSent > 2000) {
			lastTypingSent = Date.now();
			socketStore.emitTyping(conversationId);
		}
		// Only the "@" the caret sits inside opens the picker, not any "@" in the box.
		const caret = input?.selectionStart ?? draft.length;
		const upto = draft.slice(0, caret);
		const at = upto.lastIndexOf('@');
		if (at === -1) {
			mentionOpen = false;
			return;
		}
		const q = upto.slice(at + 1);
		// A query used to end at the first space, which made every two-part name —
		// which is to say every name here — unpickable: "@علي " closed the list
		// before أحمد could be typed. It now runs on while something still
		// matches, and gives up when nothing does or the line is clearly prose.
		const matches = q.trim()
			? users.some((u) => u.name.toLowerCase().includes(q.trim().toLowerCase()))
			: true;
		if (q.length > 32 || (!matches && /\s/.test(q))) {
			mentionOpen = false;
			return;
		}
		mentionQuery = q;
		// Room for five rows, or it flips under the box instead.
		const top = input?.getBoundingClientRect().top ?? 0;
		mentionAbove = top > 240;
		mentionOpen = true;
	}

	function pickMention(u: ChatUser) {
		const caret = input?.selectionStart ?? draft.length;
		const upto = draft.slice(0, caret);
		const at = upto.lastIndexOf('@');
		if (at === -1) return;
		draft = draft.slice(0, at) + '@' + u.name + ' ' + draft.slice(caret);
		mentionOpen = false;
		haptic(8);
		input?.focus();
		requestAnimationFrame(growComposer);
	}

	/**
	 * Mentions travel as ids, not as text for the server to re-parse: a name can
	 * repeat, contain spaces, or change later, and the stored rows are what the
	 * mentions view and push notifications read.
	 */
	function mentionedIds(text: string) {
		// Longest first, consuming as it goes: with "@علي أحمد" in the box, a
		// colleague called علي was being notified as well, because his name is a
		// prefix of the one actually typed.
		// The everyone tag is left in the text for the server to read; it has no
		// user id to send, and inventing one would mention nobody.
		const byLength = [...users].sort((a, b) => b.name.length - a.name.length);
		const ids: string[] = [];
		let rest = text;
		for (const u of byLength) {
			const tag = '@' + u.name;
			if (!rest.includes(tag)) continue;
			ids.push(u.id);
			rest = rest.split(tag).join(' ');
		}
		return ids;
	}

	/**
	 * An ERP invoice link typed or pasted into an ORDER's chat.
	 *
	 * Operators used to park the link here and copy it into the invoice field
	 * later, when they got to the order — and an order packed before then
	 * raised a second invoice, because the link was only ever a message. So
	 * the composer catches one the moment it appears and says where it belongs —
	 * and shows them, rather than putting it there (showInvoicePlace). A modal,
	 * with the side-eye dog: it has to be seen, and a joke lands the lesson
	 * without a scolding. Asked once per link — «أرسله كرسالة» or closing it
	 * leaves the operator to send it as they meant.
	 */
	const draftInvoice = $derived.by(() => {
		if (!orderId || !canPost || !onPointInvoice) return null;
		const m = draft.match(INVOICE_IN_TEXT);
		const url = m ? normalizeInvoiceUrl(m[0]) : null;
		return url ? { raw: m![0], url } : null;
	});
	const CAUGHT_GIF = 'https://static.klipy.com/ii/2711dd8a75a85be822d136ec94899b3f/54/b4/VyMh86ko.webp';
	let invoicePrompted = $state<string | null>(null);
	// Once per link: at once when pasted, and when TYPED only after the typing
	// pauses. Asking at the sixth digit took the focus mid-word — and the next
	// keystroke, a space, pressed «ضعه في مكانه» and saved half a link.
	let invoicePasted = false;
	function promptInvoice(url: string) {
		invoicePrompted = url;
		invoiceModal = true;
		haptic([20, 40, 20]);
	}
	$effect(() => {
		const url = draftInvoice?.url;
		const pasted = invoicePasted;
		invoicePasted = false;
		if (!url) {
			invoicePrompted = null;
			invoiceModal = false;
			return;
		}
		if (url === invoicePrompted) return;
		if (pasted) {
			promptInvoice(url);
			return;
		}
		const timer = setTimeout(() => promptInvoice(url), 1000);
		return () => clearTimeout(timer);
	});

	/**
	 * «أرني مكانه»: the link goes to the clipboard and out of the message, and
	 * the order's edit panel opens on the field it belongs in, pointing. The
	 * operator pastes it there themselves — nothing is saved for them, so the
	 * next link goes to the right place without the dog.
	 */
	async function showInvoicePlace() {
		if (!draftInvoice) return;
		const { raw, url } = draftInvoice;
		const id = orderId;
		if (!(await copyText(url))) {
			toast.error('تعذّر نسخ رابط الفاتورة. الرابط ما زال في الرسالة.');
			return;
		}
		if (!invoiceModal || orderId !== id || draftInvoice?.url !== url) return;
		draft = draft.replace(raw, '').replace(/[ \t]{2,}/g, ' ').trim();
		growComposer();
		invoiceModal = false;
		onPointInvoice?.();
	}

	async function send() {
		const body = draft.trim();
		if ((!body && !gif) || !conversationId || sending) return;
		if (invoiceModal) return;
		if (draftInvoice && draftInvoice.url !== invoicePrompted) {
			promptInvoice(draftInvoice.url);
			return;
		}
		sending = true;
		try {
			const res = await api.chatSend(conversationId, body, mentionedIds(body), gif, replyingTo?.id ?? null);
			if (res.success && res.data) {
				messages = upsert(messages, res.data);
				draft = '';
				gif = null;
				replyingTo = null;
				gifOpen = false;
				mentionOpen = false;
				growComposer();
				scrollToEnd();
				haptic(10);
				playChatOut();
				// Sending with the button moves focus to the button, which drops the
				// keyboard on a phone mid-conversation. Put it back on the box.
				input?.focus();
			}
		} catch (err) {
			toast.error((err as Error).message || 'تعذّر الإرسال');
		} finally {
			sending = false;
		}
	}

	function toggleGif() {
		if (gifOpen) {
			gifOpen = false;
			return;
		}
		mentionOpen = false;
		emojiOpen = false;
		gifOpen = true;
		haptic(8);
	}

	function toggleEmoji() {
		if (emojiOpen) {
			emojiOpen = false;
			requestAnimationFrame(() => input?.focus());
			return;
		}
		mentionOpen = false;
		gifOpen = false;
		emojiOpen = true;
		haptic(8);
	}

	/** An emoji goes in at the caret (over a selection), and the caret after it. */
	function insertEmoji(e: string) {
		const el = input;
		const start = el?.selectionStart ?? draft.length;
		const end = el?.selectionEnd ?? draft.length;
		draft = draft.slice(0, start) + e + draft.slice(end);
		const caret = start + e.length;
		requestAnimationFrame(() => {
			if (!el) return;
			el.setSelectionRange(caret, caret);
			// The picker keeps the focus for the next pick; the box grows meanwhile.
			growComposer();
		});
	}

	function pickGif(g: ChatGif) {
		gif = g;
		gifOpen = false;
		haptic(8);
		// Back to the box: the next thing is the caption, or Enter.
		requestAnimationFrame(() => input?.focus());
	}

	/**
	 * Focus the edit box as it appears, caret at the END rather than selecting
	 * the whole message: an edit is usually a word being fixed, and a full
	 * selection means the first keystroke wipes what you meant to correct.
	 */
	function focusEdit(node: HTMLTextAreaElement) {
		requestAnimationFrame(() => {
			node.focus();
			const end = node.value.length;
			try {
				node.setSelectionRange(end, end);
			} catch {
				/* not all engines allow it on a hidden node */
			}
		});
	}

	function startEdit(m: ChatMessage) {
		editingId = m.id;
		editDraft = m.body ?? '';
		haptic(8);
	}

	function cancelEdit() {
		editingId = null;
		editDraft = '';
		// Back to the composer, so the keyboard does not close and reopen.
		input?.focus();
	}

	async function saveEdit(m: ChatMessage) {
		const body = editDraft.trim();
		// A GIF's caption may be cleared; a text message may not be emptied.
		if ((!body && !m.media) || savingEdit) return;
		if (body === m.body) return cancelEdit();
		savingEdit = true;
		try {
			const res = await api.chatEdit(m.id, body);
			if (res.success && res.data) messages = upsert(messages, res.data);
			cancelEdit();
		} catch (err) {
			toast.error((err as Error).message || 'تعذّر التعديل');
		} finally {
			savingEdit = false;
		}
	}

	/**
	 * Pin a line, or release it.
	 *
	 * The order card shows the pinned message in place of the newest one, which
	 * is how a standing instruction — "لا تسلّم قبل الاتصال" — stops scrolling
	 * away under ordinary chatter. It is also why operators no longer keep a
	 * separate note on the order: one place to write, and this is how a line in
	 * it is promoted.
	 */
	async function togglePin(m: ChatMessage) {
		const pinning = !m.pinnedAt;
		haptic(10);
		try {
			const res = await api.chatPin(m.id, pinning);
			if (res.success && res.data) {
				// One per conversation: whatever was pinned before is not any more.
				messages = messages.map((x) =>
					x.id === res.data!.id ? res.data! : x.pinnedAt ? { ...x, pinnedAt: null } : x
				);
			}
			toast.success(pinning ? 'ثُبّتت الرسالة — ستظهر على بطاقة الطلب' : 'أُلغي التثبيت');
		} catch (err) {
			toast.error((err as Error).message || 'تعذّر التثبيت');
		}
	}

	const pinned = $derived(messages.find((m) => m.pinnedAt && !m.deletedAt) ?? null);

	async function remove(m: ChatMessage) {
		try {
			await api.chatDelete(m.id);
			messages = messages.map((x) =>
				x.id === m.id ? { ...x, body: null, media: null, deletedAt: new Date().toISOString() } : x
			);
		} catch (err) {
			toast.error((err as Error).message || 'تعذّر الحذف');
		}
	}

	/**
	 * Swipe a line sideways to answer it, the way a phone chat does. Either
	 * direction: in RTL nobody agrees which way "toward the middle" is, and a
	 * wrong guess reads as the gesture not working. Only a gesture that starts
	 * out mostly sideways is taken — anything else is the thread scrolling —
	 * and the row has touch-action: pan-y, so the browser keeps the vertical.
	 */
	const SWIPE_AT = 56;
	function swipeReply(node: HTMLElement, m: ChatMessage) {
		let msg = m;
		let x0 = 0;
		let y0 = 0;
		let dx = 0;
		let decided = false;
		let active = false;
		let armed = false;
		const icon = node.querySelector<HTMLElement>('[data-swipe-icon]');
		const parts = () => [...node.children].filter((c) => c !== icon) as HTMLElement[];
		const move = (px: number, animate: boolean) => {
			for (const c of parts()) {
				c.style.transition = animate ? 'transform 180ms ease-out' : 'none';
				c.style.transform = px ? `translateX(${px}px)` : '';
			}
			if (icon) {
				icon.style.opacity = String(Math.min(1, Math.abs(px) / SWIPE_AT));
				icon.style.left = px > 0 ? '4px' : '';
				icon.style.right = px < 0 ? '4px' : '';
				icon.style.transform = `translateY(-50%) scale(${Math.abs(px) >= SWIPE_AT ? 1.15 : 0.85})`;
			}
		};
		const start = (e: TouchEvent) => {
			if (!canPost || msg.deletedAt || editingId === msg.id || e.touches.length !== 1) return;
			x0 = e.touches[0].clientX;
			y0 = e.touches[0].clientY;
			dx = 0;
			decided = active = armed = false;
		};
		const track = (e: TouchEvent) => {
			if (!x0 && !y0) return;
			const ddx = e.touches[0].clientX - x0;
			const ddy = e.touches[0].clientY - y0;
			if (!decided) {
				if (Math.abs(ddx) < 8 && Math.abs(ddy) < 8) return;
				decided = true;
				active = Math.abs(ddx) > Math.abs(ddy) * 1.3;
			}
			if (!active) return;
			// Past the trigger it drags with resistance, so it feels like a pull
			// that has caught rather than a row sliding off the screen.
			const a = Math.abs(ddx);
			dx = Math.sign(ddx) * (a <= SWIPE_AT ? a : SWIPE_AT + (a - SWIPE_AT) * 0.25);
			if (!armed && Math.abs(dx) >= SWIPE_AT) {
				armed = true;
				haptic(10);
			} else if (armed && Math.abs(dx) < SWIPE_AT) armed = false;
			move(dx, false);
		};
		const end = () => {
			if (active && armed) startReply(msg);
			if (active) move(0, true);
			x0 = y0 = 0;
			decided = active = armed = false;
		};
		node.addEventListener('touchstart', start, { passive: true });
		node.addEventListener('touchmove', track, { passive: true });
		node.addEventListener('touchend', end);
		node.addEventListener('touchcancel', end);
		return {
			update(next: ChatMessage) {
				msg = next;
			},
			destroy() {
				node.removeEventListener('touchstart', start);
				node.removeEventListener('touchmove', track);
				node.removeEventListener('touchend', end);
				node.removeEventListener('touchcancel', end);
			}
		};
	}

	/**
	 * Right-click on a line: everything that can be done to it, in one place.
	 * (Android's long-press raises the same event, so it gets the menu too.)
	 * The shared ContextMenu, drawn here rather than by the layout's host: in the
	 * chat sheet a bits-ui focus trap would swallow clicks on anything outside.
	 */
	let menu = $state<{ x: number; y: number; items: MenuItem[] } | null>(null);
	function openMenu(e: MouseEvent, m: ChatMessage) {
		if (m.deletedAt || editingId === m.id || keepNative(e)) return;
		e.preventDefault();
		e.stopPropagation();
		const own = m.authorId === auth.user?.id;
		menu = {
			x: e.clientX,
			y: e.clientY,
			items: tidy([
				...(canPost ? [{ label: 'رد', icon: Reply, onSelect: () => startReply(m) }] : []),
				...(m.body ? [{ label: 'نسخ النص', icon: Copy, onSelect: () => copyBody(m) }] : []),
				{ separator: true },
				...(canPost
					? [{ label: m.pinnedAt ? 'إلغاء التثبيت' : 'تثبيت', icon: Pin, onSelect: () => togglePin(m) }]
					: []),
				...(editable(m) ? [{ label: 'تعديل', icon: Pencil, onSelect: () => startEdit(m) }] : []),
				...(own ? [{ separator: true } as const, { label: 'حذف', icon: Trash2, danger: true, onSelect: () => remove(m) }] : [])
			])
		};
	}

	async function copyBody(m: ChatMessage) {
		try {
			await navigator.clipboard.writeText(m.body ?? '');
			toast.success('نُسخ النص');
		} catch {
			toast.error('تعذّر النسخ');
		}
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape' && replyingTo && !mentionOpen) {
			replyingTo = null;
			return;
		}
		if (e.key !== 'Enter' || mentionOpen) return;
		// On a keyboard: Enter sends, Shift+Enter breaks the line — what anyone
		// typing at a desk expects. On a touch device Enter is the on-screen
		// Return and must make a new line, or half a sentence leaves mid-thought.
		// Ctrl/Cmd+Enter sends either way.
		if ((e.ctrlKey || e.metaKey) || (enterSends && !e.shiftKey)) {
			e.preventDefault();
			void send();
		}
	}

	/**
	 * Two messages belong to the same group when the same person sent them within
	 * five minutes. A group shows the avatar and name once at the top and the
	 * time once at the bottom — repeating both under every line is what made a
	 * short back-and-forth read as a wall of identical stamps.
	 */
	const GROUP_MS = 5 * 60 * 1000;
	const sameGroup = (a: ChatMessage | undefined, b: ChatMessage | undefined) =>
		!!a &&
		!!b &&
		a.authorId === b.authorId &&
		Math.abs(new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()) < GROUP_MS;

	// Only the clock on a message; the day is the divider above its first line
	// of that day (utils/chatTime).
	const timeOf = clockTime;
</script>

<!-- px-1: overflow-y:auto also clips horizontally, and the meta row of your own
     messages sits hard against that edge in RTL — which shaved the corner off
     the read tick. -->
{#if pinned}
	<!-- Stated above the thread, not only marked inside it: the point of a pin is
	     that it is read by someone who has not scrolled. Tapping it goes to the
	     line itself, where it can be released. -->
	<button
		type="button"
		class="mb-1.5 flex w-full items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-right text-[11px] font-bold text-amber-800 dark:text-amber-300"
		onclick={() => {
			const el = box?.querySelector<HTMLElement>(`[data-mid="${pinned.id}"]`);
			if (el && box) box.scrollTop = Math.max(0, el.offsetTop - box.offsetTop - 24);
		}}
	>
		<Pin class="size-3 shrink-0 fill-current" />
		<span class="truncate">{pinned.body || 'GIF 🎞️'}</span>
	</button>
{/if}

<div
	bind:this={box}
	onscroll={onScroll}
	class={cn('space-y-2 overflow-y-auto overscroll-contain px-1', heightClass)}
>
	{#if loading}
		<div class="text-muted-foreground flex items-center justify-center gap-2 py-6 text-xs font-semibold">
			<Loader2 class="size-4 animate-spin" /> جارٍ التحميل…
		</div>
	{:else if !messages.length}
		<p class="text-muted-foreground py-6 text-center text-xs font-semibold">{emptyText}</p>
	{:else}
		{#each messages as m, i (m.id)}
			{@const mine = m.authorId === auth.user?.id}
			{@const prev = messages[i - 1]}
			{@const next = messages[i + 1]}
			<!-- The avatar is dropped inside a group: a column of the same face down
			     a back-and-forth is noise, and the gap is what makes a change of
			     speaker visible. -->
			{@const runs = !!prev && sameGroup(prev, m) && sameDay(prev.createdAt, m.createdAt)}
			<!-- The time is shown once, on the last message of the group. -->
			{@const showTime = !next || !sameGroup(m, next) || !sameDay(m.createdAt, next.createdAt)}
			{#if !prev || !sameDay(prev.createdAt, m.createdAt)}
				<!-- The day, once, above its first line: «Today», «Yesterday», «25 November». -->
				<div class="flex justify-center py-1.5">
					<span
						dir="ltr"
						class="bg-muted text-muted-foreground rounded-full px-2.5 py-0.5 text-[10px] font-bold"
						>{dayLabel(m.createdAt)}</span
					>
				</div>
			{/if}
			{#if firstUnreadId === m.id}
				<div class="flex items-center gap-2 py-1">
					<span class="h-px flex-1 bg-rose-500/40"></span>
					<span class="text-[10px] font-black text-rose-600 dark:text-rose-400">رسائل جديدة</span>
					<span class="h-px flex-1 bg-rose-500/40"></span>
				</div>
			{/if}
			{#if m.meta?.bot}
				<!-- «المساعد»'s note (backend services/orderBot.js): who this order was
				     handed to, and the reminders while it waits. An internal note, not a
				     colleague's line — drawn across the thread rather than as a bubble
				     on a side, with no avatar to open and nothing to edit or answer. -->
				<div
					data-mid={m.id}
					role="note"
					class={cn(
						'mx-auto w-full max-w-[92%] rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2 text-sm leading-relaxed transition-shadow duration-500',
						m.meta.type === 'ESCALATED' && 'border-rose-500/30 bg-rose-500/[0.06]',
						flashId === m.id && 'ring-2 ring-amber-500/80'
					)}
				>
					<div class="text-muted-foreground mb-0.5 flex items-center gap-1.5 text-[11px] font-black">
						<Bot class="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
						<span>{m.author?.name ?? 'المساعد'}</span>
						<span class="opacity-60">· ملاحظة داخلية</span>
						<span dir="ltr" class="ms-auto font-semibold tabular-nums opacity-70">{timeOf(m.createdAt)}</span>
					</div>
					<span class="break-words whitespace-pre-wrap"
						>{#each segments(m.body ?? '', auth.user?.name) as seg}{#if seg.kind === 'mention'}<span
									class={cn(
										'rounded px-1 font-black',
										seg.self
											? 'bg-amber-500/25 text-amber-800 dark:text-amber-300'
											: 'bg-sky-500/15 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300'
									)}>{seg.text}</span
								>{:else if seg.kind === 'link'}{seg.text}{:else}{seg.text}{/if}{/each}</span
					>
				</div>
			{:else}
			<div
				data-mid={m.id}
				role="article"
				use:swipeReply={m}
				oncontextmenu={(e) => openMenu(e, m)}
				class={cn('relative flex touch-pan-y gap-2', mine ? 'flex-row' : 'flex-row-reverse', runs && '-mt-1')}
			>
				<!-- Revealed by a swipe; the handler moves it to the uncovered side. -->
				<span
					data-swipe-icon
					class="bg-primary/15 text-primary pointer-events-none absolute top-1/2 rounded-full p-1.5 opacity-0 transition-transform"
					aria-hidden="true"
				>
					<Reply class="size-4" />
				</span>
				{#if !mine}
					<div class="w-7 shrink-0">
						{#if !runs}
							<button
								type="button"
								class="block rounded-full transition-transform hover:scale-110 active:scale-95"
								aria-label={`ملف ${m.author?.name ?? ''}`}
								onclick={() => profile.show(m.author?.id ?? m.authorId, m.author?.name)}
							>
								<img
									src={avatarFor(m.author?.name)}
									alt=""
									loading="lazy"
									class="size-7 rounded-full ring-1 ring-border/60"
								/>
							</button>
						{/if}
					</div>
				{/if}
				<div class={cn('flex min-w-0 flex-1 flex-col gap-0.5', mine ? 'items-start' : 'items-end')}>
				<div
					class={cn(
						'max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-relaxed transition-shadow duration-500',
						mine ? 'bg-primary/10 ring-1 ring-primary/20' : 'bg-secondary/70 ring-1 ring-border/50',
						flashId === m.id && 'ring-2 ring-amber-500/80'
					)}
				>
					{#if !mine && !runs}
						<div class="text-muted-foreground mb-0.5 text-[11px] font-black">{m.author?.name}</div>
					{/if}
					{#if m.replyTo && !m.deletedAt}
						{@const quote = quoteOf(m)!}
						<!-- What this answers, inside the bubble so it reads as part of
						     the message. A tap goes back to the original. -->
						<button
							type="button"
							class="bg-background/60 hover:bg-background/90 border-primary/50 mb-1.5 block w-full min-w-40 rounded-lg border-s-[3px] px-2 py-1 text-right transition-colors"
							onclick={() => jumpTo(quote.id)}
						>
							<span class="text-primary block text-[10px] font-black">
								{quote.authorId === auth.user?.id ? 'أنت' : quote.author?.name}
							</span>
							<span
								class={cn(
									'text-muted-foreground line-clamp-2 text-xs',
									quote.deletedAt && 'italic'
								)}>{quoteText(quote)}</span
							>
						</button>
					{/if}
					{#if editingId === m.id}
						<!-- Edited in place, in the bubble: moving the text to the composer
						     would lose which message is being changed, which is the one
						     thing the operator needs to see while doing it. -->
						<textarea
							use:focusEdit
							bind:value={editDraft}
							rows="2"
							class="border-border/60 bg-background/70 w-full min-w-48 resize-none rounded-lg border px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-primary/30"
							onkeydown={(e) => {
								// Same rule as the composer: with a keyboard Enter saves and
								// Shift+Enter breaks the line, on touch Enter breaks the line,
								// and Escape abandons the edit either way.
								if (e.key === 'Escape') cancelEdit();
								if (
									e.key === 'Enter' &&
									(e.ctrlKey || e.metaKey || (enterSends && !e.shiftKey))
								) {
									e.preventDefault();
									void saveEdit(m);
								}
							}}
						></textarea>
						<div class="mt-1 flex items-center gap-1">
							<button
								type="button"
								class="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-[11px] font-bold text-primary-foreground disabled:opacity-50"
								disabled={savingEdit || (!editDraft.trim() && !m.media)}
								onclick={() => saveEdit(m)}
							>
								<Check class="size-3" /> حفظ
							</button>
							<button
								type="button"
								class="text-muted-foreground inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold"
								onclick={cancelEdit}
							>
								<X class="size-3" /> إلغاء
							</button>
						</div>
					{:else if m.deletedAt || m.body === null}
						<span class="text-muted-foreground text-xs italic">حُذفت الرسالة</span>
					{:else}
						{#if m.media?.kind === 'gif'}
							<!-- Sized before it loads (aspect-ratio from the stored
							     dimensions), so a GIF arriving does not shove the thread
							     down after the scroller has already gone to the end. -->
							<img
								src={m.media.url}
								alt={m.media.title || 'GIF'}
								loading="lazy"
								decoding="async"
								class={cn('bg-secondary/60 block w-60 max-w-full rounded-xl object-cover', m.body && 'mb-1.5')}
								style={m.media.width && m.media.height
									? `aspect-ratio: ${m.media.width} / ${m.media.height}`
									: undefined}
							/>
						{/if}
						<span class="break-words whitespace-pre-wrap"
							>{#each segments(m.body, auth.user?.name) as seg}{#if seg.kind === 'mention'}<span
										class={cn(
											'rounded px-1 font-black',
											// Amber when it is YOU being named, sky for anyone else.
											// This used to be text-primary, and --primary in the light
											// theme is oklch(0.205 0 0) — chroma zero, i.e. black. So a
											// mention rendered as bold black text and read as emphasis
											// rather than as a name. Dark mode's primary IS blue, which
											// is why it only looked wrong in half the app.
											seg.self
												? 'bg-amber-500/25 text-amber-800 dark:text-amber-300'
												: 'bg-sky-500/15 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300'
										)}>{seg.text}</span
									>{:else if seg.kind === 'link'}{#if seg.slug}<button
											type="button"
											class="text-primary underline underline-offset-2"
											onclick={() => openOrder(seg.slug!)}>{seg.text}</button
										>{:else}<a
											href={seg.href}
											target="_blank"
											rel="noopener noreferrer"
											class="text-primary underline underline-offset-2">{seg.text}</a
										>{/if}{:else}{seg.text}{/if}{/each}</span
						>
					{/if}

					{#if editingId !== m.id}
						<!-- Time and the controls live INSIDE the bubble, the way a
						     chat app puts them: they belong to the message, not to the gap
						     under it. It also takes the tick away from the scroller's edge,
						     which is what kept shaving its corner off. -->
						<span
							class="mt-1 flex items-center justify-end gap-1.5 text-[10px] leading-none opacity-70"
						>
							{#if showTime}
								<span dir="ltr" class="tabular-nums">{timeOf(m.createdAt)}</span>
							{/if}
							{#if m.editedAt && !m.deletedAt}
								<span>عُدّلت</span>
							{/if}
							{#if canPost && !m.deletedAt}
								<button
									type="button"
									class="hover:text-primary"
									aria-label="رد"
									title="رد على هذه الرسالة"
									onclick={() => startReply(m)}
								>
									<Reply class="size-3 shrink-0 overflow-visible" />
								</button>
							{/if}
							{#if canPost && !m.deletedAt}
								<!-- Anyone who can post can pin: the card it feeds is the
								     team's, not the author's. -->
								<button
									type="button"
									class={cn('hover:text-amber-600', m.pinnedAt && 'text-amber-600 dark:text-amber-400')}
									aria-label={m.pinnedAt ? 'إلغاء التثبيت' : 'تثبيت على بطاقة الطلب'}
									title={m.pinnedAt ? 'إلغاء التثبيت' : 'تثبيت — يظهر على بطاقة الطلب'}
									onclick={() => togglePin(m)}
								>
									<Pin class="size-3 shrink-0 overflow-visible {m.pinnedAt ? 'fill-current' : ''}" />
								</button>
							{/if}
							{#if editable(m)}
								<button
									type="button"
									class="hover:text-primary"
									aria-label="تعديل"
									onclick={() => startEdit(m)}
								>
									<Pencil class="size-3 shrink-0 overflow-visible" />
								</button>
							{/if}
							{#if mine && !m.deletedAt}
								<button
									type="button"
									class="hover:text-rose-600"
									aria-label="حذف"
									onclick={() => remove(m)}
								>
									<Trash2 class="size-3 shrink-0 overflow-visible" />
								</button>
							{/if}
						</span>
					{/if}
				</div>
				{#each slugsIn(m.body) as slug (slug)}
					{#if unfurls[slug]}
						<button
							type="button"
							class="border-border/60 bg-card/70 hover:bg-secondary/60 mt-1 flex max-w-[85%] items-center gap-2 rounded-xl border p-2 text-right transition-colors"
							onclick={() => openOrder(slug)}
						>
							<Package class="text-muted-foreground size-4 shrink-0" />
							<span class="min-w-0">
								<span class="flex items-center gap-1.5">
									<span class="truncate text-xs font-black">{unfurls[slug].name}</span>
									<span class="bg-secondary/70 text-muted-foreground shrink-0 rounded px-1 text-[10px] font-bold tabular-nums">
										{slug}
									</span>
								</span>
								<span class="text-muted-foreground block truncate text-[11px] font-semibold">
									{[unfurls[slug].where, unfurls[slug].total].filter(Boolean).join(' · ')}
								</span>
							</span>
						</button>
					{/if}
				{/each}

				</div>
			</div>
			{/if}
			{@const faces = seenAt[m.id] ?? []}
			{#if faces.length}
				<!-- Always on the reader's own side (the start, in RTL), whoever wrote
				     the line: one column the faces travel down as people read on. -->
				<div
					class="-mt-1 flex items-center justify-start gap-0.5 px-1"
					title={`شاهدها ${faces.map((r) => r.name).join('، ')}`}
				>
					{#each faces.slice(0, SEEN_FACES) as r (r.userId)}
						<!-- A 20px face, with a padded hit area so a thumb can open it. -->
						<button
							type="button"
							class="-m-1 rounded-full p-1 transition-transform hover:scale-110 active:scale-95"
							aria-label={`ملف ${r.name}`}
							in:receiveFace={{ key: r.userId }}
							out:sendFace={{ key: r.userId }}
							onclick={() => profile.show(r.userId, r.name)}
						>
							<img src={avatarFor(r.name)} alt={r.name} loading="lazy" class="ring-background block size-5 rounded-full ring-2" />
						</button>
					{/each}
					{#if faces.length > SEEN_FACES}
						<span class="text-muted-foreground text-[10px] font-bold tabular-nums">+{faces.length - SEEN_FACES}</span>
					{/if}
				</div>
			{/if}
		{/each}
	{/if}
</div>

{#if pendingNew > 0}
	<!-- The list no longer yanks itself to the bottom under someone reading back
	     through it, so this is how they learn something arrived and get there in
	     one tap. -->
	<div class="pointer-events-none relative">
		<button
			type="button"
			class="bg-primary text-primary-foreground pointer-events-auto absolute -top-9 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-black shadow-lg"
			onclick={scrollToEnd}
		>
			{pendingNew > 9 ? '+9' : pendingNew} رسائل جديدة ↓
		</button>
	</div>
{/if}

{#if convMeta?.messageTtlMinutes}
	<!-- Stated where someone is about to type, not only on the room's row: what
	     you are willing to write depends on whether it is kept. -->
	<p class="text-muted-foreground mt-1.5 px-1 text-[10px] font-semibold">
		تُحذف الرسائل تلقائياً بعد {convMeta.messageTtlMinutes / 60} ساعات
	</p>
{/if}

{#if menu}
	<ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => (menu = null)} />
{/if}

<Dialog bind:open={invoiceModal}>
	<!-- No button takes the focus on open: a keystroke still in flight from the
	     composer must not be able to press one. -->
	<DialogContent
		class="max-w-sm gap-3 overflow-hidden p-0"
		dir="rtl"
		onOpenAutoFocus={(e: Event) => e.preventDefault()}
	>
		<img
			src={CAUGHT_GIF}
			alt="كلب ينظر بطرف عينه"
			width="498"
			height="372"
			class="bg-muted aspect-[498/372] w-full object-cover"
		/>
		<div class="space-y-1.5 px-5">
			<!-- 🫵 drawn as an image: it is newer than Windows 10's emoji font, where
			     the character alone would be an empty box. alt keeps the emoji. -->
			<DialogTitle class="flex items-center gap-1.5 text-lg font-black">
				لزمتك
				<img
					src="https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg/1faf5.svg"
					alt="🫵"
					class="inline-block size-6"
				/>
			</DialogTitle>
			<DialogDescription class="text-sm leading-relaxed">
				هذا <span class="text-foreground font-bold">رابط فاتورة ERP</span> — مكانه مو المحادثة، مكانه حقل
				<span class="text-foreground font-bold">«رابط فاتورة يدوية»</span> في تعديل الطلب. هناك يُحسب، ولا
				تُنشأ فاتورة ثانية عند التجهيز.
				<span class="text-foreground mt-1.5 block font-semibold">اضغط «أرني مكانه» — ننسخ الرابط ونفتح لك الحقل، والصقه أنت هناك.</span>
			</DialogDescription>
		</div>
		<div class="flex gap-2 px-5 pb-5">
			<button
				type="button"
				onclick={showInvoicePlace}
				class="apple-press inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-500"
			>
				<ReceiptText class="size-4" />
				أرني مكانه
			</button>
			<button
				type="button"
				onclick={() => (invoiceModal = false)}
				class="apple-press border-border/60 hover:bg-secondary/70 h-11 shrink-0 rounded-xl border px-4 text-sm font-bold"
			>
				أرسله كرسالة
			</button>
		</div>
	</DialogContent>
</Dialog>

{#if typingNames.length}
	<!-- Under the list, above the composer: the one place it does not push the
	     conversation around as it appears and disappears. Drawn as the next
	     message would be — their faces on the others' side, a bubble of dots —
	     so who is typing is read the same way as who said what. -->
	<div
		class="mt-1.5 flex flex-row-reverse items-center gap-2 px-1"
		transition:fly={{ y: 6, duration: 160 }}
	>
		<div class="flex shrink-0 [&>*+*]:-ms-2">
			{#each typingPeople.slice(0, 3) as p (p.id)}
				<button
					type="button"
					class="rounded-full"
					aria-label={`ملف ${p.name}`}
					transition:scale={{ duration: 160, start: 0.5 }}
					onclick={() => profile.show(p.id, p.name)}
				>
					<img src={avatarFor(p.name)} alt="" class="ring-background block size-7 rounded-full ring-2" />
				</button>
			{/each}
		</div>
		<span class="bg-secondary/70 ring-border/50 text-muted-foreground flex h-7 items-center gap-1 rounded-2xl px-3 ring-1">
			<span class="size-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.3s]"></span>
			<span class="size-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.15s]"></span>
			<span class="size-1.5 animate-bounce rounded-full bg-current"></span>
		</span>
		<span class="text-muted-foreground truncate text-[11px] font-semibold">
			{typingNames.length === 1
				? `${typingNames[0]} يكتب…`
				: typingNames.length === 2
					? `${typingNames[0]} و${typingNames[1]} يكتبان…`
					: 'عدة أشخاص يكتبون…'}
		</span>
	</div>
{/if}

{#if canPost && conversationId}
	<div class="relative mt-3">
		{#if mentionOpen && mentionMatches.length}
			<!-- z-50, and the thread's card is raised too (see OrderThread): every
			     panel on the order detail carries backdrop-blur, which makes each
			     one its own stacking context — so a card later in the document
			     painted straight over this list and it read as not opening at all.
			     Height is capped and scrolls, rather than growing up out of a short
			     card and being clipped by the column behind it. -->
			<div
				class="border-border/60 bg-popover absolute z-50 max-h-56 w-full overflow-y-auto overscroll-contain rounded-xl border shadow-xl {mentionAbove
					? 'bottom-full mb-1'
					: 'top-full mt-1'}"
			>
				{#each mentionMatches as u (u.id)}
					<button
						type="button"
						class="hover:bg-secondary/70 flex w-full items-center gap-2 px-3 py-2 text-right text-xs font-bold"
						onclick={() => pickMention(u)}
					>
						{#if u.id === '@everyone'}
							<Users class="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
							<span class="flex-1">الجميع</span>
							<!-- Who that is depends on the conversation and is decided by
							     the server: the whole team in the shared room, the people
							     already here anywhere else. -->
							<span class="text-muted-foreground text-[10px] font-semibold">تنبيه للجميع</span>
						{:else}
							<AtSign class="text-muted-foreground size-3.5 shrink-0" />
							{u.name}
						{/if}
					</button>
				{/each}
			</div>
		{/if}
		{#if gifOpen}
			<GifPicker onPick={pickGif} onClose={() => (gifOpen = false)} anchor={composer} />
		{/if}
		{#if emojiOpen}
			<EmojiPicker onPick={insertEmoji} onClose={() => (emojiOpen = false)} anchor={composer} />
		{/if}
		{#if replyingTo}
			<!-- Who and what the next message answers. ✕ or Escape drops it and
			     keeps whatever has been typed. -->
			<div
				class="bg-secondary/50 border-primary/60 mb-1.5 flex items-center gap-2 rounded-lg border-s-[3px] px-2 py-1"
				transition:fly={{ y: 6, duration: 140 }}
			>
				<Reply class="text-primary size-3.5 shrink-0" />
				<div class="min-w-0 flex-1">
					<div class="text-primary text-[10px] font-black">
						رد على {replyingTo.authorId === auth.user?.id ? 'رسالتك' : replyingTo.author?.name}
					</div>
					<div class="text-muted-foreground truncate text-xs">{quoteText(replyingTo)}</div>
				</div>
				<button
					type="button"
					class="text-muted-foreground hover:text-foreground shrink-0 rounded-full p-1"
					aria-label="إلغاء الرد"
					onclick={() => (replyingTo = null)}
				>
					<X class="size-3.5" />
				</button>
			</div>
		{/if}
		{#if gif}
			<!-- What will go with the next message. The ✕ drops it without
			     touching whatever has been typed. -->
			<div class="mb-1.5 flex items-start gap-2">
				<div class="relative">
					<img
						src={gif.previewUrl}
						alt={gif.title || 'GIF'}
						class="h-20 max-w-40 rounded-lg object-cover ring-1 ring-border/60"
					/>
					<button
						type="button"
						class="bg-background/90 text-foreground absolute -top-1.5 -left-1.5 rounded-full p-0.5 shadow ring-1 ring-border"
						aria-label="إزالة GIF"
						onclick={() => (gif = null)}
					>
						<X class="size-3" />
					</button>
				</div>
				<span class="text-muted-foreground mt-1 text-[10px] font-semibold">
					أضف نصاً أو أرسل الـGIF وحده
				</span>
			</div>
		{/if}
		<div bind:this={composer} class="flex items-end gap-2">
			{#if GIFS_ENABLED}
			<button
				type="button"
				data-gif-toggle
				class={cn(
					'border-border/60 text-muted-foreground hover:text-foreground hover:bg-secondary/60 inline-flex h-10 shrink-0 items-center rounded-xl border px-2 text-[11px] font-black tracking-wide transition-colors',
					(gifOpen || gif) && 'border-primary/40 bg-primary/10 text-primary'
				)}
				aria-label="إرسال GIF"
				aria-expanded={gifOpen}
				title="GIF"
				onclick={toggleGif}
			>
				GIF
			</button>
			{/if}
			<button
				type="button"
				data-emoji-toggle
				class={cn(
					'border-border/60 text-muted-foreground hover:text-foreground hover:bg-secondary/60 inline-flex size-10 shrink-0 items-center justify-center rounded-xl border transition-colors',
					emojiOpen && 'border-primary/40 bg-primary/10 text-primary'
				)}
				aria-label="إيموجي"
				aria-expanded={emojiOpen}
				title="إيموجي"
				onclick={toggleEmoji}
			>
				<Smile class="size-4.5" />
			</button>
			<textarea
				bind:this={input}
				onpaste={() => (invoicePasted = true)}
				bind:value={draft}
				oninput={onInput}
				onkeydown={onKeydown}
				onfocus={scrollToEnd}
				rows="1"
				{placeholder}
				class="border-border/60 bg-background/60 placeholder:truncate min-h-10 flex-1 resize-none rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/30"
			></textarea>
			<Button
				size="icon"
				class="size-10 shrink-0 rounded-xl"
				disabled={(!draft.trim() && !gif) || sending}
				onclick={send}
				aria-label="إرسال"
				title={enterSends ? 'إرسال (Enter)' : 'إرسال (Ctrl+Enter)'}
			>
				{#if sending}
					<Loader2 class="size-4 animate-spin" />
				{:else}
					<Send class="size-4" />
				{/if}
			</Button>
		</div>
	</div>
{/if}
