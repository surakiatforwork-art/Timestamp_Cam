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
