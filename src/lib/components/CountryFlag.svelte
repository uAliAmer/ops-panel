<script lang="ts">
	// SVG flags from country-flag-icons. Its index is ESM and tree-shakes, so
	// only the flags the phone picker offers are bundled. Not emoji flags:
	// Windows draws those as two letters.
	import { IQ, TR, IR, JO, SY, LB, SA, KW, AE, QA, BH, OM, EG, GB, DE, SE, NL, DK, NO, FI, FR, US, AU } from 'country-flag-icons/string/3x2';
	import { cn } from '$lib/utils';

	const FLAGS: Record<string, string> = { IQ, TR, IR, JO, SY, LB, SA, KW, AE, QA, BH, OM, EG, GB, DE, SE, NL, DK, NO, FI, FR, US, AU };

	let { iso, class: className }: { iso: string; class?: string } = $props();
</script>

<span
	class={cn(
		'inline-block aspect-[3/2] w-6 shrink-0 overflow-hidden rounded-[4px] shadow-[0_0_0_1px_rgba(0,0,0,0.08)] dark:shadow-[0_0_0_1px_rgba(255,255,255,0.12)] [&>svg]:block [&>svg]:size-full',
		className
	)}
	aria-hidden="true"
>
	{@html FLAGS[iso] ?? ''}
</span>
