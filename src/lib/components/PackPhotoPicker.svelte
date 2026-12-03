<script lang="ts">
	import { uiSound } from '$lib/utils/uiSound.svelte';
	/**
	 * Pack photo picker — camera first, gallery second, and a preview to confirm
	 * before anything is uploaded.
	 *
	 * Two inputs because one cannot do both: `capture` opens the camera directly
	 * (the common case, at the bench), and without it most phones go straight to
	 * the gallery (a photo taken earlier, attached back at the office).
	 *
	 * On a PC — most packers, and many have no webcam — the main button shows a
	 * QR code instead. Any phone scans it and uploads without signing in (see
	 * backend routes/packPhotoLink.js); this polls until the photo lands and
	 * hands it over through onRemote.
	 */
	import { Button } from '$lib/components/ui/button';
	import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '$lib/components/ui/dialog';
	import { Camera, Image as ImageIcon, RefreshCw, Smartphone } from '@lucide/svelte';
	import QRCode from 'qrcode';
	import { api } from '$lib/api';
	import { toast } from 'svelte-sonner';
	import { shrinkPhoto } from '$lib/utils/packPhoto';
	import { haptic } from '$lib/utils/haptic';
	import { cn } from '$lib/utils';

	type Props = {
		/** The order — needed for the phone link. */
		orderId: string;
		/** A photo arrived from the phone link; the parent reloads what it shows. */
		onRemote?: (packPhotoAt: string) => void;
		/** Upload the confirmed photo. Throw to keep the preview open. */
		upload: (photo: Blob) => Promise<void>;
		/** An existing photo — the camera button reads "إعادة" / "استبدال". */
		hasPhoto?: boolean;
		disabled?: boolean;
		size?: 'lg' | 'sm';
		/** Called after a successful upload with the blob that went up. */
		onUploaded?: (photo: Blob) => void;
		/** On a PC, show the QR straight away in place of the buttons — the
		 *  packing screen's photo step, where it is the whole point. */
		inlineQr?: boolean;
	};
	let { orderId, onRemote, upload, hasPhoto = false, disabled = false, size = 'lg', onUploaded, inlineQr = false }: Props = $props();

	// A PC: a mouse and no touch screen. Decided once — a tablet with a keyboard
	// that reports otherwise still has the file button.
	const desktop =
		typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

	let qrOpen = $state(false);
	// The QR is live: either its dialog is open, or it is drawn inline.
	let qrLive = $state(false);
	let qrSvg = $state('');
	let qrError = $state('');
	let qrLoading = $state(false);
	let pollTimer: ReturnType<typeof setInterval> | null = null;

	function stopPolling() {
		if (pollTimer) clearInterval(pollTimer);
		pollTimer = null;
	}

	async function openQr(inline = false) {
		if (!inline) qrOpen = true;
		qrLive = true;
		qrSvg = '';
		qrError = '';
		qrLoading = true;
		try {
			const before = (await api.packPhotoState(orderId)).data?.packPhotoAt ?? null;
			const url = await api.packPhotoLink(orderId);
			qrSvg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
			stopPolling();
			pollTimer = setInterval(async () => {
				if (!qrLive) return stopPolling();
				try {
					const at = (await api.packPhotoState(orderId)).data?.packPhotoAt ?? null;
					if (at && at !== before) {
						stopPolling();
						qrOpen = false;
						qrLive = false;
						haptic([15, 30]);
						uiSound.cue('shutter');
						toast.success('وصلت الصورة من التلفون');
						onRemote?.(at);
					}
				} catch {
					/* a missed poll is retried on the next tick */
				}
			}, 2000);
		} catch (err) {
			qrError = (err as Error).message || 'تعذر إنشاء الرمز';
		} finally {
			qrLoading = false;
		}
	}

	$effect(() => () => {
		qrLive = false;
		stopPolling();
	});

	const showInline = $derived(desktop && inlineQr);
	$effect(() => {
		if (showInline && orderId) void openQr(true);
	});

	let cameraInput = $state<HTMLInputElement | null>(null);
	let galleryInput = $state<HTMLInputElement | null>(null);
	let pending = $state<Blob | null>(null);
	let pendingUrl = $state<string | null>(null);
	let preparing = $state(false);
	let uploading = $state(false);
	let previewOpen = $state(false);

	function clearPending() {
		if (pendingUrl) URL.revokeObjectURL(pendingUrl);
		pending = null;
		pendingUrl = null;
	}

	async function onPicked(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		preparing = true;
		try {
			clearPending();
			pending = await shrinkPhoto(file);
			uiSound.cue('shutter');
			pendingUrl = URL.createObjectURL(pending);
			previewOpen = true;
		} finally {
			preparing = false;
		}
	}

	async function confirm() {
		if (!pending) return;
		uploading = true;
		try {
			await upload(pending);
			haptic([15, 30]);
			onUploaded?.(pending);
			previewOpen = false;
			clearPending();
		} catch (err) {
			toast.error((err as Error).message || 'فشل رفع الصورة');
		} finally {
			uploading = false;
		}
	}

	const busy = $derived(disabled || preparing || uploading);
	const kb = $derived(pending ? Math.round(pending.size / 1024) : 0);
</script>

<input bind:this={cameraInput} type="file" accept="image/*" capture="environment" class="hidden" onchange={onPicked} />
<input bind:this={galleryInput} type="file" accept="image/*" class="hidden" onchange={onPicked} />

{#if showInline}
	<div class="flex w-full flex-col items-center gap-3">
		<p class="text-2xl font-black lg:text-3xl">📱 افتح كامرة التلفون</p>
		<p class="text-muted-foreground -mt-1 text-base">ووجّهها على الرمز — بدون تسجيل دخول</p>
		{#if qrLoading}
			<div class="bg-muted size-64 animate-pulse rounded-3xl"></div>
		{:else if qrError}
			<p class="text-destructive text-sm font-semibold">{qrError}</p>
			<Button variant="outline" onclick={() => openQr(true)}>جرّب مرة ثانية</Button>
		{:else if qrSvg}
			<div class="size-64 rounded-3xl border-4 border-emerald-500 bg-white p-3 shadow-lg [&>svg]:h-full [&>svg]:w-full">
				{@html qrSvg}
			</div>
		{/if}
		<p class="text-muted-foreground flex items-center gap-1.5 text-sm">
			<span class="size-2 animate-pulse rounded-full bg-emerald-500"></span>
			ننتظر الصورة… تطلع هنا وحدها
		</p>
		<Button
			variant="ghost"
			class="text-muted-foreground h-9 gap-1 text-xs"
			disabled={busy}
			onclick={() => galleryInput?.click()}
		>
			<ImageIcon class="size-4" /> أو اختار صورة من الجهاز
		</Button>
	</div>
{:else}
<div class="flex shrink-0 items-center gap-1.5">
	{#if desktop}
		<Button
			variant={hasPhoto ? 'outline' : 'default'}
			class={cn('gap-1.5 font-bold', size === 'lg' ? 'h-12 px-4' : 'h-7 px-2 text-xs')}
			disabled={busy}
			onclick={() => openQr()}
		>
			<Smartphone class={size === 'lg' ? 'size-5' : 'size-3'} />
			{hasPhoto ? 'إعادة بالتلفون' : 'صوّر بالتلفون'}
		</Button>
		<Button
			variant="outline"
			class={cn('gap-1', size === 'lg' ? 'h-12 px-3' : 'h-7 px-2 text-xs')}
			disabled={busy}
			onclick={() => galleryInput?.click()}
			title="من الجهاز"
		>
			<ImageIcon class={size === 'lg' ? 'size-5' : 'size-3'} />
			{#if size === 'sm'}من الجهاز{/if}
		</Button>
	{:else}
		<Button
			variant={hasPhoto ? 'outline' : 'default'}
			class={cn('gap-1.5 font-bold', size === 'lg' ? 'h-12 px-4' : 'h-7 px-2 text-xs')}
			disabled={busy}
			onclick={() => cameraInput?.click()}
		>
			{#if preparing}
				…
			{:else if hasPhoto}
				<RefreshCw class={size === 'lg' ? 'size-4' : 'size-3'} /> {size === 'lg' ? 'إعادة' : 'استبدال'}
			{:else}
				<Camera class={size === 'lg' ? 'size-5' : 'size-3'} /> {size === 'lg' ? 'تصوير' : 'إرفاق صورة'}
			{/if}
		</Button>
		<Button
			variant="outline"
			class={cn('gap-1', size === 'lg' ? 'h-12 px-3' : 'h-7 px-2 text-xs')}
			disabled={busy}
			onclick={() => galleryInput?.click()}
			aria-label="من الاستوديو"
		>
			<ImageIcon class={size === 'lg' ? 'size-5' : 'size-3'} />
			{#if size === 'sm'}الاستوديو{/if}
		</Button>
	{/if}
</div>
{/if}

<Dialog bind:open={qrOpen} onOpenChange={(v) => { if (!v) { qrLive = false; stopPolling(); } }}>
	<DialogContent class="max-w-sm">
		<DialogHeader>
			<DialogTitle>صوّر الطلب بالتلفون</DialogTitle>
		</DialogHeader>
		<div class="flex flex-col items-center gap-3 text-center">
			{#if qrLoading}
				<div class="bg-muted size-60 animate-pulse rounded-2xl"></div>
			{:else if qrError}
				<p class="text-destructive text-sm font-semibold">{qrError}</p>
			{:else if qrSvg}
				<div class="size-60 rounded-2xl bg-white p-3 [&>svg]:h-full [&>svg]:w-full">{@html qrSvg}</div>
			{/if}
			<ol class="text-muted-foreground space-y-1 text-right text-sm">
				<li>١. افتح كامرة التلفون ووجّهها على الرمز</li>
				<li>٢. افتح الرابط وصوّر الطلب — بدون تسجيل دخول</li>
				<li>٣. الصورة تطلع هنا وحدها</li>
			</ol>
			<p class="text-muted-foreground flex items-center gap-1.5 text-xs">
				<span class="size-2 animate-pulse rounded-full bg-emerald-500"></span>
				ننتظر الصورة… الرابط لمرة وحدة ويشتغل ٥ ساعات
			</p>
		</div>
	</DialogContent>
</Dialog>

<Dialog bind:open={previewOpen} onOpenChange={(v) => { if (!v && !uploading) clearPending(); }}>
	<DialogContent class="max-w-md">
		<DialogHeader>
			<DialogTitle>صورة التجهيز</DialogTitle>
		</DialogHeader>
		{#if pendingUrl}
			<img src={pendingUrl} alt="معاينة" class="max-h-[60vh] w-full rounded-xl object-contain" />
			<p class="text-muted-foreground text-center text-xs">هاي الصورة توصل للموزع · {kb} KB</p>
		{/if}
		<DialogFooter class="flex-row gap-2">
			<Button variant="outline" class="h-12 flex-1" disabled={uploading} onclick={() => { previewOpen = false; clearPending(); }}>
				إلغاء
			</Button>
			<Button class="h-12 flex-1 bg-emerald-600 font-bold text-white hover:bg-emerald-700" disabled={uploading} onclick={confirm}>
				{uploading ? '…' : 'دز الصورة'}
			</Button>
		</DialogFooter>
	</DialogContent>
</Dialog>
