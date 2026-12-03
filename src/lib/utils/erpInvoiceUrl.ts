/**
 * The link of an invoice raised by hand in the ERP, checked the way the server
 * checks it (`normalizeInvoiceUrl` in routes/adminShipments/_shared.js): the
 * invoice page — any trailing path or query — or the bare numeric id, both
 * folded to <ERP_ORIGIN>/transactions/invoice/<id>/edit/ ($lib/config).
 *
 * Checked here as well so a form can say "not a valid link" while it is being
 * typed, instead of after a save that has already changed everything else.
 *
 * Returns '' for empty, null for something that is not an invoice link.
 */
import { ERP_ORIGIN } from '$lib/config';

const BASE = `${ERP_ORIGIN}/transactions/invoice/`;
const ERP_HOST = ERP_ORIGIN.replace(/^https?:\/\//i, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const INVOICE_PATH = `https?:\\/\\/${ERP_HOST}\\/transactions\\/invoice\\/`;

/** An invoice link anywhere inside a piece of text (the chat composer's catch). */
export const INVOICE_IN_TEXT = new RegExp(`${INVOICE_PATH}\\d{6,25}\\S*`, 'i');
const INVOICE_EXACT = new RegExp(`^${INVOICE_PATH}(\\d{6,25})(?:[/?#].*)?$`, 'i');

export function normalizeInvoiceUrl(raw: string | null | undefined): string | null {
	const s = String(raw ?? '').trim();
	if (!s) return '';
	if (/^\d{6,25}$/.test(s)) return `${BASE}${s}/edit/`;
	const m = s.match(INVOICE_EXACT);
	return m ? `${BASE}${m[1]}/edit/` : null;
}

export const INVOICE_URL_HINT = `${BASE}…/edit/`;

const MANUAL_LINK_STATUSES = ['PENDING_REVIEW', 'APPROVED', 'PACKED', 'SENT_TO_CARRIER', 'SUCCESS', 'FAILED', 'COMPLETED_MANUAL'];
export const SYSTEM_INVOICE_LIVE = ['SUCCESS', 'SETTLED', 'UNSETTLED', 'PARTIAL'];
const LINKABLE_INVOICE_STATUSES = [null, 'FAILED', 'CANCELLED', 'MANUAL', ...SYSTEM_INVOICE_LIVE];

export function canLinkManualInvoice(order: { status: string; erpInvoiceStatus?: string | null } | null | undefined): boolean {
	return Boolean(order && MANUAL_LINK_STATUSES.includes(order.status) &&
		LINKABLE_INVOICE_STATUSES.includes(order.erpInvoiceStatus ?? null));
}
