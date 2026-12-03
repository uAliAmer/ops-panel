/**
 * Shrink a phone photo before upload. Phones shoot 4–12 MB; a proof-of-contents
 * photo needs none of that. 1600px on the long side at JPEG 0.8 lands around
 * 200–400 KB and still reads every label in the box.
 *
 * If the browser cannot decode it (an odd HEIC, an old WebView), the original
 * goes up instead — the server caps it at 8 MB.
 */
export async function shrinkPhoto(file: File, max = 1600, quality = 0.8): Promise<Blob> {
	try {
		const bmp = await createImageBitmap(file);
		const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
		const canvas = document.createElement('canvas');
		canvas.width = Math.round(bmp.width * scale);
		canvas.height = Math.round(bmp.height * scale);
		canvas.getContext('2d')?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
		bmp.close();
		const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality));
		return blob && blob.size < file.size ? blob : file;
	} catch {
		return file;
	}
}
