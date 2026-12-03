/**
 * Warehouse identity for the ops panel.
 *
 * Each branch gets ONE colour and ONE label everywhere it appears — the stock
 * chips on a line item and the shipping suggestion above them. An operator
 * scanning an order should recognise a warehouse by its colour before reading
 * the word.
 *
 * Keys are the ERP's own branch names, exactly as `erp_stock_branches` reports
 * them. A branch the ERP adds later falls through to a neutral style rather than
 * disappearing.
 */

type BranchStyle = {
	/** What the operator reads. The ERP's shorthand is not always a full name. */
	label: string;
	/** Warehouse mark shared by each item and the shipping suggestion. */
	dash: string;
	/** Display rank, low first. Branches nobody ships from sort to the end. */
	order: number;
};

const BRANCHES: Record<string, BranchStyle> = {
	// بابلون ships first by preference, so it leads the suggestion and the chips.
	'بابلون': {
		label: 'مستودع بابلون',
		dash: 'bg-sky-600 dark:bg-sky-500',
		order: 0
	},
	'مستودع رئيسي': {
		label: 'المستودع الرئيسي',
		dash: 'bg-violet-600 dark:bg-violet-500',
		order: 1
	},
	// Holding site, never a dispatch point — so it reads last on every line.
	'كمب ساره': {
		label: 'كمب ساره',
		dash: 'bg-amber-600 dark:bg-amber-500',
		order: 9
	}
};

const FALLBACK: BranchStyle = {
	label: '',
	dash: 'bg-muted-foreground/70',
	order: 5
};

export function branchStyle(name: string): BranchStyle {
	const known = BRANCHES[name?.trim()];
	return known ?? { ...FALLBACK, label: name };
}

export const branchLabel = (name: string) => branchStyle(name).label;

/**
 * Sort anything carrying a branch name into display order. Stable, so branches of
 * equal rank keep the order the ERP reported them in.
 */
export function sortByBranch<T>(rows: T[], name: (row: T) => string): T[] {
	return [...(rows ?? [])].sort((a, b) => branchStyle(name(a)).order - branchStyle(name(b)).order);
}
