/**
 * An employee's all-time orders as a game level, on their profile card.
 *
 * Thresholds roughly double, so the first levels come in weeks and the top
 * ones take years. The count is orders made or approved, less cancelled,
 * rejected and returned (GET /chat/users/:id/profile). Set on 2026-11-23,
 * when the whole system held about 800 orders and the team stood at 279, 182,
 * 49 and 16: the busiest are «محترف», nobody is past it yet. (A first cut
 * starting at 10 made 38 orders «نشيط», which read as far too easy.)
 * Raise the top end rather than lowering a level someone reached.
 */
import { Sprout, Footprints, Flame, Zap, Medal, Star, Trophy, Crown } from '@lucide/svelte';
import type { Component } from 'svelte';

export type OrderLevel = { n: number; name: string; from: number; icon: Component; tone: string };

export const LEVELS: OrderLevel[] = [
	{ n: 1, name: 'مبتدئ', from: 0, icon: Sprout, tone: '#16a34a' },
	{ n: 2, name: 'متدرّب', from: 25, icon: Footprints, tone: '#0891b2' },
	{ n: 3, name: 'نشيط', from: 75, icon: Flame, tone: '#ea580c' },
	{ n: 4, name: 'محترف', from: 150, icon: Zap, tone: '#2563eb' },
	{ n: 5, name: 'خبير', from: 300, icon: Medal, tone: '#7c3aed' },
	{ n: 6, name: 'نجم', from: 600, icon: Star, tone: '#ca8a04' },
	{ n: 7, name: 'بطل', from: 1200, icon: Trophy, tone: '#db2777' },
	{ n: 8, name: 'أسطورة', from: 2500, icon: Crown, tone: '#dc2626' }
];

/** The level reached, the next one (null at the top) and progress to it, 0–1. */
export function orderLevel(total: number) {
	const i = LEVELS.findLastIndex((l) => total >= l.from);
	const level = LEVELS[Math.max(0, i)];
	const next = LEVELS[i + 1] ?? null;
	const progress = next ? (total - level.from) / (next.from - level.from) : 1;
	return { level, next, progress, toNext: next ? next.from - total : 0 };
}
