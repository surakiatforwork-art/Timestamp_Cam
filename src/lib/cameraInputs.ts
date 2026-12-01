import type { CameraFacing, CameraInput } from '../types';

export function cameraFacing(value?: string, label = ''): CameraFacing | undefined {
    if (value === 'user' || value === 'environment') return value;
    if (/\b(front|user|selfie)\b/i.test(label)) return 'user';
    if (/\b(back|rear|environment)\b/i.test(label)) return 'environment';
    return undefined;
}

export function listCameraInputs(devices: MediaDeviceInfo[], activeId: string | null, activeFacing: CameraFacing): CameraInput[] {
    const result: CameraInput[] = [];
    const seen = new Set<string>();
    for (const d of devices) {
        if (d.kind !== 'videoinput' || !d.deviceId || seen.has(d.deviceId)) continue;
        seen.add(d.deviceId);
        const facing = d.deviceId === activeId ? activeFacing : cameraFacing(undefined, d.label);
        result.push({ id: d.deviceId, label: d.label.trim() || ('กล้อง ' + (result.length + 1)), facing });
    }
    return result;
}
