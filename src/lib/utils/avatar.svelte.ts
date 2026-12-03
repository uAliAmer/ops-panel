/**
 * A colleague's avatar. Someone who has a Katalog face (its users.avatar_seed,
 * sent over SSO and returned by /chat/users) gets that face, drawn exactly as
 * Katalog draws it (Genelog admin/src/lib/avatar.ts: keep the two in step).
 *
 * Anyone else falls back to their initials on a colour that is theirs, the
 * same in every chat and on every operator's screen.
 *
 * The colour is the part that matters. In the chat's seen faces an avatar is
 * 16–20px, where Arabic initials cannot be read, so two people are told apart
 * by colour alone — and DiceBear's own palette is muted and seeded at random,
 * which painted سيف and محل بابلون the same olive. So the colour is chosen
 * here, from a short palette of hues far apart, and a second person landing on
 * a taken colour moves to the next free one. That probing runs over the whole
 * active team (the chat directory plus me), in hash order, so every viewer
 * computes the same answer and a new hire rarely moves anyone else.
 *
 * Until the team has loaded, a name gets its hash's colour, which is what it
 * keeps unless it collides.
 */
import { api } from '$lib/api';
import { auth } from '$lib/stores/auth.svelte';

const PALETTE = [
	'dc2626', // red
	'ea580c', // orange
	'ca8a04', // gold
	'16a34a', // green
	'0891b2', // cyan
	'2563eb', // blue
	'7c3aed', // violet
	'db2777', // pink
	'78350f', // brown
	'334155' // slate
];

const clean = (name: string | null | undefined) => (name ?? '').trim() || 'مستخدم';

/** FNV-1a: small, stable, and spreads short Arabic names well enough. */
function hash(s: string) {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

let team = $state<Record<string, string>>({});
/** name → Katalog face seed, from the chat directory plus me. */
let faces = $state<Record<string, string>>({});

const INK = '2f2a24';
const FACE =
	'https://api.dicebear.com/10.x/lorelei/svg?backgroundColor=f1ece4&scale=1.15&skinColor=fffdf9' +
	['hair', 'eyebrows', 'eyes', 'nose', 'mouth', 'freckles', 'glasses', 'earrings', 'hairAccessories', 'outline']
		.map((k) => `&${k}Color=${INK}`)
		.join('');
let asked = false;

function assign(names: string[]) {
	const unique = [...new Set(names.map(clean))].sort(
		(a, b) => hash(a) - hash(b) || a.localeCompare(b)
	);
	const taken = new Set<number>();
	const out: Record<string, string> = {};
	for (const n of unique) {
		let i = hash(n) % PALETTE.length;
		// A team bigger than the palette has to share; until then, nobody does.
		if (taken.size < PALETTE.length) while (taken.has(i)) i = (i + 1) % PALETTE.length;
		taken.add(i);
		out[n] = PALETTE[i];
	}
	team = out;
}

function loadTeam() {
	if (asked) return;
	asked = true;
	void api
		.chatUsers()
		.then((res) => {
			const users = res.data ?? [];
			assign([...users.map((u) => u.name), auth.user?.name ?? '']);
			const out: Record<string, string> = {};
			for (const u of users) if (u.avatarSeed) out[clean(u.name)] = u.avatarSeed;
			faces = out;
		})
		.catch(() => {
			asked = false; // try again on the next avatar drawn
		});
}

/**
 * A face from a person the server already described — order assignment's team
 * and holders carry their Katalog seed, so there is nothing to look up. Without
 * one, the same initials-on-their-colour as everywhere else.
 */
export function faceOf(person: { name?: string | null; avatarSeed?: string | null } | null | undefined): string {
	if (person?.avatarSeed) return `${FACE}&seed=${encodeURIComponent(person.avatarSeed)}`;
	return avatarFor(person?.name);
}

export function avatarFor(name: string | null | undefined): string {
	const seed = clean(name);
	loadTeam();
	const face = seed === clean(auth.user?.name) && auth.user?.avatarSeed ? auth.user.avatarSeed : faces[seed];
	if (face) return `${FACE}&seed=${encodeURIComponent(face)}`;
	const bg = team[seed] ?? PALETTE[hash(seed) % PALETTE.length];
	return `https://api.dicebear.com/10.x/initials/svg?seed=${encodeURIComponent(seed)}&backgroundColor=${bg}&textColor=ffffff`;
}
