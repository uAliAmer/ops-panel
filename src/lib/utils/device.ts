// Either hint can be absent. Keep the normal effects when the browser reports neither.
export const lowSpecDevice =
	typeof navigator !== 'undefined' &&
	(((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? Infinity) <= 4 ||
		(navigator.hardwareConcurrency || Infinity) <= 4);
