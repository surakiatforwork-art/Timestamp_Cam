import { db } from './legacyDb';
import type { PhotoRecord, Settings, OverlayFontFamily, OverlayTextAlignment, OverlayFrame } from '../types';

const marker='cvs-legacy-v1-import-completed';
function openLegacy():Promise<IDBDatabase|null>{
    return new Promise((resolve,reject)=>{
        const req=indexedDB.open('PT_TS_DB_V1');
        let absent=false;
        req.onupgradeneeded=()=>{absent=true;req.transaction?.abort();};
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>absent?resolve(null):reject(req.error);
        req.onblocked=()=>reject(Error('Old photo library is open in another tab'));
    });
}
function getIds(source:IDBDatabase):Promise<IDBValidKey[]>{
    return new Promise((resolve,reject)=>{
        const req=source.transaction('photos','readonly').objectStore('photos').getAllKeys();
        req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
}
type LegacyPhoto=Partial<PhotoRecord>&{w?:number;h?:number};
function getPhoto(source:IDBDatabase,id:IDBValidKey):Promise<LegacyPhoto>{
    return new Promise((resolve,reject)=>{
        const req=source.transaction('photos','readonly').objectStore('photos').get(id);
        req.onsuccess=()=>resolve(req.result as LegacyPhoto);req.onerror=()=>reject(req.error);
    });
}
function photoRecord(p:LegacyPhoto):PhotoRecord{
    if(!p||typeof p.id!=='string'||!(p.baseBlob instanceof Blob)||!p.baseBlob.size||
        !p.createdAtISO||!p.timeValueISO||!Number.isFinite(Date.parse(p.createdAtISO))||!Number.isFinite(Date.parse(p.timeValueISO)))throw Error('Invalid old photo; original retained');
    return {...p,id:p.id,baseBlob:p.baseBlob,width:p.width??p.w??0,height:p.height??p.h??0,
        createdAtISO:p.createdAtISO,timeValueISO:p.timeValueISO,timeMode:p.timeMode==='custom'?'custom':'now',
        fromFrontMirror:!!p.fromFrontMirror,sourceName:p.sourceName??'restored CVS'};
}
function migratePreferences(){
    const saved=localStorage.getItem('PT_TS_SETTINGS_V2_4');
    if(saved&&!localStorage.getItem('timestamp-settings')){
        let o;try{o=JSON.parse(saved);}catch{o={};}
        if(!o||typeof o!=='object')o={};
        const mapped:Partial<Settings>={};
        const fonts:Record<string,OverlayFontFamily>={'android-ui':'android-ui',arialmt:'arialmt','sans-serif':'arialmt',serif:'legacy-serif',monospace:'legacy-monospace'};
        const size=typeof o.outputSize==='string'?/^(\d+)x(\d+)$/.exec(o.outputSize):null;
        if(size&&Number(size[1])>0&&Number(size[2])>0){mapped.presetSize={w:Number(size[1]),h:Number(size[2])};mapped.presetOrientation=Number(size[1])>Number(size[2])?'landscape':'portrait';}
        if(['sample-overlay','thai-verbose','iso'].includes(o.timeFormat))mapped.timestampFormat=o.timeFormat;
        if(['original','preset'].includes(o.outputMode))mapped.outputMode=o.outputMode;
        if(['contain','cover'].includes(o.fitMode))mapped.fitMode=o.fitMode;
        if(typeof o.fontFamily==='string'&&fonts[o.fontFamily])mapped.overlayFontFamily=fonts[o.fontFamily];
        if(typeof o.fontAuto==='boolean')mapped.fontMode=o.fontAuto?'auto':'fixed';
        const nums={overlayPadding:o.overlayPad,overlayFontWeight:o.fontWeight,overlayStrokeWidth:o.strokeWidth,overlayFontHeightScale:o.fontHeightScale,fontAutoScale:typeof o.fontScale==='number'?o.fontScale/100:undefined,fontFixedPx:o.fontPx};
        for(const [k,v] of Object.entries(nums))if(typeof v==='number'&&Number.isFinite(v))Object.assign(mapped,{[k]:v});
        for(const k of ['showLatLng','showAddress','showSubdistrict','showDistrict','showProvince','showRemark'] as const)if(typeof o[k]==='boolean')mapped[k]=o[k];
        if(typeof o.enableLocation==='boolean')mapped.locationEnabled=o.enableLocation;
        if(typeof o.enableLogPanel==='boolean')mapped.showLog=o.enableLogPanel;
        if(typeof o.defaultRemark==='string')mapped.defaultRemark=o.defaultRemark;
        for(const k of ['timeFrame','locationFrame'] as const){const f=o[k] as OverlayFrame;if(f&&[f.x,f.y,f.width,f.height].every(Number.isFinite))mapped[k]=f;}
        const alignment=(v:unknown):OverlayTextAlignment|undefined=>{
            if(typeof v!=='string')return;const [horizontal,vertical]=v.split('-');
            if(['left','center','right'].includes(horizontal)&&['top','middle','bottom'].includes(vertical))return {horizontal,vertical} as OverlayTextAlignment;
        };
        const t=alignment(o.timeAlign),l=alignment(o.locationAlign);
        if(t)mapped.timeTextAlignment=t;if(l)mapped.locationTextAlignment=l;
        const lat=o.lat===''||o.lat==null?NaN:Number(o.lat),lng=o.lng===''||o.lng==null?NaN:Number(o.lng);
        if(Number.isFinite(lat)&&Math.abs(lat)<=90&&Number.isFinite(lng)&&Math.abs(lng)<=180){mapped.latitude=lat;mapped.longitude=lng;mapped.locationMode='manual';}
        localStorage.setItem('timestamp-settings',JSON.stringify(mapped));
        if(typeof o.cameraEnabled==='boolean')localStorage.setItem('timestamp-cvs-camera-enabled',String(o.cameraEnabled));
    }
    const snap=localStorage.getItem('PT_TS_PREVIEW_SNAP_V1');
    if(snap&&['closed','time','remark','location','format'].includes(snap)&&!localStorage.getItem('timestamp-preview-drawer-snap-v1'))localStorage.setItem('timestamp-preview-drawer-snap-v1',snap);
}
export async function migrateCvsWeb(){
    await db.open();
    if(!await db.metadata.get(marker)){
        const source=await openLegacy();
        try{
            if(source){
                for(const id of await getIds(source)){
                    const p=photoRecord(await getPhoto(source,id));
                    await db.transaction('rw',db.photos,db.trash,async()=>{
                        if(!await db.photos.get(p.id)&&!await db.trash.get(p.id))await db.photos.add(p);
                    });
                }
            }
            await db.metadata.put({key:marker,ids:[]});
        }finally{source?.close();}
    }
    migratePreferences();
}
