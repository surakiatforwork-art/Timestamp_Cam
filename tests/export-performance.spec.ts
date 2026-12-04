import {test,expect} from '@playwright/test';

test('export reuses compressed original from preview without reducing output size',async({page})=>{
    await page.route('**/export-harness',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body>Export benchmark</body></html>'}));
    await page.addInitScript(()=>{
        const w=window as any;
        w.CapacitorCustomPlatform={name:'android'};
        w.originalReads=0;
        w.Capacitor={PluginHeaders:[{name:'PhotoStorage',methods:[{name:'execute',rtype:'promise'}]}],nativePromise:async(_plugin:string,_method:string,options:any)=>{
            if(options.operation!=='read')return {};
            w.originalReads++;
            await new Promise(r=>setTimeout(r,120));
            return {record:w.fixture,image:w.fixtureBase64,mime:'image/jpeg'};
        }};
    });
    await page.goto('/export-harness');
    const result=await page.evaluate(async()=>{
        const w=window as any;
        const {getOriginalBlob}=await import('/src/lib/db.ts');
        const {renderPhotoToCanvas,renderPhotoToBlob}=await import('/src/lib/canvas.ts');
        const {DEFAULT_SETTINGS}=await import('/src/lib/settings.ts');
        const source=document.createElement('canvas');source.width=3024;source.height=3408;
        const ctx=source.getContext('2d')!;
        ctx.fillStyle='#e02020';ctx.fillRect(0,0,1512,3408);
        ctx.fillStyle='#2020e0';ctx.fillRect(1512,0,1512,3408);
        w.fixtureBase64=source.toDataURL('image/jpeg',.92).split(',')[1];
        w.fixture={id:'test-photo',width:3024,height:3408,createdAtISO:'2026-01-01T00:00:00Z',timeMode:'now',timeValueISO:'2026-01-01T00:00:00Z',sourceName:'camera',fromFrontMirror:true,thumbUrl:''};
        const photo=w.fixture;
        const settings={...DEFAULT_SETTINGS,locationEnabled:false};
        const first=performance.now();
        await Promise.all([getOriginalBlob(photo),getOriginalBlob(photo)]);
        const coldRead=performance.now()-first;
        const preview=await renderPhotoToCanvas(photo,settings,1200);
        const second=performance.now();
        await getOriginalBlob(photo);
        const warmRead=performance.now()-second;
        const blob=await renderPhotoToBlob(photo,settings,'jpeg',.92);
        const bitmap=await createImageBitmap(blob);
        const out=document.createElement('canvas');out.width=2;out.height=1;
        const output=out.getContext('2d')!;output.drawImage(bitmap,0,1500,bitmap.width,1,0,0,2,1);
        const pixels=output.getImageData(0,0,2,1).data;
        const result={reads:w.originalReads,coldRead,warmRead,width:bitmap.width,height:bitmap.height,preview:Math.max(preview.width,preview.height),mirror:pixels[0]>pixels[2]&&pixels[6]>pixels[4]};
        bitmap.close();source.width=0;source.height=0;preview.width=0;preview.height=0;
        // Different object with the same ID must not reuse a possibly replaced image.
        await getOriginalBlob({...photo});
        // LRU limited to four original objects.
        for(let i=0;i<4;i++)await getOriginalBlob({...photo,id:'other-'+i});
        await getOriginalBlob(photo);
        return {...result,afterEviction:w.originalReads};
    });
    console.log('Export source benchmark (mock bridge):',JSON.stringify(result));
    expect(result.reads).toBe(1);
    expect(result.afterEviction).toBe(7);
    expect([result.width,result.height,result.preview]).toEqual([3024,3408,1200]);
    expect(result.mirror).toBe(true);
});


test('native binary original avoids base64 bridge, deduplicates and releases temp source',async({page})=>{
    await page.route('**/export-harness',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body>Binary fixture</body></html>'}));
    const fixture=Buffer.from([1,2,3,4,5,6,7,8]);
    await page.route('**/timestamp-export-source-fixture.jpg',route=>route.fulfill({contentType:'image/jpeg',body:fixture}));
    await page.addInitScript(()=>{
        const w=window as any;
        w.CapacitorCustomPlatform={name:'android'};
        w.sourceCalls=[];w.failBinary=false;
        w.Capacitor={convertFileSrc:(_path:string)=>location.origin+'/timestamp-export-source-fixture.jpg',PluginHeaders:[{name:'PhotoStorage',methods:[{name:'execute',rtype:'promise'}]}],nativePromise:async(_plugin:string,_method:string,options:any)=>{
            w.sourceCalls.push({operation:options.operation,binary:options.binary,path:options.nativePath});
            if(options.operation==='releaseSource')return {};
            if(options.operation==='read'&&options.binary)return {record:{id:options.id},nativePath:'/private/cache/timestamp-export-source-fixture.jpg',mime:'image/jpeg',size:w.failBinary?99:8};
            if(options.operation==='read')return {record:{id:options.id},image:'AQIDBAUGBwg=',mime:'image/jpeg'};
            return {};
        }};
    });
    await page.goto('/export-harness');
    const result=await page.evaluate(async()=>{
        const {getOriginalBlob}=await import('/src/lib/db.ts');
        const w=window as any;
        const photo={id:'binary-fixture',width:1,height:1} as any;
        const [a,b]=await Promise.all([getOriginalBlob(photo),getOriginalBlob(photo)]);
        const cached=await getOriginalBlob(photo);
        const first={same:a===b&&b===cached,bytes:Array.from(new Uint8Array(await a.arrayBuffer())),calls:w.sourceCalls.slice()};
        w.failBinary=true;
        const fallback=await getOriginalBlob({...photo,id:'fallback-fixture'});
        return {first,fallback:Array.from(new Uint8Array(await fallback.arrayBuffer())),calls:w.sourceCalls};
    });
    expect(result.first.same).toBe(true);
    expect(result.first.bytes).toEqual([...fixture]);
    expect(result.first.calls.map((c:any)=>c.operation)).toEqual(['read','releaseSource']);
    expect(result.first.calls[0].binary).toBe(true);
    expect(result.first.calls[1].path).toBe('/private/cache/timestamp-export-source-fixture.jpg');
    expect(result.fallback).toEqual([...fixture]);
    expect(result.calls.map((c:any)=>c.operation)).toEqual(['read','releaseSource','read','releaseSource','read']);
});


test('RAW JPEG direct reuse preserves bytes; changed quality size and metadata take render fallback',async({page})=>{
    await page.goto('/');
    const result=await page.evaluate(async()=>{
        const {renderPhotoToBlob}=await import('/src/lib/canvas.ts');
        const {DEFAULT_SETTINGS}=await import('/src/lib/settings.ts');
        const c=document.createElement('canvas');c.width=640;c.height=480;
        const ctx=c.getContext('2d')!;ctx.fillStyle='#27c055';ctx.fillRect(0,0,640,480);
        const source=await new Promise<Blob>(r=>c.toBlob(v=>r(v!),'image/jpeg',.92));
        const p={id:'raw',baseBlob:source,width:640,height:480,sourceJpegQuality:.92,createdAtISO:'2026-01-01T00:00:00Z',timeMode:'custom' as const,timeValueISO:'2026-01-01T00:00:00Z',sourceName:'fixture',fromFrontMirror:false,thumbUrl:''};
        const settings={...DEFAULT_SETTINGS,locationEnabled:false};
        const direct=await renderPhotoToBlob(p,settings,'jpeg',.92,'raw');
        const resized=await renderPhotoToBlob(p,{...settings,outputMode:'preset',presetSize:{w:300,h:200}},'jpeg',.92,'raw');
        const quality=await renderPhotoToBlob(p,settings,'jpeg',.8,'raw');
        const stamp=await renderPhotoToBlob(p,settings,'jpeg',.92,'stamp');
        // Insert an APP1 segment; it must never survive the direct path.
        const metadata=new Blob([source.slice(0,2),new Uint8Array([255,225,0,8,69,120,105,102,0,0]),source.slice(2)],{type:'image/jpeg'});
        const clean=await renderPhotoToBlob({...p,baseBlob:metadata},settings,'jpeg',.92,'raw');
        const bitmap=await createImageBitmap(resized);const dims=[bitmap.width,bitmap.height];bitmap.close();
        return {direct:direct===source,quality:quality!==source,stamp:stamp!==source,metadata:clean!==metadata,dims};
    });
    expect(result).toEqual({direct:true,quality:true,stamp:true,metadata:true,dims:[300,200]});
});

test('binary transport packet and completion, safe fallback and failure',async({page})=>{
    await page.goto('/');
    const result=await page.evaluate(async()=>{
        const {tryBinarySave}=await import('/src/lib/binaryExport.ts');
        const w=window as any;
        const blob=new Blob([new Uint8Array([255,216,255,217])],{type:'image/jpeg'});
        const name='TS_20261204_120000_001.jpg';
        const unavailable=await tryBinarySave(blob,name,blob.type);
        let packet:any;
        let mode='ok';
        w.timestampExportBinary={onmessage:null,postMessage(data:ArrayBuffer){
            const n=new DataView(data).getUint32(0);
            const info=JSON.parse(new TextDecoder().decode(new Uint8Array(data,4,n)));
            packet={info,bytes:Array.from(new Uint8Array(data,4+n))};
            if(mode==='throw')throw Error('unsupported');
            queueMicrotask(()=>w.timestampExportBinary.onmessage({data:JSON.stringify(mode==='error'?{id:info.id,error:'write failure'}:{id:info.id,uri:'content://test/1'})}));
        }};
        const uri=await tryBinarySave(blob,name,blob.type);
        mode='error';let rejected=false;
        try{await tryBinarySave(blob,name,blob.type);}catch{rejected=true;}
        mode='throw';const fallback=await tryBinarySave(blob,name,blob.type);
        return {unavailable:unavailable===undefined,uri,packet,rejected,fallback:fallback===undefined};
    });
    expect(result.unavailable).toBe(true);
    expect(result.uri).toBe('content://test/1');
    expect(result.packet.info.displayName).toBe('TS_20261204_120000_001.jpg');
    expect(result.packet.info.size).toBe(4);
    expect(result.packet.bytes).toEqual([255,216,255,217]);
    expect(result.rejected).toBe(true);expect(result.fallback).toBe(true);
});

test('batch waits for confirmed publication, keeps ordered successes and failed original',async({page})=>{
    await page.route('**/export-harness',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body>Batch fixture</body></html>'}));
    await page.addInitScript(()=>{
        const w=window as any;
        w.CapacitorCustomPlatform={name:'android'};
        w.Capacitor={PluginHeaders:[{name:'MediaStore',methods:[{name:'saveImage',rtype:'promise'}]}],nativePromise:async()=>{throw Error('Unexpected legacy fallback');}};
    });
    await page.goto('/export-harness');
    const result=await page.evaluate(async()=>{
        const {downloadAll}=await import('/src/lib/download.ts');
        const {DEFAULT_SETTINGS}=await import('/src/lib/settings.ts');
        const w=window as any;
        const c=document.createElement('canvas');c.width=480;c.height=640;
        c.getContext('2d')!.fillRect(0,0,480,640);
        const blob=await new Promise<Blob>(r=>c.toBlob(v=>r(v!),'image/jpeg',.92));
        let active=0,maxActive=0,completed=0;const progress:number[]=[];
        w.timestampExportBinary={onmessage:null,postMessage(data:ArrayBuffer){
            const n=new DataView(data).getUint32(0);const info=JSON.parse(new TextDecoder().decode(new Uint8Array(data,4,n)));
            active++;maxActive=Math.max(maxActive,active);
            const index=Number(info.displayName.match(/_(\d+)\.jpg$/)[1]);
            setTimeout(()=>{active--;completed++;w.timestampExportBinary.onmessage({data:JSON.stringify(index===2?{id:info.id,error:'failed'}:{id:info.id,uri:'content://test/'+index})});},index===1?100:20);
        }};
        const photos=Array.from({length:6},(_,i)=>({id:String(i),baseBlob:blob,width:480,height:640,sourceJpegQuality:.92,createdAtISO:'2026-01-01T00:00:00Z',timeMode:'custom' as const,timeValueISO:'2026-01-01T00:00:00Z',sourceName:'fixture',fromFrontMirror:false,thumbUrl:''}));
        const result=await downloadAll(photos,DEFAULT_SETTINGS,'jpeg',.92,(n)=>progress.push(n),'raw');
        return {result,active,maxActive,completed,progress};
    });
    expect(result.active).toBe(0);expect(result.completed).toBe(6);
    expect(result.maxActive).toBeLessThanOrEqual(2);
    expect(result.progress).toEqual([1,2,3,4,5,6]);
    expect(result.result).toEqual({method:'native-filesystem',success:false,confirmedIds:['0','2','3','4','5']});
});


test('offscreen stamped export matches original renderer and falls back safely',async({page})=>{
    await page.goto('/');
    const result=await page.evaluate(async()=>{
        const {renderPhotoToCanvas,renderPhotoToBlob}=await import('/src/lib/canvas.ts');
        const {DEFAULT_SETTINGS}=await import('/src/lib/settings.ts');
        const source=document.createElement('canvas');source.width=1440;source.height=1623;
        const ctx=source.getContext('2d')!;ctx.fillStyle='#4075ac';ctx.fillRect(0,0,source.width,source.height);
        ctx.fillStyle='#c08045';ctx.fillRect(300,400,900,1000);
        const blob=await new Promise<Blob>(r=>source.toBlob(b=>r(b!),'image/jpeg',.92));
        const photo={id:'stamp-compare',baseBlob:blob,width:1440,height:1623,createdAtISO:'2026-01-01T00:00:00Z',timeMode:'custom' as const,timeValueISO:'2026-01-01T00:00:00Z',sourceName:'fixture',fromFrontMirror:false,thumbUrl:'',remark:'\u0e17\u0e14\u0e2a\u0e2d\u0e1a Timestamp',locationLatitude:13.1,locationLongitude:100.1,locationDetails:{district:'\u0e40\u0e02\u0e15\u0e17\u0e14\u0e2a\u0e2d\u0e1a',province:'\u0e01\u0e23\u0e38\u0e07\u0e40\u0e17\u0e1e',subdistrict:null}};
        const settings={...DEFAULT_SETTINGS,locationEnabled:true,showRemark:true};
        const checks=[];
        for(const opts of [settings,{...settings,outputMode:'preset' as const,presetSize:{w:1080,h:1080},fitMode:'contain' as const}]){
            const before=await renderPhotoToCanvas(photo,opts);
            const after=await renderPhotoToBlob(photo,opts,'png',1);
            const bitmap=await createImageBitmap(after);
            const dest=document.createElement('canvas');dest.width=bitmap.width;dest.height=bitmap.height;
            const dc=dest.getContext('2d')!;dc.drawImage(bitmap,0,0);bitmap.close();
            const a=before.getContext('2d')!.getImageData(0,0,before.width,before.height).data;
            const b=dc.getImageData(0,0,dest.width,dest.height).data;
            let changed=0,max=0;for(let i=0;i<a.length;i++){const d=Math.abs(a[i]-b[i]);if(d)changed++;max=Math.max(max,d);}
            checks.push({dimensions:[dest.width,dest.height],changed,max,channels:a.length});
            before.width=before.height=dest.width=dest.height=0;
        }
        const original=OffscreenCanvas.prototype.convertToBlob;
        const transfer=OffscreenCanvas.prototype.transferToImageBitmap;
        let fallback:Blob;
        try{OffscreenCanvas.prototype.transferToImageBitmap=()=>{throw Error('fixture unsupported')};OffscreenCanvas.prototype.convertToBlob=async()=>{throw Error('fixture unsupported')};fallback=await renderPhotoToBlob(photo,settings,'jpeg',.92);}
        finally{OffscreenCanvas.prototype.convertToBlob=original;OffscreenCanvas.prototype.transferToImageBitmap=transfer;}
        return {checks,fallback:fallback!.type};
    });
    console.log('STAMP_PIXEL_COMPARISON '+JSON.stringify(result));
    expect(result.checks.map(c=>c.dimensions)).toEqual([[1440,1623],[1080,1080]]);
    for(const check of result.checks){expect(check.changed/check.channels).toBeLessThan(.002);expect(check.max).toBeLessThanOrEqual(20);}
    expect(result.fallback).toBe('image/jpeg');
});
