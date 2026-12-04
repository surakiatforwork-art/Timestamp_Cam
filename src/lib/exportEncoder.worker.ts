type Request={id:number;bitmap:ImageBitmap;mime:string;quality?:number};
const scope=self as unknown as {onmessage:((event:MessageEvent<Request>)=>void)|null;postMessage:(value:{id:number;blob?:Blob;error?:string})=>void};
scope.onmessage=async({data:{id,bitmap,mime,quality}})=>{
    let canvas:OffscreenCanvas|undefined;
    try{
        canvas=new OffscreenCanvas(bitmap.width,bitmap.height);
        const ctx=canvas.getContext('bitmaprenderer');
        if(ctx){
            // Transfer ownership of the already composited pixels. No second
            // full-frame drawing pass when bitmaprenderer is supported.
            ctx.transferFromImageBitmap(bitmap);
        }else{
            const draw=canvas.getContext('2d',{alpha:false});
            if(!draw)throw Error('Export worker canvas unavailable');
            draw.drawImage(bitmap,0,0);
        }
        const blob=await canvas.convertToBlob({type:mime,quality});
        if(!blob.size||blob.type!==mime)throw Error('Wrong export format');
        scope.postMessage({id,blob});
    }catch(error){scope.postMessage({id,error:String(error)});}
    finally{bitmap.close();if(canvas){canvas.width=0;canvas.height=0;}}
};
