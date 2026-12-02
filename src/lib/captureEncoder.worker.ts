// JPEG encoding runs outside the WebView UI thread. Input is a transferable GPU-backed snapshot.
type EncodeRequest = { id: number; bitmap: ImageBitmap; quality: number };
type EncodeResult = { id: number; blob?: Blob; error?: string };
const worker = self as unknown as { onmessage: ((event: MessageEvent<EncodeRequest>) => void) | null; postMessage: (result: EncodeResult) => void };
worker.onmessage = async ({ data }) => {
    const { id, bitmap, quality } = data;
    let canvas: OffscreenCanvas | undefined;
    try {
        canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) throw Error('Encoder context unavailable');
        ctx.drawImage(bitmap, 0, 0);
        const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
        if (!blob.size) throw Error('Empty JPEG');
        worker.postMessage({ id, blob });
    } catch (error) {
        worker.postMessage({ id, error: String(error) });
    } finally {
        bitmap.close();
        if (canvas) { canvas.width = 0; canvas.height = 0; }
    }
};
