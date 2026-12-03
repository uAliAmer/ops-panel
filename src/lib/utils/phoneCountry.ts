// Per-country phone knowledge for the new-order form, from libphonenumber-js
// (Google's libphonenumber metadata, mobile subset). Kept out of utils/phone.ts
// on purpose: that file is imported by every order card for whatsappHref, and
// this metadata is ~100KB that only the new-order page needs.
import { getExampleNumber, isValidPhoneNumber, type CountryCode } from 'libphonenumber-js/mobile';
import examples from 'libphonenumber-js/mobile/examples';

/** A real-shaped mobile number as it is dialled at home, e.g. 07400 123456. */
export function exampleNational(iso: string): string {
	return getExampleNumber(iso as CountryCode, examples)?.formatNational() ?? '';
}

/** A +<code> number that is a valid mobile for its country — length and prefix. */
export function isValidIntlMobile(full: string): boolean {
	return isValidPhoneNumber(full);
}
