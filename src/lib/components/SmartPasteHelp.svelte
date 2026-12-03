<script lang="ts" module>
	export type HelpReason = 'blocked' | 'empty' | 'nothing' | null;
</script>

<script lang="ts">
	import { ArrowDown, ClipboardPaste, Copy, MessageCircle, Sparkles, CheckCircle2, AlertTriangle } from '@lucide/svelte';
	import { Dialog, DialogContent, DialogTitle } from '$lib/components/ui/dialog';
	import { cn } from '$lib/utils';

	/*
	 * How smart paste works, drawn rather than written: the three steps, then a
	 * customer's message with each part coloured the same as the field it lands
	 * in. Opens by itself whenever a smart paste could not do its job — the
	 * clipboard was blocked or empty, or nothing in it was recognised — and
	 * carries a paste box, so the operator can finish right here instead of
	 * starting over.
	 */
	type Props = {
		open: boolean;
		reason: HelpReason;
		/** Returns whether anything was filled */
		onFill: (text: string) => Promise<boolean>;
	};
	let { open = $bindable(), reason = $bindable(), onFill }: Props = $props();

	let text = $state('');
	let busy = $state(false);

	const REASONS: Record<Exclude<HelpReason, null>, string> = {
		blocked: 'المتصفح لم يسمح بقراءة الحافظة. الصق الرسالة في المربع أدناه.',
		empty: 'الحافظة فارغة — انسخ رسالة الزبون أولاً.',
		nothing: 'لم أجد في النص رقم هاتف أو محافظة. تأكد أنك نسخت رسالة الزبون كاملة.'
	};

	// The sample message, split into the parts the parser picks out
	const SAMPLE: { text: string; tone?: keyof typeof TONES }[] = [
		{ text: 'علي حسين', tone: 'name' },
		{ text: ' ' },
		{ text: '07701234567', tone: 'phone' },
		{ text: '\n' },
		{ text: 'بغداد', tone: 'city' },
		{ text: ' ' },
		{ text: 'المنصور', tone: 'region' },
		{ text: ' ' },
		{ text: 'قرب جامع الرحمن', tone: 'address' }
	];
	const TONES = {
		phone: { label: 'الهاتف', cls: 'bg-sky-500/15 text-sky-700 ring-sky-500/30 dark:text-sky-300' },
		name: { label: 'الاسم', cls: 'bg-violet-500/15 text-violet-700 ring-violet-500/30 dark:text-violet-300' },
		city: { label: 'المحافظة', cls: 'bg-emerald-500/15 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300' },
		region: { label: 'المنطقة', cls: 'bg-amber-500/15 text-amber-800 ring-amber-500/30 dark:text-amber-300' },
		address: { label: 'العنوان', cls: 'bg-rose-500/15 text-rose-700 ring-rose-500/30 dark:text-rose-300' }
	};
	const FIELDS = SAMPLE.filter((p) => p.tone) as { text: string; tone: keyof typeof TONES }[];

	const STEPS = [
		{ icon: MessageCircle, title: 'افتح رسالة الزبون', body: 'في واتساب، اضغط مطولاً على الرسالة' },
		{ icon: Copy, title: 'انسخها', body: 'اختر «نسخ» من القائمة' },
		{ icon: ClipboardPaste, title: 'الصقها هنا', body: 'زر «لصق ذكي»، أو الصق في مربع البحث' }
	];

	async function fill() {
		if (!text.trim() || busy) return;
		busy = true;
		try {
			if (await onFill(text)) {
				text = '';
				open = false;
			} else {
				reason = 'nothing';
			}
		} finally {
			busy = false;
		}
	}
</script>

<Dialog bind:open>
	<DialogContent class="max-h-[92dvh] gap-0 overflow-y-auto rounded-3xl p-0 sm:max-w-md" dir="rtl">
		<div class="space-y-4 p-5">
			<div class="flex items-center gap-2.5">
				<span class="flex size-9 items-center justify-center rounded-xl bg-primary/15 text-primary">
					<Sparkles class="size-5" />
				</span>
				<div>
					<DialogTitle class="text-base font-extrabold">لصق ذكي</DialogTitle>
					<p class="text-xs text-muted-foreground">املأ الطلب من رسالة الزبون بضغطة</p>
				</div>
			</div>

			{#if reason}
				<div class="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[13px] leading-5 text-amber-800 dark:text-amber-300">
					<AlertTriangle class="mt-0.5 size-4 shrink-0" />
					<p>{REASONS[reason]}</p>
				</div>
			{/if}

			<!-- ① ② ③ -->
			<ol class="grid grid-cols-3 gap-2">
				{#each STEPS as s, i (s.title)}
					<li class="relative flex flex-col items-center gap-1.5 rounded-2xl bg-muted/60 px-2 py-3 text-center">
						<span class="absolute top-1.5 right-2 text-[10px] font-black text-muted-foreground">{i + 1}</span>
						<span class="flex size-9 items-center justify-center rounded-full bg-background text-primary shadow-sm">
							<s.icon class="size-4.5" />
						</span>
						<span class="text-xs font-extrabold">{s.title}</span>
						<span class="text-[10.5px] leading-4 text-muted-foreground">{s.body}</span>
					</li>
				{/each}
			</ol>

			<!-- The message, coloured by where each part goes -->
			<div class="space-y-2 rounded-2xl border border-border/60 bg-[#e7f7dc]/60 p-3 dark:bg-emerald-950/30">
				<p class="text-[11px] font-bold text-muted-foreground">رسالة الزبون في واتساب:</p>
				<p class="max-w-[90%] rounded-2xl rounded-tr-sm bg-white px-3 py-2 text-[14px] leading-7 whitespace-pre-line shadow-sm dark:bg-card">
					{#each SAMPLE as part, i (i)}
						{#if part.tone}
							<span class={cn('rounded-md px-1 py-0.5 ring-1 ring-inset', TONES[part.tone].cls)}>{part.text}</span>
						{:else}{part.text}{/if}
					{/each}
				</p>
				<div class="flex justify-center text-muted-foreground"><ArrowDown class="size-4" /></div>
				<div class="grid grid-cols-2 gap-1.5">
					{#each FIELDS as f (f.tone)}
						<div class={cn('flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs ring-1 ring-inset', TONES[f.tone].cls, f.tone === 'address' && 'col-span-2')}>
							<span class="font-bold">{TONES[f.tone].label}</span>
							<span class="truncate font-semibold" dir={f.tone === 'phone' ? 'ltr' : undefined}>{f.text}</span>
						</div>
					{/each}
				</div>
			</div>

			<ul class="space-y-1 text-[12px] leading-5 text-muted-foreground">
				<li class="flex gap-1.5"><CheckCircle2 class="mt-0.5 size-3.5 shrink-0 text-primary" /> يجب أن تحتوي الرسالة على رقم هاتف</li>
				<li class="flex gap-1.5"><CheckCircle2 class="mt-0.5 size-3.5 shrink-0 text-primary" /> المحافظة والمنطقة تُكتب بالاسم، بأي إملاء</li>
				<li class="flex gap-1.5"><CheckCircle2 class="mt-0.5 size-3.5 shrink-0 text-primary" /> يفهم أيضاً: «الاسم: … الرقم: … العنوان: …»</li>
				<li class="flex gap-1.5"><CheckCircle2 class="mt-0.5 size-3.5 shrink-0 text-primary" /> راجع الحقول دائماً قبل الحفظ</li>
			</ul>

			<!-- Finish here: long-press paste works in a text box even where the
			     clipboard button is blocked -->
			<div class="space-y-2">
				<label for="smart-paste-text" class="text-xs font-bold">أو الصق الرسالة هنا:</label>
				<textarea
					id="smart-paste-text"
					bind:value={text}
					rows="3"
					placeholder="اضغط مطولاً ← لصق"
					class="w-full resize-none rounded-xl border border-input bg-background px-3 py-2 text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
				></textarea>
				<button
					type="button"
					disabled={!text.trim() || busy}
					onclick={fill}
					class="apple-press flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-primary-foreground disabled:opacity-50"
				>
					<Sparkles class="size-4" /> املأ الحقول
				</button>
			</div>
		</div>
	</DialogContent>
</Dialog>
