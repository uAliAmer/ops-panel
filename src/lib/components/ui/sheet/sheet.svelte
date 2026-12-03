<script lang="ts">
	import { Dialog as SheetPrimitive } from "bits-ui";
	import { uiSound } from "$lib/utils/uiSound.svelte";

	let { open = $bindable(false), ...restProps }: SheetPrimitive.RootProps = $props();

	// Every sheet rises and falls with a sound. Only on a change: a sheet that
	// mounts already open (or closed) has not moved.
	let was = open;
	$effect(() => {
		if (open === was) return;
		was = open;
		uiSound.cue(open ? "sheetOpen" : "sheetClose");
	});
</script>

<SheetPrimitive.Root bind:open {...restProps} />
