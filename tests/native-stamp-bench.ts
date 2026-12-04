import '../src/index.css';
import {renderPhotoToCanvas,renderPhotoToBlob} from '../src/lib/canvas';
import {DEFAULT_SETTINGS} from '../src/lib/settings';
import {getLogs} from '../src/lib/logger';
import type {Photo,Settings} from '../src/types';
const w=window as any;
w.__stampBench={done:false};
(async()=>{
    const source=new OffscreenCanvas(1440,1623),ctx=source.getContext('2d')!;
    const im=ctx.createImageData(1440,1623);
    let seed=12345;
    for(let i=0;i<im.data.length;i+=4){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        im.data[i]=seed>>>24;im.data[i+1]=seed>>>17&255;im.data[i+2]=seed>>>9&255;im.data[i+3]=255;
    }
    ctx.putImageData(im,0,0);
    const blob=await source.convertToBlob({type:'image/jpeg',quality:.92});
    source.width=source.height=0;
    const photo:Photo={id:'bench',baseBlob:blob,width:1440,height:1623,createdAtISO:'2026-01-01T00:00:00Z',timeMode:'custom',timeValueISO:'2026-01-01T00:00:00Z',sourceName:'fixture',fromFrontMirror:false,thumbUrl:'',remark:'\u0e17\u0e14\u0e2a\u0e2d\u0e1a Benchmark',locationLatitude:13,locationLongitude:100,locationDetails:{district:'\u0e40\u0e02\u0e15\u0e17\u0e14\u0e2a\u0e2d\u0e1a',province:'\u0e01\u0e23\u0e38\u0e07\u0e40\u0e17\u0e1e',subdistrict:null}};
    const settings:Settings={...DEFAULT_SETTINGS,locationEnabled:true};
    const run=async(mode:'html'|'offscreen',i:number)=>{
        const start=performance.now();let output:Blob;const p={...photo,id:String(i)};
        if(mode==='html'){
            const c=await renderPhotoToCanvas(p,settings);
            try{output=await new Promise<Blob>((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('empty')),'image/jpeg',.92));}
            finally{c.width=c.height=0;}
        }else output=await renderPhotoToBlob(p,settings,'jpeg',.92);
        return {ms:performance.now()-start,size:output.size};
    };
    const rows=[];
    for(let i=0;i<3;i++){
        for(const mode of ['html','offscreen'] as const){
            const start=performance.now();
            const results=await Promise.all([run(mode,i*2),run(mode,i*2+1)]);
            rows.push({mode,ms:performance.now()-start,results});
        }
    }
    const loaded=[];
    let active=true,raf=0;
    const busy=()=>{const until=performance.now()+12;while(performance.now()<until){}if(active)raf=requestAnimationFrame(busy);};
    raf=requestAnimationFrame(busy);
    try{
        for(const mode of ['html','offscreen'] as const){
            const start=performance.now();
            const results=await Promise.all([run(mode,90),run(mode,91)]);
            loaded.push({mode,ms:performance.now()-start,results});
        }
    }finally{active=false;cancelAnimationFrame(raf);}
    const before=await renderPhotoToCanvas(photo,settings);
    const after=await renderPhotoToBlob(photo,settings,'png',1);
    const bitmap=await createImageBitmap(after),canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
    const dc=canvas.getContext('2d')!;dc.drawImage(bitmap,0,0);bitmap.close();
    const a=before.getContext('2d')!.getImageData(0,0,before.width,before.height).data,b=dc.getImageData(0,0,canvas.width,canvas.height).data;
    let changed=0,max=0;for(let i=0;i<a.length;i++){const d=Math.abs(a[i]-b[i]);if(d)changed++;max=Math.max(max,d);}
    before.width=before.height=canvas.width=canvas.height=0;
    w.__stampBench={done:true,rows,loaded,changed,max,channels:a.length,logs:getLogs().filter(s=>s.includes('Export render'))};
    console.log('STAMP_BENCH_RESULT '+JSON.stringify(w.__stampBench));
})().catch(e=>w.__stampBench={done:true,error:String(e)});
