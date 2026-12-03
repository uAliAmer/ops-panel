<script lang="ts">
	// Shown at the top of the edit panel's items when the order already has an
	// ERP invoice: editing those lines now rewrites the invoice too (PATCH /:id →
	// replaceLines), which nobody would guess — until 2026-10-12 the lines could
	// not be touched at all once an invoice existed. One looping drawing tells
	// it: a line removed from the order, the invoice walked back, its line
	// dropped and its total redone, then settled again. Below it, the three
	// cases that refuse the whole save.
	//
	// Counted through utils/hint like HintPopover: a few appearances, then it
	// stops on its own; «لا تظهرها مجدداً» ends it at once.
	import { Check, FileText, Package, X } from '@lucide/svelte';
	import { consumeHint, hintAvailable, retireHint } from '$lib/utils/hint';
	import { haptic } from '$lib/utils/haptic';

	const KEY = 'edit-invoice-lines';

	// One appearance per panel open — the panel mounts this per order.
	const available = hintAvailable(KEY);
	if (available) consumeHint(KEY);
	let shown = $state(available);

	function gotIt() {
		haptic(8);
		shown = false;
	}
	function never() {
		haptic(12);
		retireHint(KEY);
		shown = false;
	}
</script>

{#if shown}
	<div
		class="hint rounded-xl border border-sky-500/30 bg-sky-500/[0.06] p-3"
		role="note"
		aria-label="تعديل المنتجات يعدّل فاتورة الـERP"
	>
		<div class="mb-2.5 flex items-start justify-between gap-2">
			<div>
				<p class="text-[13px] font-extrabold">الفاتورة تتعدّل مع المنتجات</p>
				<p class="text-muted-foreground mt-0.5 text-[11px] leading-relaxed font-semibold">
					غيّر الأصناف واحفظ — يُفكّ ترحيل فاتورة الـERP، تُعدَّل أسطرها، ثم تُرحَّل من جديد.
				</p>
			</div>
			<button
				type="button"
				class="text-muted-foreground hover:bg-muted grid size-7 shrink-0 place-items-center rounded-lg"
				aria-label="إخفاء الشرح"
				onclick={gotIt}
			>
				<X class="size-3.5" />
			</button>
		</div>

		<!-- The drawing. Fixed 288×150 box so every keyframe can use plain px. -->
		<div class="stage bg-background/70 mx-auto rounded-lg" aria-hidden="true">
			<div class="pic">
				<div class="cards">
					<!-- the order (right, RTL) -->
					<div class="card order">
						<div class="ttl"><Package class="size-3" /> الطلب</div>
						<div class="row keep">
							<span class="th"></span><span class="ln" style="width: 46px"></span>
							<span class="q">×1</span>
						</div>
						<div class="row gone">
							<span class="th"></span><span class="ln" style="width: 38px"></span>
							<span class="x"><X class="size-2.5" strokeWidth={3} /></span>
						</div>
						<span class="cur">
							<span class="ring"></span>
							<svg class="arrow" width="14" height="14" viewBox="0 0 16 16"
								><path d="M2 1l11 7.2-4.6.9 2.6 5.1-2 1-2.6-5.1L2.9 13.2z" /></svg
							>
						</span>
					</div>

					<!-- the save travelling to the ERP -->
					<div class="wire"><span class="dot"></span></div>

					<!-- the invoice (left) -->
					<div class="card inv">
						<div class="ttl">
							<FileText class="size-3" /> فاتورة ERP
						</div>
						<div class="row keep">
							<span class="ln" style="width: 40px"></span><span class="amt">10,250</span>
						</div>
						<div class="row gone2">
							<span class="ln" style="width: 32px"></span><span class="amt">16,500</span>
						</div>
						<div class="tot">
							<span class="roll">
								<span class="old">26,750</span>
								<span class="new">10,250</span>
							</span>
							<span class="pill">
								<span class="p ok1"><Check class="size-2.5" strokeWidth={3} /> مرحّلة</span>
								<span class="p draft">قيد التعديل</span>
								<span class="p ok2"><Check class="size-2.5" strokeWidth={3} /> مرحّلة</span>
							</span>
						</div>
					</div>
				</div>

				<!-- what the server does, in order -->
				<ol class="steps">
					<li class="s1">فك الترحيل</li>
					<li class="sep"></li>
					<li class="s2">تعديل الأسطر</li>
					<li class="sep"></li>
					<li class="s3">ترحيل من جديد</li>
				</ol>
			</div>
		</div>

		<div class="mt-2.5 rounded-lg bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed font-semibold text-amber-800 dark:text-amber-300">
			لا يُحفظ شيء إذا كانت الفاتورة <b>مدفوعة</b> أو <b>ملغاة</b>، أو فيها منتج
			<b>بلا رمز SKU</b> — يبقى الطلب والفاتورة متطابقين.
		</div>

		<div class="mt-2.5 flex items-center justify-between gap-2">
			<button
				type="button"
				class="text-muted-foreground hover:text-foreground text-[11px] font-bold"
				onclick={never}
			>
				لا تظهرها مجدداً
			</button>
			<button
				type="button"
				class="apple-press bg-sky-600 hover:bg-sky-700 h-8 rounded-lg px-4 text-xs font-bold text-white"
				onclick={gotIt}
			>
				فهمت
			</button>
		</div>
	</div>
{/if}

<style>
	.hint {
		container-type: inline-size;
		animation: hint-in 0.45s cubic-bezier(0.23, 1, 0.32, 1) both;
		--sky: oklch(0.64 0.15 235);
		--ok: oklch(0.66 0.15 155);
		--warn: oklch(0.75 0.15 70);
		--gone: oklch(0.64 0.2 20);
		--ln: color-mix(in oklab, var(--foreground) 16%, transparent);
	}

	/* ---- the drawing, a fixed box so the keyframes can speak px ---- */
	.stage {
		width: 288px;
		max-width: 100%;
		padding: 10px 8px 8px;
		box-sizing: border-box;
		overflow: hidden;
	}
	/* A phone leaves the box less than its 288px: shrink the drawing whole
	   (zoom keeps every keyframe's px in proportion) rather than clip it. */
	@container (max-width: 287px) {
		.stage {
			zoom: 0.9;
		}
	}
	@container (max-width: 258px) {
		.stage {
			zoom: 0.8;
		}
	}
	.pic {
		width: 272px;
		margin-inline: auto;
	}
	/* Fixed height: a collapsing row must not shift everything under it. */
	.cards {
		display: flex;
		align-items: flex-start;
		height: 106px;
	}
	.card {
		position: relative;
		width: 112px;
		flex: none;
		padding: 6px 6px 7px;
		box-sizing: border-box;
		border: 1.5px solid var(--border);
		border-radius: 9px;
		background: var(--card);
	}
	.ttl {
		display: flex;
		align-items: center;
		gap: 4px;
		margin-bottom: 5px;
		color: var(--muted-foreground);
		font-size: 10px;
		font-weight: 800;
	}
	.row {
		position: relative;
		display: flex;
		align-items: center;
		gap: 5px;
		height: 18px;
		margin-bottom: 4px;
		padding-inline: 4px;
		box-sizing: border-box;
		border-radius: 5px;
		background: var(--muted);
		overflow: hidden;
	}
	.th {
		flex: none;
		width: 10px;
		height: 10px;
		border-radius: 3px;
		background: var(--ln);
	}
	.ln {
		height: 4px;
		border-radius: 2px;
		background: var(--ln);
	}
	.q,
	.amt {
		margin-inline-start: auto;
		color: var(--muted-foreground);
		font-size: 9px;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
	}
	.x {
		display: grid;
		place-items: center;
		margin-inline-start: auto;
		width: 12px;
		height: 12px;
		border-radius: 4px;
		background: color-mix(in oklab, var(--gone) 18%, transparent);
		color: var(--gone);
	}
	.tot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-top: 6px;
		padding-top: 5px;
		border-top: 1px dashed var(--border);
	}
	.roll {
		position: relative;
		display: block;
		width: 40px;
		height: 13px;
		overflow: hidden;
		font-size: 10px;
		font-weight: 900;
		font-variant-numeric: tabular-nums;
	}
	.roll span {
		position: absolute;
		inset: 0;
	}
	.pill {
		position: relative;
		display: block;
		width: 56px;
		height: 15px;
	}
	.p {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 2px;
		border-radius: 999px;
		font-size: 8.5px;
		font-weight: 800;
		white-space: nowrap;
	}
	.ok1,
	.ok2 {
		background: color-mix(in oklab, var(--ok) 18%, transparent);
		color: var(--ok);
	}
	.draft {
		background: color-mix(in oklab, var(--warn) 22%, transparent);
		color: color-mix(in oklab, var(--warn) 70%, var(--foreground));
		opacity: 0;
	}
	.ok2 {
		opacity: 0;
	}

	.wire {
		position: relative;
		flex: 1;
		height: 2px;
		margin-top: 40px;
		background: repeating-linear-gradient(
			to left,
			var(--border) 0 4px,
			transparent 4px 7px
		);
	}
	.dot {
		position: absolute;
		top: -3px;
		right: -2px;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--sky);
		box-shadow: 0 0 0 3px color-mix(in oklab, var(--sky) 25%, transparent);
		opacity: 0;
	}

	.cur {
		position: absolute;
		top: 0;
		left: 0;
		width: 14px;
		height: 14px;
		opacity: 0;
		pointer-events: none;
	}
	.arrow {
		display: block;
		transform-origin: 2px 1px;
		fill: var(--foreground);
		stroke: var(--background);
		stroke-width: 1.2;
		stroke-linejoin: round;
	}
	.ring {
		position: absolute;
		top: -8px;
		left: -7px;
		width: 18px;
		height: 18px;
		border-radius: 50%;
		background: var(--gone);
		opacity: 0;
	}

	.steps {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 4px;
		margin: 10px 0 0;
		padding: 0;
		list-style: none;
	}
	.steps li:not(.sep) {
		padding: 3px 7px;
		border: 1px solid var(--border);
		border-radius: 999px;
		color: var(--muted-foreground);
		font-size: 9.5px;
		font-weight: 800;
		white-space: nowrap;
	}
	.sep {
		width: 8px;
		height: 1.5px;
		border-radius: 1px;
		background: var(--border);
	}

	/* ---- one 7s clock; every part keys off it ----
	   0–8    at rest: two lines each side, invoice مرحّلة
	   8–22   cursor removes the order's second line
	   22–32  the save travels to the ERP
	   32–44  فك الترحيل   — the invoice turns قيد التعديل
	   44–58  تعديل الأسطر — its line drops, the total rolls
	   58–70  ترحيل من جديد — مرحّلة again
	   70–90  hold; 90–100 fade, reset unseen */
	.pic,
	.pic * {
		animation-duration: 7s;
		animation-iteration-count: infinite;
		animation-timing-function: ease-in-out;
	}
	.pic {
		animation-name: fade;
	}
	.cur {
		animation-name: move;
	}
	.arrow {
		animation-name: press;
	}
	.ring {
		animation-name: ring;
	}
	.order .gone {
		animation-name: drop-order;
	}
	.order {
		animation-name: glow-order;
	}
	.dot {
		animation-name: travel;
	}
	.inv {
		animation-name: glow-inv;
	}
	.inv .gone2 {
		animation-name: drop-inv;
	}
	.old {
		animation-name: roll-out;
	}
	.new {
		animation-name: roll-in;
	}
	.ok1 {
		animation-name: ok1;
	}
	.draft {
		animation-name: draft;
	}
	.ok2 {
		animation-name: ok2;
	}
	.s1 {
		animation-name: step1;
	}
	.s2 {
		animation-name: step2;
	}
	.s3 {
		animation-name: step3;
	}

	@keyframes fade {
		0%,
		92% {
			opacity: 1;
		}
		97% {
			opacity: 0;
		}
		100% {
			opacity: 1;
		}
	}
	/* The ✕ sits at the card's inline end (left, RTL): about (12, 47). */
	@keyframes move {
		0% {
			transform: translate(70px, 92px);
			opacity: 0;
		}
		4% {
			transform: translate(70px, 92px);
			opacity: 1;
		}
		12%,
		17% {
			transform: translate(10px, 54px);
			opacity: 1;
		}
		24%,
		100% {
			transform: translate(30px, 92px);
			opacity: 0;
		}
	}
	@keyframes press {
		0%,
		12%,
		16%,
		100% {
			transform: none;
		}
		14% {
			transform: scale(0.8);
		}
	}
	@keyframes ring {
		0%,
		13%,
		21%,
		100% {
			transform: scale(0.2);
			opacity: 0;
		}
		14% {
			transform: scale(0.3);
			opacity: 0.45;
		}
		20% {
			transform: scale(1);
			opacity: 0;
		}
	}
	@keyframes drop-order {
		0%,
		14% {
			height: 18px;
			margin-bottom: 4px;
			opacity: 1;
			background: var(--muted);
		}
		16% {
			background: color-mix(in oklab, var(--gone) 22%, transparent);
			opacity: 1;
		}
		21% {
			height: 18px;
			margin-bottom: 4px;
			opacity: 0;
		}
		24%,
		96% {
			height: 0;
			margin-bottom: 0;
			opacity: 0;
		}
		98%,
		100% {
			height: 18px;
			margin-bottom: 4px;
			opacity: 1;
		}
	}
	@keyframes glow-order {
		0%,
		18%,
		30%,
		100% {
			border-color: var(--border);
		}
		22% {
			border-color: var(--sky);
		}
	}
	@keyframes travel {
		0%,
		22% {
			transform: translateX(0);
			opacity: 0;
		}
		24% {
			opacity: 1;
		}
		31% {
			transform: translateX(-42px);
			opacity: 1;
		}
		33%,
		100% {
			transform: translateX(-42px);
			opacity: 0;
		}
	}
	@keyframes glow-inv {
		0%,
		30% {
			border-color: var(--border);
			box-shadow: none;
		}
		33%,
		57% {
			border-color: var(--warn);
			box-shadow: 0 0 0 3px color-mix(in oklab, var(--warn) 18%, transparent);
		}
		61%,
		84% {
			border-color: var(--ok);
			box-shadow: 0 0 0 3px color-mix(in oklab, var(--ok) 18%, transparent);
		}
		90%,
		100% {
			border-color: var(--border);
			box-shadow: none;
		}
	}
	@keyframes drop-inv {
		0%,
		45% {
			height: 18px;
			margin-bottom: 4px;
			opacity: 1;
			background: var(--muted);
		}
		47% {
			background: color-mix(in oklab, var(--gone) 22%, transparent);
			opacity: 1;
		}
		51% {
			height: 18px;
			margin-bottom: 4px;
			opacity: 0;
		}
		54%,
		96% {
			height: 0;
			margin-bottom: 0;
			opacity: 0;
		}
		98%,
		100% {
			height: 18px;
			margin-bottom: 4px;
			opacity: 1;
		}
	}
	@keyframes roll-out {
		0%,
		52% {
			transform: none;
			opacity: 1;
		}
		56%,
		96% {
			transform: translateY(-13px);
			opacity: 0;
		}
		98%,
		100% {
			transform: none;
			opacity: 1;
		}
	}
	@keyframes roll-in {
		0%,
		52% {
			transform: translateY(13px);
			opacity: 0;
		}
		56%,
		96% {
			transform: none;
			opacity: 1;
		}
		98%,
		100% {
			transform: translateY(13px);
			opacity: 0;
		}
	}
	@keyframes ok1 {
		0%,
		32% {
			opacity: 1;
			transform: none;
		}
		35%,
		97% {
			opacity: 0;
			transform: scale(0.85);
		}
		99%,
		100% {
			opacity: 1;
			transform: none;
		}
	}
	@keyframes draft {
		0%,
		32% {
			opacity: 0;
			transform: scale(0.85);
		}
		35%,
		58% {
			opacity: 1;
			transform: none;
		}
		61%,
		100% {
			opacity: 0;
			transform: scale(0.85);
		}
	}
	@keyframes ok2 {
		0%,
		58% {
			opacity: 0;
			transform: scale(0.6);
		}
		62% {
			opacity: 1;
			transform: scale(1.15);
		}
		65%,
		92% {
			opacity: 1;
			transform: none;
		}
		97%,
		100% {
			opacity: 0;
		}
	}
	@keyframes step1 {
		0%,
		31%,
		46%,
		100% {
			border-color: var(--border);
			color: var(--muted-foreground);
			background: transparent;
		}
		34%,
		43% {
			border-color: var(--warn);
			color: color-mix(in oklab, var(--warn) 70%, var(--foreground));
			background: color-mix(in oklab, var(--warn) 14%, transparent);
		}
	}
	@keyframes step2 {
		0%,
		43%,
		60%,
		100% {
			border-color: var(--border);
			color: var(--muted-foreground);
			background: transparent;
		}
		46%,
		57% {
			border-color: var(--sky);
			color: var(--sky);
			background: color-mix(in oklab, var(--sky) 12%, transparent);
		}
	}
	@keyframes step3 {
		0%,
		57%,
		90%,
		100% {
			border-color: var(--border);
			color: var(--muted-foreground);
			background: transparent;
		}
		60%,
		86% {
			border-color: var(--ok);
			color: var(--ok);
			background: color-mix(in oklab, var(--ok) 14%, transparent);
		}
	}
	@keyframes hint-in {
		from {
			opacity: 0;
			transform: translateY(8px) scale(0.98);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}

	/* Without motion the drawing shows its end: one line each, total redone,
	   settled again, every step lit. */
	@media (prefers-reduced-motion: reduce) {
		.hint,
		.pic,
		.pic * {
			animation: none !important;
		}
		.order .gone,
		.inv .gone2 {
			display: none;
		}
		.old,
		.ok1,
		.draft {
			opacity: 0;
		}
		.new,
		.ok2 {
			opacity: 1;
		}
		.steps li:not(.sep) {
			border-color: var(--ok);
			color: var(--ok);
		}
	}
</style>
