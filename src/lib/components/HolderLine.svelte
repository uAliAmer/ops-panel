<script lang="ts">
	/**
	 * The order page's owner, beside «حجز الطلب» on its bar — order assignment
	 * (docs/ORDER_ASSIGNMENT_PLAN.md). The face and «عند سيف · عكد», opening the
	 * handover popover; a glass «لي» when the order is not mine. How it got there
	 * and since when are in the title — the bar is short of room.
	 *
	 * An order nobody owns (everything from before assignment) shows who worked
	 * on it instead — their faces and the branch, from its history (`worked`);
	 * each one's part is in the title. A record, not an owner: an open one can
	 * still be handed over from here.
	 */
	import { ChevronDown } from '@lucide/svelte';
	import type { Order } from '$lib/api';
	import { auth } from '$lib/stores/auth.svelte';
	import { handover } from '$lib/stores/handover.svelte';
	import { profile } from '$lib/stores/profile.svelte';
	import { faceOf } from '$lib/utils/avatar.svelte';
	import { assignAge, howText, isOpen } from '$lib/utils/assign';
	import { landFace } from '$lib/utils/faceFlight';

	let { order }: { order: Order } = $props();

	const a = $derived(order.assignment ?? null);
	const w = $derived(!a && order.worked?.people.length ? order.worked : null);
	const FROM: Record<string, string> = {
		parcel: 'فرع الطرد',
		sender: 'فرع من أرسله',
		packer: 'فرع من جهّزه',
		approver: 'فرع من وافق عليه',
		creator: 'فرع من أنشأه'
	};
	const live = $derived(isOpen(order) && handover.canAct && !(order.lock && !order.lock.mine));
	const mine = $derived(Boolean(a?.to && a.to.id === auth.user?.id));
	const title = $derived(
		a
			? [a.to ? `عند ${a.to.name}` : `لفرع ${a.branchName}`, a.branchName && a.to ? a.branchName : '', assignAge(a.at), howText(a)]
					.filter(Boolean)
					.join(' · ')
			: w
				? [
						'بلا مسؤول — عمل عليه:',
						...w.people.map((p) => `${p.name}: ${p.steps.join('، ')}`),
						w.branchName ? `${w.branchName} (${FROM[w.from ?? ''] ?? ''})` : ''
					]
						.filter(Boolean)
						.join('\n')
				: 'بلا مسؤول'
	);

	let faceEl = $state<HTMLElement | null>(null);
	let seen: string | null | undefined = undefined;
	$effect(() => {
		const id = a?.to?.id ?? (a?.branch ? `b:${a.branch}` : null);
		if (seen === undefined) {
			seen = id;
			return;
		}
		if (id !== seen) {
			seen = id;
			if (id) queueMicrotask(() => landFace(faceEl));
		}
	});
</script>

{#if w && !live}
	<!-- A closed order nobody owns: nothing to hand over, so each face opens
	     that person's card (ProfileSheet), as the handover popover's faces do. -->
	<div class="hl">
		<div class="pill worked" {title}>
			<span class="stack">
				{#each w.people.slice(0, 3) as p (p.id)}
					<button type="button" class="fb" aria-label="ملف {p.name}" title="{p.name}: {p.steps.join('، ')}" onclick={() => profile.show(p.id, p.name)}>
						<img src={faceOf(p)} alt="" class="face" />
					</button>
				{/each}
			</span>
			<span class="txt"><span class="muted">عمل عليه</span> <b>{w.people.slice(0, 2).map((p) => p.name).join('، ')}</b>{#if w.people.length > 2}<span class="muted"> +{w.people.length - 2}</span>{/if}{#if w.branchName}&nbsp;<span class="muted">· {w.branchName}</span>{/if}</span>
		</div>
	</div>
{:else if a || live || w}
	<div class="hl">
		<button
			type="button"
			class="pill"
			{title}
			aria-label="{title}{live ? ' — تحويل الطلب' : ''}"
			disabled={!live}
			onclick={() => faceEl && handover.open(order, faceEl)}
		>
			{#if a?.to}
				<img bind:this={faceEl} src={faceOf(a.to)} alt="" class="face" />
				<span class="txt">عند <b>{a.to.name}</b>{#if a.branchName}&nbsp;<span class="muted">· {a.branchName}</span>{/if}</span>
			{:else if a?.branch}
				<span bind:this={faceEl} class="face branch">{(a.branchName || a.branch).slice(0, 1)}</span>
				<span class="txt">لفرع <b>{a.branchName}</b></span>
			{:else if w}
				<span bind:this={faceEl} class="stack">
					{#each w.people.slice(0, 3) as p (p.id)}<img src={faceOf(p)} alt="" class="face" />{/each}
				</span>
				<span class="txt"><span class="muted">عمل عليه</span> <b>{w.people.slice(0, 2).map((p) => p.name).join('، ')}</b>{#if w.people.length > 2}<span class="muted"> +{w.people.length - 2}</span>{/if}{#if w.branchName}&nbsp;<span class="muted">· {w.branchName}</span>{/if}</span>
			{:else}
				<span bind:this={faceEl} class="face add">+</span>
				<span class="txt muted">بلا مسؤول</span>
			{/if}
			{#if live}<ChevronDown class="chev" />{/if}
		</button>
		{#if live && !mine}
			<button type="button" class="glass mine" onclick={() => handover.takeNow(order, faceEl)}>لي</button>
		{/if}
	</div>
{/if}

<style>
	.hl {
		display: inline-flex;
		flex-shrink: 1;
		min-width: 0;
		align-items: center;
		gap: 6px;
	}
	.pill {
		display: inline-flex;
		min-width: 0;
		align-items: center;
		gap: 7px;
		height: 36px;
		padding-inline: 4px 10px;
		border-radius: 9999px;
		font-size: 13px;
		font-weight: 600;
		transition: background-color 150ms ease;
	}
	.pill:not(:disabled):hover,
	.pill:focus-visible {
		background: color-mix(in oklch, var(--foreground) 5%, transparent);
	}
	.pill:disabled {
		cursor: default;
	}
	.face {
		display: grid;
		flex: none;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 9999px;
		object-fit: cover;
		box-shadow: 0 0 0 1px color-mix(in oklch, var(--foreground) 8%, transparent);
	}
	/* The people who worked on an ownerless order, overlapped like a hand of cards. */
	.stack {
		display: inline-flex;
		flex: none;
		align-items: center;
	}
	.stack .face {
		width: 26px;
		height: 26px;
		box-shadow: 0 0 0 2px var(--card);
	}
	.stack .face + .face,
	.stack .fb + .fb {
		margin-inline-start: -9px;
	}
	.fb {
		display: grid;
		flex: none;
		border-radius: 9999px;
		cursor: pointer;
		transition: transform 200ms cubic-bezier(0.34, 1.36, 0.64, 1);
	}
	.fb:hover,
	.fb:focus-visible {
		z-index: 1;
		transform: translateY(-2px) scale(1.08);
	}
	.face.branch {
		background: color-mix(in oklch, var(--muted-foreground) 22%, var(--card));
		color: color-mix(in oklch, var(--foreground) 70%, transparent);
		font-size: 13px;
		font-weight: 700;
	}
	.face.add {
		border: 1.25px dashed color-mix(in oklch, var(--muted-foreground) 80%, transparent);
		color: var(--muted-foreground);
		font-size: 15px;
		box-shadow: none;
	}
	.txt {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.txt b {
		font-weight: 700;
	}
	.muted {
		color: var(--muted-foreground);
		font-weight: 500;
	}
	.pill :global(.chev) {
		width: 14px;
		height: 14px;
		flex: none;
		color: var(--muted-foreground);
	}
	.mine {
		height: 30px;
		flex: none;
		padding: 0 13px;
		border-radius: 9999px;
		font-size: 12.5px;
		font-weight: 700;
	}
</style>
