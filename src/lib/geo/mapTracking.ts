import type { Order } from '$lib/api';
import { getStatusLabel } from '$lib/utils/status';

export const stageLabels = {
	wait: 'بانتظار الشحن',
	out: 'في الطريق',
	done: 'مكتمل',
	returning: 'راجع',
	attention: 'بحاجة إلى متابعة'
};
export type MapStage = keyof typeof stageLabels;

export function mapStage(order: Order): MapStage {
	const s = order.shipment;
	if (s?.carrierClass === 'DELIVERED' || order.status === 'COMPLETED_MANUAL' || order.status === 'SUCCESS') return 'done';
	if (s?.carrierClass === 'RETURNING') return 'returning';
	if (s?.carrierClass === 'ATTENTION' || s?.carrierArchivedAt || order.status === 'FAILED') return 'attention';
	if (order.status !== 'SENT_TO_CARRIER') return 'wait';
	if (s?.carrierMethod === 'LOCAL') return s.alwaseetStatusName === 'خرج للتوصيل' ? 'out' : 'wait';
	return s?.pickedUpAt || Number(s?.alwaseetStatusId) >= 2 ? 'out' : 'wait';
}

export function trackingLabel(order: Order): string {
	const s = order.shipment;
	if (s?.carrierArchivedAt && mapStage(order) === 'attention') return 'مؤرشف لدى الناقل';
	if (order.status === 'COMPLETED_MANUAL' || order.status === 'FAILED') return getStatusLabel(order.status);
	if (s?.alwaseetStatusName) return s.alwaseetStatusName;
	if (s?.carrierClass === 'DELIVERED') return 'تم التسليم';
	if (mapStage(order) === 'wait') {
		return order.status === 'SENT_TO_CARRIER' ? 'بانتظار استلام المندوب' : getStatusLabel(order.status);
	}
	return stageLabels[mapStage(order)];
}
