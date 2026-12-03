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
