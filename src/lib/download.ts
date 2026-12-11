import type { ExportMode, Photo, Settings } from '../types';
import { renderPhotoToBlob } from './canvas';
import { tryBinarySave } from './binaryExport';
import { pausePreviewPrefetch } from './previewCache';
import { log } from './logger';
import { generateFilename } from './format';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { isAppleMobile,presentPhotoSave } from './webPhotoSave';

interface MediaStorePlugin {
    saveImage(options: { data: string; displayName: string; mimeType: string }): Promise<{ uri: string }>;
}

const MediaStore = registerPlugin<MediaStorePlugin>('MediaStore');

// Write to native filesystem
async function saveToNative(blob: Blob, filename: string): Promise<string> {
    try {
        const started=performance.now();
        const mimeType = blob.type || (filename.endsWith('.png') ? 'image/png' : 'image/jpeg');
        const binary=await tryBinarySave(blob,filename,mimeType);
        if(binary){
            log('Export save '+Math.round(blob.size/1024)+'KB: binary '+Math.round(performance.now()-started)+'ms');
            return binary;
        }
        const base64=await blobToBase64(blob);
        const encoded=performance.now();
        const result = await MediaStore.saveImage({ data: base64, displayName: filename, mimeType });
        log('Export save '+Math.round(blob.size/1024)+'KB: base64 '+Math.round(encoded-started)+'ms, MediaStore '+Math.round(performance.now()-encoded)+'ms');
        return result.uri;
    } catch (e) {
        throw new Error(`Native save failed: ${e}`);
    }
}

// Convert blob to base64
function blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            const base64 = reader.result as string;
            // Remove data:image/jpeg;base64, prefix
            resolve(base64.split(',')[1]);
        };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

// Download single blob (Web only)
function downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Delay helper
function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function exportFilename(index:number,format:'jpeg'|'png',mode:ExportMode,now?:Date){
    const name=generateFilename(index,format,now);
    return mode==='raw'?name.replace(/^TS_/,'RAW_'):name;
}
// Download one photo
export async function downloadOne(
    photo: Photo,
    settings: Settings,
    format: 'jpeg' | 'png',
    quality: number,
    index: number,
    mode:ExportMode
): Promise<{ confirmed: boolean; success?:boolean; method?:string }> {
    const started=performance.now(),resume=pausePreviewPrefetch();
    try {
    const blob = await renderPhotoToBlob(photo, settings, format, quality,mode);
    const filename = exportFilename(index,format,mode);

    if (Capacitor.isNativePlatform()) {
        await saveToNative(blob, filename);
        return {confirmed:true};
    } else {
        if(isAppleMobile())return {confirmed:false,success:await presentPhotoSave([new File([blob],filename,{type:blob.type||'image/jpeg'})]),method:'share'};
        downloadBlob(blob, filename);
        // Browser anchor downloads cannot confirm that the file reached disk.
        return {confirmed:false};
    }
    } finally {resume();log('Export single total '+Math.round(performance.now()-started)+'ms');}
}

// Download all photos with 4-tier fallback
// Tier 1: Capacitor Filesystem (Native)
// Tier 2: File System Access API (Desktop Chrome)
// Tier 3: JSZip
// Tier 4: Sequential downloads
export async function downloadAll(
    photos: Photo[],
    settings: Settings,
    format: 'jpeg' | 'png',
    quality: number,
    onProgress: (current: number, total: number) => void,
    mode:ExportMode
): Promise<{ method: string; success: boolean; confirmedIds: string[] }> {
    const total = photos.length;
    if (total === 0) return { method: 'none', success: false, confirmedIds: [] };

    const confirmedIds: string[] = [];
    const batchTime=new Date();
    // Never return while a worker can still be writing to MediaStore.
    if (Capacitor.isNativePlatform()) {
        const started=performance.now(),resume=pausePreviewPrefetch();
        try{
        let nextIndex=0,completed=0;
        const memory=(navigator as Navigator & {deviceMemory?:number}).deviceMemory;
        const pixels=(p:Photo)=>Math.max(p.width*p.height,settings.outputMode==='preset'?settings.presetSize.w*settings.presetSize.h:0);
        const veryLarge=photos.some(p=>pixels(p)>16000000);
        const renderSlots=veryLarge||(memory!==undefined&&memory<=2)?1:2;
        const pendingWrites=new Set<Promise<void>>();
        let pendingBytes=0;
        const byteBudget=memory!==undefined&&memory<=2?16*1024*1024:32*1024*1024;
        let reserve=Promise.resolve();
        const publish=async(blob:Blob,index:number)=>{
            // Admission serialized only while reserving queue bytes, not while
            // rendering/encoding. Overlap a bounded write with the next image.
            const previous=reserve;let unlock!:()=>void;
            reserve=new Promise<void>(r=>{unlock=r;});
            await previous;
            try{
                while(pendingWrites.size>=2||(pendingWrites.size>0&&pendingBytes+blob.size>byteBudget))await Promise.race(pendingWrites);
                pendingBytes+=blob.size;
                let job:Promise<void>;
                job=saveToNative(blob,exportFilename(index,format,mode,batchTime)).then(()=>{
                    confirmedIds.push(photos[index].id);
                }).catch(e=>{console.error('Native save failed:',e);}).finally(()=>{
                    pendingBytes-=blob.size;pendingWrites.delete(job);onProgress(++completed,total);
                });
                pendingWrites.add(job);
            }finally{unlock();}
        };
        const worker=async()=>{
            while(nextIndex<total){
                const index=nextIndex++;
                try{
                    // Don't render a third high-resolution image while disk is
                    // congested. Keep at most two writes and bounded renders.
                    while(pendingWrites.size>=2||pendingBytes>=byteBudget)await Promise.race(pendingWrites);
                    const blob=await renderPhotoToBlob(photos[index],settings,format,quality,mode);
                    await publish(blob,index);
                }catch(e){console.error('Export render failed:',e);onProgress(++completed,total);}
            }
        };
        await Promise.all(Array.from({length:Math.min(renderSlots,total)},worker));
        await Promise.all([...pendingWrites]);
        // Preserve gallery order, irrespective of render completion order.
        const confirmed=new Set(confirmedIds);
        confirmedIds.splice(0,confirmedIds.length,...photos.filter(p=>confirmed.has(p.id)).map(p=>p.id));
        return {method:'native-filesystem',success:confirmedIds.length===total,confirmedIds};
        }finally{resume();log('Export batch '+total+' total '+Math.round(performance.now()-started)+'ms');}
    }

    // iOS Photos share flow, grouped to bound memory. Do not infer that files reached Photos.
    if(isAppleMobile()){
        const resume=pausePreviewPrefetch();
        try{
            for(let start=0;start<total;start+=6){
                const files:File[]=[];
                for(let i=start;i<Math.min(start+6,total);i++){
                    const blob=await renderPhotoToBlob(photos[i],settings,format,quality,mode);
                    files.push(new File([blob],exportFilename(i,format,mode,batchTime),{type:blob.type||'image/jpeg'}));
                    onProgress(i+1,total);
                }
                if(!await presentPhotoSave(files))return {method:'share',success:false,confirmedIds:[]};
            }
            return {method:'share',success:true,confirmedIds:[]};
        }finally{resume();}
    }
    // Tier 2: File System Access API
    if ('showDirectoryPicker' in window) {
        try {
            const dirHandle = await (window as any).showDirectoryPicker({
                mode: 'readwrite',
            });

            for (let i = 0; i < total; i++) {
                const blob = await renderPhotoToBlob(photos[i], settings, format, quality,mode);
                const filename = exportFilename(i,format,mode,batchTime);
                const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
                const writable = await fileHandle.createWritable();
                await writable.write(blob);
                await writable.close();
                confirmedIds.push(photos[i].id);
                onProgress(i + 1, total);
            }

            return { method: 'filesystem', success: true, confirmedIds };
        } catch (e) {
            if ((e as Error).name === 'AbortError') {
                return { method: 'filesystem', success: false, confirmedIds };
            }
            if (confirmedIds.length) return {method:'filesystem',success:false,confirmedIds};
            console.log('File System API failed, trying ZIP:', e);
            // Fall through to Tier 3
        }
    }

    // Tier 3: JSZip
    try {
        const JSZip = (await import('jszip')).default;
        const zip = new JSZip();

        for (let i = 0; i < total; i++) {
            const blob = await renderPhotoToBlob(photos[i], settings, format, quality,mode);
            const filename = exportFilename(i,format,mode,batchTime);
            zip.file(filename, blob);
            onProgress(i + 1, total);
        }

        const zipBlob = await zip.generateAsync({ type: 'blob' });
        const now = new Date();
        const y = now.getFullYear();
        const mo = (now.getMonth() + 1).toString().padStart(2, '0');
        const d = now.getDate().toString().padStart(2, '0');
        const zipName = `${mode==='raw'?'RAW':'Timestamp'}_${y}${mo}${d}.zip`;

        if (Capacitor.isNativePlatform()) {
            await saveToNative(zipBlob, zipName);
        } else {
            downloadBlob(zipBlob, zipName);
        }

        return { method: 'zip', success: true, confirmedIds };
    } catch (e) {
        console.log('JSZip failed, trying sequential:', e);
        // Fall through to Tier 4
    }

    // Tier 4: Sequential downloads
    for (let i = 0; i < total; i++) {
        const blob = await renderPhotoToBlob(photos[i], settings, format, quality,mode);
        const filename = exportFilename(i,format,mode,batchTime);
        downloadBlob(blob, filename);
        await delay(400);
        onProgress(i + 1, total);
    }

    return { method: 'sequential', success: true, confirmedIds };
}
