import type { CameraFacing, CameraInput, CameraLensPreference } from '../types';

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
        result.push({ id: d.deviceId, label: d.label.trim() || ('กล้อง ' + (result.length + 1)), sourceLabel: d.label.trim(), facing });
    }
    return result;
}

// Match the exact remembered opaque ID or an unambiguous raw browser label on the same side.
// Never infer an optical type or match by numeric suffix/order.
export function resolveRememberedCamera(devices: MediaDeviceInfo[], pref: CameraLensPreference, facing: CameraFacing): string | null {
    const inputs=devices.filter(d=>d.kind==='videoinput'&&d.deviceId);
    const exact=inputs.find(d=>d.deviceId===pref.id);
    const eligible=(d:MediaDeviceInfo)=>!cameraFacing(undefined,d.label)||cameraFacing(undefined,d.label)===facing;
    if(exact&&eligible(exact)&&(!pref.label||!exact.label||exact.label.trim()===pref.label))return exact.deviceId;
    if(!pref.label)return null;
    const matches=inputs.filter(d=>eligible(d)&&d.label.trim()===pref.label&&cameraFacing(undefined,d.label)===facing);
    return matches.length===1?matches[0].deviceId:null;
}
