// Reuse one dedicated encoder; there is no canvas pixel readback on the UI thread.
let worker: Worker | null = null;
let sequence = 0;
let unavailable = false;
const pending = new Map<number, { resolve: (blob: Blob) => void; reject: (reason: unknown) => void; timeout: ReturnType<typeof setTimeout> }>();
function reset(reason: unknown) {
    worker?.terminate();
    worker = null;
    unavailable = true;
    for (const task of pending.values()) {
        clearTimeout(task.timeout);
        task.reject(reason);
    }
    pending.clear();
}
function getWorker(): Worker | null {
    if (unavailable || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function') return null;
    if (worker) return worker;
    try {
        worker = new Worker(new URL('./captureEncoder.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data }: MessageEvent<{ id: number; blob?: Blob; error?: string }>) => {
            const task = pending.get(data.id);
            if (!task) return;
            pending.delete(data.id);
            clearTimeout(task.timeout);
            if (data.blob && data.blob.size) task.resolve(data.blob);
            else task.reject(Error(data.error || 'JPEG encoding failed'));
        };
        worker.onerror = () => reset(Error('Capture worker unavailable'));
        worker.onmessageerror = () => reset(Error('Capture worker response unreadable'));
        return worker;
    } catch {
        unavailable = true;
        return null;
    }
}
export function warmCaptureEncoder() { getWorker(); }
export async function encodeCaptureJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
    try {
        const encoder = getWorker();
        if (encoder) {
            let bitmap: ImageBitmap | undefined;
            try {
                bitmap = await createImageBitmap(canvas);
                const transferable = bitmap;
                return await new Promise<Blob>((resolve, reject) => {
                    const id = ++sequence;
                    const timeout = setTimeout(() => reset(Error('Capture encoder timed out')), 8000);
                    pending.set(id, { resolve, reject, timeout });
                    try { encoder.postMessage({ id, bitmap: transferable, quality }, [transferable]); bitmap = undefined; }
                    catch (error) {
                        pending.delete(id);
                        clearTimeout(timeout);
                        reject(error);
                    }
                });
            } catch {
                bitmap?.close();
                // Old or restricted WebViews still retain the original snapshot.
            }
        }
        return await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('Failed to capture')), 'image/jpeg', quality);
        });
    } finally {
        canvas.width = 0;
        canvas.height = 0;
    }
}
