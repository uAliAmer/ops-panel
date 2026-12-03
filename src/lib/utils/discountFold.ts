/**
 * A rounded total belongs in the discount, not the delivery — the edit panel's
 * preview of backend services/discountFold.js, which is the rule that counts
 * (it folds on every save that moves the total). Keep the two in step.
 *
 * A percentage offer leaves an odd total (147,400); Alwaseet takes multiples of
 * 250, so it gets rounded (147,500), and that 100 is a price adjustment: it
 * comes off the discount (35,600 → 35,500), so «توصيل / فرق» stays the
 * delivery and the ERP invoice stays the total less the delivery. Only a gap
 * within one carrier step of the delivery is rounding; anything bigger is a
 * real change and stays in the difference row.
 */
export const ROUNDING_STEP = 250;

const round2 = (n: number) => Math.round(n * 100) / 100;

type Line = { quantity?: number | string | null; unitPrice?: number | string | null };

/** The discount that puts the difference row back on `delivery`, or null. */
export function foldedDiscount(
	o: { price: number; discount: number; delivery: number | null },
	lines: Line[]
): number | null {
	if (!(o.discount > 0) || o.delivery === null || !Number.isFinite(o.delivery)) return null;
	const gross = lines.reduce(
		(sum, it) => sum + (parseInt(String(it.quantity ?? '')) || 1) * (parseFloat(String(it.unitPrice ?? '')) || 0),
		0
	);
	const off = round2(o.price - gross + o.discount - o.delivery);
	if (off === 0 || Math.abs(off) >= ROUNDING_STEP) return null;
	const folded = round2(o.discount - off);
	return folded < 0 || folded > gross ? null : folded;
}
