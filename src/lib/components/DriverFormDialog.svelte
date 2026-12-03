<script lang="ts">
	// Add / edit / retire one local driver. The one form for it — packing, the
	// edit panel, «تحويل لمندوب محلي» and حسابات المندوبين all open this, so a
	// driver can be added or corrected from wherever the operator happens to be
	// when they find out they need to.
	import {
		Dialog,
		DialogContent,
		DialogHeader,
		DialogTitle,
		DialogFooter
	} from '$lib/components/ui/dialog';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Trash2 } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { api, type LocalDriver } from '$lib/api';
	import { haptic } from '$lib/utils/haptic';

	type Props = {
		open: boolean;
		/** null ⇒ adding a new driver. */
		driver: LocalDriver | null;
		/** Label of the add button — a picker says it also selects. */
		addLabel?: string;
		onSaved: (d: LocalDriver) => void;
		onRetired?: (id: string) => void;
	};
	let { open = $bindable(), driver, addLabel = 'إضافة', onSaved, onRetired }: Props = $props();

	let name = $state('');
	let phone = $state('');
	let saving = $state(false);
	let retiring = $state(false);
	// Retiring takes two taps: the first says what it does and where to undo it.
	let confirmRetire = $state(false);

	// Seed the fields each time the dialog opens, for whichever driver it is.
	let seededFor = $state<string | null>(null);
	$effect(() => {
		if (!open) {
			seededFor = null;
			return;
		}
		const key = driver?.id ?? '__new__';
		if (seededFor === key) return;
		seededFor = key;
		name = driver?.name ?? '';
		phone = driver?.phone ?? '';
		confirmRetire = false;
	});

	// The server refuses too; this says why before the operator tries.
	const heldCash = $derived(driver?.outstanding ?? 0);
	const busy = $derived(saving || retiring);

	async function save(e?: Event) {
		e?.preventDefault();
		const n = name.trim();
		if (!n || busy) return;
		saving = true;
		try {
			const res = driver
				? await api.updateLocalDriver(driver.id, n, phone.trim())
				: await api.createLocalDriver(n, phone.trim());
			if (res.success && res.data) {
				haptic(12);
				toast.success(driver ? 'تم حفظ المندوب' : `أُضيف ${res.data.name}`);
				onSaved(res.data);
				open = false;
			} else {
				toast.error(res.error ?? 'فشل حفظ المندوب');
			}
		} catch (err) {
			toast.error((err as Error).message);
		} finally {
			saving = false;
		}
	}

	async function retire() {
		if (!driver || busy) return;
		if (!confirmRetire) {
			confirmRetire = true;
			haptic(8);
			return;
		}
		retiring = true;
		try {
			const res = await api.deleteLocalDriver(driver.id);
			if (res.success) {
				haptic([10, 20]);
				toast.success(`حُذف ${driver.name} من القائمة`);
				onRetired?.(driver.id);
				open = false;
			} else {
				toast.error(res.error ?? 'فشل حذف المندوب');
			}
		} catch (err) {
			toast.error((err as Error).message);
		} finally {
			retiring = false;
		}
	}
</script>

<Dialog bind:open>
	<DialogContent class="max-w-sm gap-4">
		<DialogHeader>
			<DialogTitle class="text-center text-lg font-bold">{driver ? 'تعديل المندوب' : 'مندوب جديد'}</DialogTitle>
		</DialogHeader>
		<form class="space-y-3" onsubmit={save}>
			<div class="space-y-1">
				<label for="driver-form-name" class="text-muted-foreground text-xs font-semibold">الاسم</label>
				<Input id="driver-form-name" bind:value={name} placeholder="اسم المندوب" class="h-12 text-base" autofocus />
			</div>
			<div class="space-y-1">
				<label for="driver-form-phone" class="text-muted-foreground text-xs font-semibold">الهاتف (اختياري)</label>
				<Input
					id="driver-form-phone"
					bind:value={phone}
					inputmode="numeric"
					placeholder="07XXXXXXXXX"
					class="h-12 text-base tabular-nums"
					dir="ltr"
				/>
				<p class="text-muted-foreground/70 text-[10px]">أي صيغة تُحوَّل تلقائياً — ‎+964‎ أو ‎00964‎ تصبح ‎07…‎</p>
				{#if driver}
					<p class="text-muted-foreground/70 text-[10px]">
						يُحدَّث الاسم والرقم على طلباته الحالية أيضاً — صفحة التتبع ورسائل الواتساب.
					</p>
				{/if}
			</div>
			<!-- Enter submits; the visible buttons are in the footer. -->
			<button type="submit" class="hidden" aria-hidden="true" tabindex="-1"></button>
		</form>
		<DialogFooter class="flex-col gap-2 sm:flex-col">
			<div class="grid grid-cols-2 gap-2">
				<Button variant="outline" class="h-12 font-bold" onclick={() => (open = false)} disabled={busy}>إلغاء</Button>
				<Button
					class="h-12 bg-emerald-600 font-bold text-white hover:bg-emerald-700"
					disabled={busy || !name.trim()}
					onclick={() => void save()}
				>
					{saving ? '…' : driver ? 'حفظ' : addLabel}
				</Button>
			</div>
			{#if driver}
				{#if heldCash > 0}
					<p class="rounded-xl bg-amber-500/10 px-3 py-2 text-center text-[11px] font-bold text-amber-700 dark:text-amber-400">
						بذمته {heldCash.toLocaleString('en-US')} د.ع — سوِّ حسابه أولاً لحذفه
					</p>
				{:else}
					{#if confirmRetire}
						<p class="text-muted-foreground text-center text-[11px]">
							سيختفي من قوائم الاختيار، وتبقى طلباته السابقة باسمه. يمكن إعادته من «حسابات المندوبين».
						</p>
					{/if}
					<Button
						variant="ghost"
						class="h-11 w-full gap-2 font-bold text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400"
						disabled={busy}
						onclick={() => void retire()}
					>
						<Trash2 class="size-4" />
						{retiring ? 'جاري الحذف…' : confirmRetire ? 'تأكيد الحذف' : 'حذف المندوب'}
					</Button>
				{/if}
			{/if}
		</DialogFooter>
	</DialogContent>
</Dialog>
