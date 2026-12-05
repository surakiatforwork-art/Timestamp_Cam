import type { Photo, Settings } from '../types';
import { renderPhotoToCanvas } from './canvas';
type Entry={photo:Photo;settings:Settings;promise:Promise<HTMLCanvasElement>};
const cache=new Map<string,Entry>();
const jobs: {run:()=>void;priority:number;id:string}[]=[];
let working=false;
let exportUsers=0;
export function pausePreviewPrefetch(){exportUsers++;return()=>{exportUsers=Math.max(0,exportUsers-1);pump();};}
let quietAfter=0;
let wake:ReturnType<typeof setTimeout>|undefined;
export function prioritizePreviewMotion(ms=180){
    quietAfter=Math.max(quietAfter,performance.now()+ms);
}
export async function waitForPreviewQuiet(){
    while(performance.now()<quietAfter){
        await new Promise<void>(resolve=>setTimeout(resolve,Math.max(1,quietAfter-performance.now())));
    }
}
function pump(){
    if(working||!jobs.length)return;
    if(exportUsers&&jobs.every(job=>job.priority>0))return;
    const delay=quietAfter-performance.now();
    if(delay>0){clearTimeout(wake);wake=setTimeout(pump,delay+1);return;}
    jobs.sort((a,b)=>a.priority-b.priority);
    working=true;
    jobs.shift()!.run();
}
export function getPreview(photo:Photo,settings:Settings,priority=0):Promise<HTMLCanvasElement>{
    const previous=cache.get(photo.id);
    if(previous?.photo===photo&&previous.settings===settings){
        cache.delete(photo.id);cache.set(photo.id,previous);
        const queued=jobs.find(job=>job.id===photo.id);
        if(queued)queued.priority=Math.min(queued.priority,priority);
        return previous.promise;
    }
    const promise=new Promise<HTMLCanvasElement>((resolve,reject)=>{
        jobs.push({id:photo.id,priority,run:()=>{
            void renderPhotoToCanvas(photo,settings,1200,waitForPreviewQuiet).then(resolve,reject).finally(()=>{
                working=false;
                setTimeout(pump,0);
            });
        }});
    });
    const entry={photo,settings,promise};
    cache.set(photo.id,entry);
    while(cache.size>7)cache.delete(cache.keys().next().value!);
    void promise.catch(()=>{if(cache.get(photo.id)===entry)cache.delete(photo.id);});
    pump();
    return promise;
}
