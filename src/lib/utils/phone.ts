// Same rules as backend/src/lib/phone.js: Iraqi numbers as they always were,
// any other country only with an explicit + / 00 prefix and its country code.
const IRAQI_RE = /^(\+964|964|0)?7\d{9}$/;
const INTL_RE = /^\+(?!964)[1-9]\d{6,14}$/;

/**
 * Strip spacing and punctuation, and write a 00 international prefix as +.
 * A pasted number is rarely what it looks like: WhatsApp wraps a copied number
 * in invisible bidi marks (U+202A … U+202C), an Arabic keyboard or phone gives
 * ٠٧٧٠… digits, and people write +964 0770… with the trunk 0 kept. Each of
 * those read as «رقم غير صحيح» for a number that looked right, and passed once
 * the operator retyped it by hand — so all three are folded here.
 */
export function cleanPhone(raw: string): string {
	let s = raw
		.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
		.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
		.replace(/[\p{Cf}\s\-().]/gu, '');
	if (s.startsWith('00')) s = '+' + s.slice(2);
	return s.replace(/^(\+?964)0(?=7)/, '$1');
}

export function isInternationalPhone(raw: string): boolean {
	return INTL_RE.test(cleanPhone(raw));
}

export function isValidPhone(raw: string): boolean {
	const p = cleanPhone(raw);
	return IRAQI_RE.test(p) || INTL_RE.test(p);
}

/** Convert a phone number to a wa.me link. Returns '#' for falsy input. */
export function whatsappHref(phone: string | undefined | null): string {
	if (!phone) return '#';
	// A number that already carries its country code keeps it
	if (isInternationalPhone(phone)) return `https://wa.me/${cleanPhone(phone).slice(1)}`;
	let p = phone.trim().replace(/\s+/g, '').replace(/\+/g, '');
	if (p.startsWith('0')) p = '964' + p.substring(1);
	else if (!p.startsWith('964')) p = '964' + p;
	return `https://wa.me/${p}`;
}

/**
 * Countries offered by the new-order form's code picker. Iraq first and the
 * default; the rest are where operators' customers actually call from — the
 * neighbours, the Gulf, and the diaspora. Anything missing can still be typed
 * with its own + / 00 prefix. `iso` keys the SVG flag (components/CountryFlag).
 */
export const PHONE_COUNTRIES = [
	{ iso: 'IQ', dial: '964', name: 'العراق' },
	{ iso: 'TR', dial: '90', name: 'تركيا' },
	{ iso: 'IR', dial: '98', name: 'إيران' },
	{ iso: 'JO', dial: '962', name: 'الأردن' },
	{ iso: 'SY', dial: '963', name: 'سوريا' },
	{ iso: 'LB', dial: '961', name: 'لبنان' },
	{ iso: 'SA', dial: '966', name: 'السعودية' },
	{ iso: 'KW', dial: '965', name: 'الكويت' },
	{ iso: 'AE', dial: '971', name: 'الإمارات' },
	{ iso: 'QA', dial: '974', name: 'قطر' },
	{ iso: 'BH', dial: '973', name: 'البحرين' },
	{ iso: 'OM', dial: '968', name: 'عُمان' },
	{ iso: 'EG', dial: '20', name: 'مصر' },
	{ iso: 'GB', dial: '44', name: 'بريطانيا' },
	{ iso: 'DE', dial: '49', name: 'ألمانيا' },
	{ iso: 'SE', dial: '46', name: 'السويد' },
	{ iso: 'NL', dial: '31', name: 'هولندا' },
	{ iso: 'DK', dial: '45', name: 'الدنمارك' },
	{ iso: 'NO', dial: '47', name: 'النرويج' },
	{ iso: 'FI', dial: '358', name: 'فنلندا' },
	{ iso: 'FR', dial: '33', name: 'فرنسا' },
	{ iso: 'US', dial: '1', name: 'أمريكا / كندا' },
	{ iso: 'AU', dial: '61', name: 'أستراليا' }
] as const;

export const IRAQ_DIAL = '964';

/**
 * The number to send, from the picked country code and what was typed.
 * Iraq passes the input through cleanPhone only, so its rules are exactly the
 * old ones. Another country takes the typed local number, drops a trunk 0, and
 * puts +<code> in front — unless the operator typed a + / 00 number anyway,
 * which already says its own country and wins.
 */
export function composePhone(dial: string, raw: string): string {
	if (dial === IRAQ_DIAL) return cleanPhone(raw.trim());
	const s = cleanPhone(raw.trim());
	if (s.startsWith('+')) return s;
	const digits = s.replace(/\D/g, '').replace(/^0+/, '');
	return digits ? `+${dial}${digits}` : '';
}
