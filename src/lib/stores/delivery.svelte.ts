/**
 * Starting delivery fees — set on Genelog's Settings page (الشحن › أجور التوصيل)
 * and served by GET /admin/shipments/delivery-fees. The new-order form's
 * delivery starts at the chosen city's price (`byCity`, carrier city id →
 * price; any other city pays `carrier`), and `local` is an own driver's fee at
 * packing. Both stay editable per order; changing them never touches an order
 * already made.
 *
 * The last answer is kept in localStorage so a form opens on the current fee
 * instead of flashing the old one while the request is in flight. 5,000, the
 * fee from before it was a setting, is only the very first visit's guess.
 */
import { browser } from '$app/environment';
import { api } from '$lib/api';

export type DeliveryFees = { carrier: number; local: number; byCity: Record<string, number> };

const KEY = 'ops-delivery-fees';
const FALLBACK: DeliveryFees = { carrier: 5000, local: 5000, byCity: {} };

function readStored(): DeliveryFees {
	if (!browser) return { ...FALLBACK };
	try {
		const v = JSON.parse(localStorage.getItem(KEY) || 'null');
		if (v && Number.isFinite(v.carrier) && Number.isFinite(v.local))
			return { carrier: v.carrier, local: v.local, byCity: v.byCity && typeof v.byCity === 'object' ? v.byCity : {} };
	} catch {
		/* fall through */
	}
	return { ...FALLBACK };
}

export const deliveryFees = $state<DeliveryFees>(readStored());

/**
 * Where an own driver's fee starts for this order: the delivery the new-order
 * form charged the customer (`deliveryCharge`), when it charged one, else the
 * Settings fee. A customer charged 10,000 means the driver is paid 10,000 —
 * starting at 5,000 had operators retyping it on every such order.
 */
export function driverFeeFor(order: { deliveryCharge?: string | number | null } | null | undefined): number {
	const charged = Number(order?.deliveryCharge);
	return Number.isFinite(charged) && charged > 0 ? charged : deliveryFees.local;
}

let inFlight: Promise<void> | null = null;

/** Fetch the current fees. Cheap; call it wherever a form that uses them opens. */
export function loadDeliveryFees(): Promise<void> {
	inFlight ??= api
		.getDeliveryFees()
		.then((res) => {
			const d = res.success ? res.data : null;
			if (!d || !Number.isFinite(d.carrier) || !Number.isFinite(d.local)) return;
			deliveryFees.carrier = d.carrier;
			deliveryFees.local = d.local;
			deliveryFees.byCity = d.by_city ?? {};
			try {
				localStorage.setItem(KEY, JSON.stringify(deliveryFees));
			} catch {
				/* private mode: the fees still apply for this visit */
			}
		})
		.catch(() => {
			/* keep the last known fees */
		})
		.finally(() => {
			inFlight = null;
		});
	return inFlight;
}

/** What delivery to a carrier city starts at; the default when no city is picked. */
export function carrierFeeFor(cityId: number | string | null | undefined): number {
	if (cityId == null) return deliveryFees.carrier;
	return deliveryFees.byCity[String(cityId)] ?? deliveryFees.carrier;
}
