/**
 * Smart paste («لصق ذكي»): turn the message a customer sends on WhatsApp into
 * the new-order form's fields.
 *
 *   علي حسين 07701234567
 *   بغداد المنصور قرب جامع الرحمن
 *
 * becomes phone, name, city, region and address. Two steps, because the region
 * list is per city and loads from the API: parseOrderText() finds the phones,
 * name and city; pickRegion() then takes what is left and the city's regions.
 *
 * Rules, not a model: every guess is shown in the form for the operator to
 * check before saving, so a miss costs one field, never a wrong order.
 */
import { normalizeSearchText } from './arabic-search';
import { cleanPhone, isValidPhone } from './phone';

export type Place = { id: number; name: string; nameAr: string };

export type ParsedOrder = {
	phones: string[];
	name: string;
	city: Place | null;
	/** Everything not used above — the address, and where the region hides. */
	rest: string;
};

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
function asciiDigits(s: string): string {
	return s.replace(ARABIC_DIGITS, (d) => {
		const c = d.charCodeAt(0);
		return String(c >= 0x06f0 ? c - 0x06f0 : c - 0x0660);
	});
}

// A run that can be a phone: optional + / 00, digits with spaces, dashes or
// dots — never a newline, or two numbers on consecutive lines read as one.
const PHONE_RUN = /(?:\+|00)?\d[\d \t\-.]{7,17}\d/g;

// "الاسم: …", "رقم الهاتف - …", "العنوان …" — the labels people type or copy
const NAME_LABEL = /^\s*(?:الاسم(?:\s*الكامل)?|اسم\s*(?:الزبون|المستلم|العميل)|الزبون|المستلم)\s*[:：\-–]?\s*/;
const PHONE_LABEL = /^\s*(?:رقم\s*(?:الهاتف|الموبايل|الزبون)?|الهاتف|الموبايل|الجوال|موبايل|تلفون|هاتف)\s*[:：\-–]?\s*/;
const ADDRESS_LABEL = /^\s*(?:العنوان|المحافظة|المدينة|المنطقة|الحي|المحلة|أقرب\s*نقطة\s*دالة|اقرب\s*نقطة\s*دالة|أقرب\s*نقطة|اقرب\s*نقطة|نقطة\s*دالة)\s*[:：\-–]?\s*/;

// Words that only ever start an address — a line with one is not a name
const ADDRESS_WORDS = /(?:^|\s)(?:قرب|مقابل|جنب|خلف|شارع|زقاق|محلة|دار|بيت|عمارة|حي|مجمع|طريق|فرع|ساحة|سوق|جامع|مدرسة|مستشفى|بناية|شقة|منطقة|قضاء|ناحية)(?:\s|$)/;

// A greeting or a request is not a name: «مرحبا اريد طلب»
const CHATTER = /(?:^|\s)(?:مرحبا|مرحباً|هلا|هلو|السلام|سلام|عليكم|اريد|أريد|ابي|أبي|اطلب|أطلب|طلب|طلبية|شكرا|شكراً|رجاء|لو\s*سمحت|الله|يعطيك|صباح|مساء)(?:\s|$)/;

/** Could these words be a person's name? */
function nameLike(s: string): boolean {
	const t = s.trim();
	return Boolean(t) && !/\d/.test(t) && t.split(/\s+/).length <= 4 && !ADDRESS_WORDS.test(t) && !CHATTER.test(t);
}

/** Fold for comparing words: the shared Arabic fold, minus a leading ال. */
function foldWord(w: string): string {
	const n = normalizeSearchText(w).replace(/[^\p{L}\p{N}]/gu, '');
	return n.length > 3 && n.startsWith('ال') ? n.slice(2) : n;
}

/**
 * Where the words of `phrase` appear, in order, in `words` (folded compare).
 * Returns [start, end) or null.
 */
function findSpan(words: string[], phrase: string): [number, number] | null {
	const want = phrase.split(/\s+/).map(foldWord).filter(Boolean);
	if (!want.length) return null;
	const have = words.map(foldWord);
	for (let i = 0; i + want.length <= have.length; i++) {
		if (want.every((w, j) => have[i + j] === w)) return [i, i + want.length];
	}
	return null;
}

/** The longest place name that occurs in the text, and where. */
function bestPlace<T extends Place>(words: string[], places: readonly T[]): { place: T; span: [number, number] } | null {
	let best: { place: T; span: [number, number]; len: number } | null = null;
	for (const p of places) {
		for (const label of new Set([p.nameAr, p.name].filter(Boolean))) {
			const folded = foldWord(label.replace(/\s+/g, ''));
			// Very short names ("حي", a one-letter code) match everything
			if (folded.length < 3) continue;
			const span = findSpan(words, label);
			const len = normalizeSearchText(label).length;
			if (span && (!best || len > best.len)) best = { place: p, span, len };
		}
	}
	return best && { place: best.place, span: best.span };
}

function tidy(s: string): string {
	return s
		.replace(/\s*[,،؛;|/\\]+\s*/g, '، ')
		.replace(/\s+/g, ' ')
		.replace(/^[\s،,.\-–:]+|[\s،,.\-–:]+$/g, '')
		.trim();
}

/** Would pasting this into the search box mean "fill the form", not "search"? */
export function looksLikeOrderMessage(text: string): boolean {
	const t = asciiDigits(text);
	const hasPhone = [...t.matchAll(PHONE_RUN)].some((m) => isValidPhone(cleanPhone(m[0])));
	return hasPhone && t.trim().split(/\s+/).length >= 3;
}

export function parseOrderText(text: string, cities: readonly Place[]): ParsedOrder {
	const phones: string[] = [];
	let name = '';
	// A province in it makes it an address, however short: «بغداد الدورة»
	const personLike = (t: string) => nameLike(t) && !bestPlace(t.trim().split(/\s+/), cities);

	const lines = asciiDigits(text)
		.split(/\r?\n+/)
		.map((l) => l.trim())
		.filter(Boolean);

	// Phones first, from every line. What sat before a phone on its line is the
	// best name candidate there is: «علي حسين 0770…» is how most people write it.
	let nearPhone = '';
	const kept: { text: string; address: boolean }[] = [];
	for (let line of lines) {
		let labelled = false;
		if (NAME_LABEL.test(line)) {
			const v = line.replace(NAME_LABEL, '');
			if (!name && v && !/\d/.test(v)) {
				name = v;
				continue;
			}
		}
		if (PHONE_LABEL.test(line)) line = line.replace(PHONE_LABEL, '');
		if (ADDRESS_LABEL.test(line)) {
			line = line.replace(ADDRESS_LABEL, '');
			labelled = true;
		}

		let firstAt = -1;
		let lastEnd = -1;
		line = line.replace(PHONE_RUN, (run, at: number) => {
			const p = cleanPhone(run);
			if (!isValidPhone(p)) return run;
			if (!phones.includes(p)) phones.push(p);
			if (firstAt < 0) firstAt = at;
			lastEnd = at + 1; // the run is replaced by one space
			return ' ';
		});
		if (firstAt >= 0 && !nearPhone && !labelled) {
			// «علي حسين 0770…» — before the phone; failing that «… 0770… احمد»,
			// a short tail after it
			const lead = line.slice(0, firstAt);
			const tail = line.slice(lastEnd);
			if (firstAt > 0 && personLike(lead)) {
				nearPhone = lead.trim();
				line = line.slice(firstAt);
			} else if (personLike(tail) && tail.trim().split(/\s+/).length <= 3) {
				nearPhone = tail.trim();
				line = line.slice(0, lastEnd);
			}
		}
		line = tidy(line);
		// A pure greeting line carries nothing for the order
		if (line && !labelled && CHATTER.test(line) && !ADDRESS_WORDS.test(line) && line.split(/\s+/).length <= 5) continue;
		if (line) kept.push({ text: line, address: labelled });
	}

	if (!name && nearPhone) name = nearPhone;

	// The city: the longest province name anywhere in what is left
	const words = kept.map((k) => k.text).join(' \n ').split(/[ \t]+/).filter(Boolean);
	const hit = bestPlace(words, cities);
	let restWords = words;
	if (hit) restWords = [...words.slice(0, hit.span[0]), ...words.slice(hit.span[1])];

	// No name yet: the first short line with no digits that is not an address
	if (!name) {
		const restLines = restWords.join(' ').split('\n').map((l) => tidy(l));
		const idx = restLines.findIndex((l, i) => !kept[i]?.address && nameLike(l));
		// Only when there is something else left to be the address; a lone line
		// after the city is far more likely the district than a person.
		if (idx >= 0 && restLines.filter(Boolean).length > 1) {
			name = restLines[idx];
			restLines.splice(idx, 1);
			restWords = restLines.join(' \n ').split(/[ \t]+/).filter(Boolean);
		}
	}

	return {
		phones,
		name: tidy(name),
		city: hit?.place ?? null,
		rest: tidy(restWords.join(' ').replace(/\s*\n\s*/g, '، ')),
	};
}

/** Find the district in the leftover text; the rest is the address. */
export function pickRegion<T extends Place>(rest: string, regions: readonly T[]): { region: T | null; address: string } {
	const words = rest.split(/\s+/).filter(Boolean);
	const hit = bestPlace(words, regions);
	if (!hit) return { region: null, address: rest };
	return {
		region: hit.place,
		address: tidy([...words.slice(0, hit.span[0]), ...words.slice(hit.span[1])].join(' ')),
	};
}
