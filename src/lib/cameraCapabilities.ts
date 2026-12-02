import { Capacitor, registerPlugin } from '@capacitor/core';
import { useSyncExternalStore } from 'react';
import type { CameraInput, CameraFacing } from '../types';

export interface CameraMetadata {
    id: string; parentId?: string;
    facing: CameraFacing | 'external' | 'unknown';
    focalLengthsMm: number[];
    sensorWidthMm?: number; sensorHeightMm?: number;
    zoomMin?: number; zoomMax?: number;
    hardwareLevel?: number; flash: boolean;
    physicalIds: string[]; afModes: number[]; fpsRanges: [number,number][];
    previewSizes: [number,number][]; jpegSizes: [number,number][];
}
export interface CameraInventory {
    schema: number; scannedAt: number; cached: boolean;
    publicIds: string[]; cameras: CameraMetadata[]; physical: CameraMetadata[]; warnings: string[];
}
export type LensClass = 'ultrawide' | 'wide' | 'telephoto' | 'intermediate' | 'unknown';
export function equivalentFocalLength(c: CameraMetadata): number | null {
    // More than one focal length can mean a variable/logical camera: do not assign one optical label.
    if (c.focalLengthsMm.length !== 1) return null;
    const f = c.focalLengthsMm[0], w = c.sensorWidthMm, h = c.sensorHeightMm;
    if (!w || !h || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0 || !Number.isFinite(f) || f <= 0) return null;
    return Math.hypot(36,24) * f / Math.hypot(w,h);
}
export function classifyLens(c: CameraMetadata): LensClass {
    if (c.facing !== 'environment' || c.physicalIds.length > 0) return 'unknown';
    const eq = equivalentFocalLength(c);
    if (eq === null) return 'unknown';
    if (eq < 18) return 'ultrawide';
    if (eq >= 20 && eq <= 35) return 'wide';
    if (eq >= 50) return 'telephoto';
    return 'intermediate';
}
export function lensLabel(c: CameraMetadata): string {
    const facing = c.facing === 'user' ? 'กล้องหน้า' : c.facing === 'environment' ? 'กล้องหลัง' : 'กล้อง';
    if (c.physicalIds.length > 0) return facing + ' (Logical Camera)';
    const kind = classifyLens(c);
    return facing + ({ultrawide:' · มุมกว้างพิเศษ',wide:' · มุมกว้าง',telephoto:' · เทเลโฟโต',intermediate:' · ช่วงมุมรับภาพอื่น',unknown:''}[kind]);
}
// Do not guess correspondence between opaque WebView IDs and Android Camera2 IDs.
export function hasAdditionalWebInputs(inputs: CameraInput[]): boolean {
    if (inputs.length < 2) return false;
    if (inputs.some(i => !i.facing)) return true;
    const front = inputs.filter(i=>i.facing==='user').length;
    const back = inputs.filter(i=>i.facing==='environment').length;
    return front>1 || back>1;
}
// Chromium indexed camera labels are not Camera2 IDs. Require a complete,
// side-consistent mapping; unsupported inventories retain the original labels.
export function enrichCameraInputs(inputs: CameraInput[], inventory: CameraInventory | null): CameraInput[] {
    if (!inventory || inventory.warnings.length || inputs.length !== inventory.publicIds.length) return inputs;
    const mapped = inputs.map(input => {
        const m = /^camera(2)? (\d+), facing (front|back)$/i.exec(input.sourceLabel || '');
        if (!m) return null;
        const index = Number(m[2]);
        const id = inventory.publicIds[index];
        const meta = inventory.cameras.find(c => c.id === id && c.facing === input.facing);
        return meta ? { input, meta } : null;
    });
    if (mapped.some(m => !m) || new Set(mapped.map(m => m?.meta.id)).size !== inputs.length) return inputs;
    return inputs.map(input => {
        const pair = mapped.find(m => m?.input.id === input.id);
        if (!pair) return input;
        const eq = equivalentFocalLength(pair.meta);
        if (eq === null || pair.meta.physicalIds.length) return input;
        const side = mapped.filter(m => m?.meta.facing === input.facing && !m?.meta.physicalIds.length).map(m => equivalentFocalLength(m!.meta)).filter((n): n is number => n !== null);
        const main = side.filter(n => n >= 20 && n <= 35).sort((a,b)=>Math.abs(a-27)-Math.abs(b-27))[0] ?? Math.min(...side);
        if (!Number.isFinite(main) || main <= 0) return input;
        const ratio = Math.abs(eq-main)<0.01 ? 1 : Math.round(eq/main*10)/10;
        return {...input, nativeId:pair.meta.id, equivalentFocalMm:eq, opticalZoom: ratio};
    });
}
export function primaryInput(inputs: CameraInput[], facing: CameraFacing): CameraInput | undefined {
    return inputs.find(i => i.facing===facing && i.opticalZoom===1);
}
// The startup policy is separate from the 1x optical reference. Use exact
// equivalent focal length, not a rounded zoom ratio or the camera ID/order.
export function widestInput(inputs: CameraInput[], facing: CameraFacing): CameraInput | undefined {
    return inputs.filter(i=>i.facing===facing && Number.isFinite(i.equivalentFocalMm) && i.equivalentFocalMm!>0)
        .sort((a,b)=>a.equivalentFocalMm!-b.equivalentFocalMm!)[0];
}
export function zoomInput(inputs: CameraInput[], facing: CameraFacing, zoom: number, current: string | null): CameraInput | undefined {
    const candidates=inputs.filter(i=>i.facing===facing && i.opticalZoom && i.opticalZoom>0).sort((a,b)=>a.opticalZoom!-b.opticalZoom!);
    const active=candidates.find(i=>i.id===current);
    if(!candidates.length || !active)return undefined;
    const desired=[...candidates].reverse().find(i=>i.opticalZoom!<=zoom+0.0001)??candidates[0];
    if(desired.opticalZoom!<active.opticalZoom! && zoom>=active.opticalZoom!-0.06)return active;
    return desired;
}
export function currentCameraInventory(): CameraInventory | null { return state.inventory; }
export function nativeCandidate(inventory: CameraInventory | null, webInputs: CameraInput[]): boolean {
    if (!inventory || inventory.warnings.length) return false;
    const count = inventory.cameras.filter(c=>c.facing==='environment').length;
    const webRear = webInputs.filter(c=>c.facing==='environment').length;
    return count > Math.max(1,webRear) || inventory.cameras.some(c=>c.facing==='environment'&&c.physicalIds.length>1);
}
const plugin=registerPlugin<{scan(options:{force:boolean}):Promise<CameraInventory>;invalidate():Promise<void>}>('CameraCapabilities');
type State={status:'idle'|'loading'|'ready'|'error'|'unsupported'; inventory:CameraInventory|null};
let state:State={status:'idle',inventory:null};
let pending:Promise<void>|null=null;
let generation=0, expires=0;
const listeners=new Set<()=>void>();
function publish(next:State){state=next;listeners.forEach(fn=>fn());}
export const useCameraCapabilities=()=>useSyncExternalStore(fn=>{listeners.add(fn);return()=>{listeners.delete(fn)}},()=>state);
export function refreshCapabilities(force=false):Promise<void>{
    if(Capacitor.getPlatform()!=='android'){
        if(state.status!=='unsupported')publish({status:'unsupported',inventory:null});
        return Promise.resolve();
    }
    if(pending)return pending;
    if(!force&&state.status==='ready'&&Date.now()<expires)return Promise.resolve();
    const token=++generation;
    publish({status:'loading',inventory:state.inventory});
    const job=(async()=>{
        try{
            const result=await plugin.scan({force});
            if(token!==generation)return;
            if(result.schema!==1||!Array.isArray(result.cameras)||!Array.isArray(result.physical)||!Array.isArray(result.warnings))throw Error('Invalid inventory');
            expires=Date.now()+ (result.warnings.length ? 60000 : 7*86400000);
            publish({status:'ready',inventory:result});
        }catch{
            if(token===generation){expires=0;publish({status:'error',inventory:null});}
        }
    })();
    pending=job;
    void job.finally(()=>{if(pending===job)pending=null;});
    return job;
}
export async function invalidateCapabilities():Promise<void>{
    if(Capacitor.getPlatform()!=='android')return;
    generation++;expires=0;pending=null;
    publish({status:'idle',inventory:null});
    try{await plugin.invalidate();}catch{/* scanner remains optional */}
}
