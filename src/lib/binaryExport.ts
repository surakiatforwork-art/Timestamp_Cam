type Channel={postMessage:(data:ArrayBuffer)=>void;onmessage:((event:MessageEvent<string>)=>void)|null};
type Reply={id:string;uri?:string;error?:string};
const MAX_BYTES=32*1024*1024;
let sequence=0;
const pending=new Map<string,{resolve:(uri:string)=>void;reject:(error:Error)=>void;timer:ReturnType<typeof setTimeout>}>();
let channel:Channel|undefined;
function currentChannel():Channel|undefined{
    const next=(window as Window & {timestampExportBinary?:Channel}).timestampExportBinary;
    if(!next||typeof next.postMessage!=='function')return undefined;
    if(channel!==next){
        channel=next;
        next.onmessage=event=>{
            let reply:Reply;try{reply=JSON.parse(event.data);}catch{return;}
            const task=pending.get(reply.id);if(!task)return;
            pending.delete(reply.id);clearTimeout(task.timer);
            if(reply.uri)task.resolve(reply.uri);else task.reject(Error(reply.error||'Native binary save failed'));
        };
    }
    return next;
}
// undefined means no message was submitted: legacy bridge is safe. Once a
// packet has been sent, never retry automatically (avoid duplicate media).
export async function tryBinarySave(blob:Blob,displayName:string,mimeType:string):Promise<string|undefined>{
    const transport=currentChannel();
    if(!transport||!blob.size||blob.size>MAX_BYTES||pending.size>=2)return undefined;
    const id=Date.now().toString(36)+'-'+(++sequence).toString(36);
    const header=new TextEncoder().encode(JSON.stringify({id,displayName,mimeType,size:blob.size}));
    if(header.length>1024)return undefined;
    const prefix=new Uint8Array(4);
    new DataView(prefix.buffer).setUint32(0,header.length);
    let data:ArrayBuffer;
    try{data=await new Blob([prefix,header,blob]).arrayBuffer();}catch{return undefined;}
    return new Promise<string|undefined>((resolve,reject)=>{
        const timer=setTimeout(()=>{pending.delete(id);reject(Error('Binary save confirmation timed out'));},120000);
        pending.set(id,{resolve,reject,timer});
        try{transport.postMessage(data);}catch{
            pending.delete(id);clearTimeout(timer);resolve(undefined);
        }
    });
}
