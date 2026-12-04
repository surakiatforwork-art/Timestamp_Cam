// Keep export encoding off the UI event loop, including when the WebView
// is animating progress and publishing previous files.
type Job={resolve:(b:Blob)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>};
let worker:Worker|null=null,disabled=false,sequence=0;
const jobs=new Map<number,Job>();
function reset(reason:Error){
    disabled=true;worker?.terminate();worker=null;
    for(const job of jobs.values()){clearTimeout(job.timer);job.reject(reason);}
    jobs.clear();
}
function encoder(){
    if(disabled||typeof Worker==='undefined')return null;
    if(worker)return worker;
    try{
        worker=new Worker(new URL('./exportEncoder.worker.ts',import.meta.url),{type:'module'});
        worker.onmessage=({data}:{data:{id:number;blob?:Blob;error?:string}})=>{
            const task=jobs.get(data.id);if(!task)return;
            clearTimeout(task.timer);jobs.delete(data.id);
            if(data.blob?.size)task.resolve(data.blob);else task.reject(Error(data.error||'Export worker failed'));
        };
        worker.onerror=()=>reset(Error('Export worker unavailable'));
        worker.onmessageerror=()=>reset(Error('Export worker response unreadable'));
        return worker;
    }catch{disabled=true;return null;}
}
export async function encodeExportOffscreen(canvas:OffscreenCanvas,mime:string,quality?:number):Promise<{blob:Blob;engine:string}>{
    const target=encoder();
    if(!target||typeof canvas.transferToImageBitmap!=='function')return {blob:await canvas.convertToBlob({type:mime,quality}),engine:'offscreen'};
    let bitmap:ImageBitmap;
    try{bitmap=canvas.transferToImageBitmap();}
    catch{return {blob:await canvas.convertToBlob({type:mime,quality}),engine:'offscreen'};}
    const id=++sequence;
    const blob=await new Promise<Blob>((resolve,reject)=>{
        const timer=setTimeout(()=>reset(Error('Export worker timed out')),30000);
        jobs.set(id,{resolve,reject,timer});
        try{target.postMessage({id,bitmap,mime,quality},[bitmap]);}
        catch(error){
            bitmap.close();jobs.delete(id);clearTimeout(timer);disabled=true;reject(Error(String(error)));
        }
    });
    return {blob,engine:'offscreen-worker'};
}
