import { Capacitor, registerPlugin } from '@capacitor/core';

export type DeviceFont = { id: string; label: string; source: 'system' | 'imported' };
const native = registerPlugin<{
    listFonts(): Promise<{ fonts: DeviceFont[] }>;
    loadFont(options: { id: string }): Promise<{ base64: string }>;
    importFont(): Promise<{ cancelled?: boolean; font?: DeviceFont }>;
}>('OverlayFonts');

export const supportsDeviceFonts = () => Capacitor.getPlatform() === 'android';
const validId = (id: string) => /^(sys|custom)-[a-f0-9]{64}$/.test(id);
const loaded = new Set<string>();
const loading = new Map<string, Promise<boolean>>();
export function deviceFontId(value: string): string | null {
    if (!value.startsWith('device:')) return null;
    const id = value.slice(7);
    return validId(id) ? id : null;
}
export async function listDeviceFonts(): Promise<DeviceFont[]> {
    if (!supportsDeviceFonts()) return [];
    return (await native.listFonts()).fonts.filter(f => validId(f.id));
}
export async function importDeviceFont(): Promise<DeviceFont | null> {
    if (!supportsDeviceFonts()) return null;
    const result = await native.importFont();
    return result.font && validId(result.font.id) ? result.font : null;
}
const alias = (id: string) => 'TimestampDevice-' + id;
export function loadedDeviceFont(value: string): string | null {
    const id = deviceFontId(value);
    return id && loaded.has(id) ? alias(id) : null;
}

export async function loadDeviceFont(value: string): Promise<boolean> {
    const id = deviceFontId(value);
    if (!id || !supportsDeviceFonts() || !document.fonts || typeof FontFace === 'undefined') return false;
    if (loaded.has(id)) return true;
    const pending = loading.get(id);
    if (pending) return pending;
    const task = (async () => {
        try {
            const { base64 } = await native.loadFont({ id });
            if (!base64 || base64.length > Math.ceil(8 * 1024 * 1024 / 3) * 4) return false;
            const binary = atob(base64);
            const data = Uint8Array.from(binary, c => c.charCodeAt(0));
            const face = new FontFace(alias(id), data);
            await face.load();
            document.fonts.add(face);
            loaded.add(id);
            return true;
        } catch { return false; }
    })();
    loading.set(id, task);
    try { return await task; }
    finally { loading.delete(id); }
}
