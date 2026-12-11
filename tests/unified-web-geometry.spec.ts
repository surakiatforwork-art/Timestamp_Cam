import {test,expect,chromium,webkit} from '@playwright/test';
for(const engine of ['chromium','webkit'] as const){
test('same image-space geometry and visible glyphs on '+engine,async()=>{
    test.setTimeout(120000);
    const browser=await (engine==='webkit'?webkit:chromium).launch();
    try{
        const ctx=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
        const page=await ctx.newPage();
        await page.addInitScript((engine)=>{
            localStorage.setItem('timestamp-cvs-camera-enabled',engine==='webkit'?'false':'true');
            // Deterministic black camera source with a visible colored reference patch.
            const canvas=document.createElement('canvas');canvas.width=640;canvas.height=480;
            const c=canvas.getContext('2d')!;c.fillStyle='#000';c.fillRect(0,0,640,480);
            c.fillStyle='#400000';c.fillRect(300,220,40,40);
            if(engine==='chromium'&&navigator.mediaDevices){
                Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{const stream=canvas.captureStream(15);setInterval(()=>{c.fillRect(300,220,40,40);},65);return stream;}});
                Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{value:async()=>[]});
            }
        },engine);
        await page.goto('http://127.0.0.1:4187/');
        const scenarios=[[1080,1440],[1080,1920],[1920,1080],[1080,1080],[1080,2340],[1000,1400]];
        for(const [w,h] of scenarios){
            await page.evaluate(([w,h])=>localStorage.setItem('timestamp-settings',JSON.stringify({outputMode:'preset',presetSize:{w,h},fitMode:'cover',locationEnabled:false,showRemark:true,defaultRemark:'LongUnbrokenAddress12345678901234567890123456789012345678901234567890',overlayFontFamily:'arialmt',fontMode:'fixed',fontFixedPx:64,timeFrame:{x:.1,y:.03,width:.8,height:.28},locationFrame:{x:.53,y:.35,width:.43,height:.5},timeTextAlignment:{horizontal:'right',vertical:'top'},locationTextAlignment:{horizontal:'right',vertical:'top'}})),[w,h]);
            await page.reload();
            if(engine==='chromium')await expect(page.locator('.live-overlay-output')).toHaveAttribute('data-output-width',String(w));
            else await expect(page.locator('.viewfinder')).toBeVisible();
            for(const [vw,vh] of [[320,568],[390,844],[768,1024],[1024,768]]){
                await page.setViewportSize({width:vw,height:vh});
                if(engine==='chromium')await expect.poll(()=>page.evaluate(()=>{
                    const f=document.querySelector('.viewfinder')!.getBoundingClientRect(),o=document.querySelector('.live-overlay-output')!.getBoundingClientRect(),s=document.querySelector('.camera-source')!.getBoundingClientRect();
                    return Math.max(...[o,s].flatMap(r=>[Math.abs(r.x-f.x),Math.abs(r.y-f.y),Math.abs(r.width-f.width),Math.abs(r.height-f.height)]));
                })).toBeLessThan(1);
                const result=await page.evaluate(async(engine)=>{
                    const {drawOverlayLayer,renderPhotoToCanvas,getLiveOutputGeometry,ensureOverlayFontReady,getPhotoOverlay,renderPhotoToBlob}=await import('/src/lib/canvas.ts');
                    const {loadSettings}=await import('/src/lib/settings.ts');
                    const settings=loadSettings(), {w,h}=settings.presetSize;
                    await ensureOverlayFontReady(64,settings.overlayFontFamily,settings.overlayFontWeight);
                    const frame=document.querySelector('.viewfinder')!.getBoundingClientRect();
                    const geometry=getLiveOutputGeometry(frame.width,frame.height,settings,true);
                    let live=document.querySelector<HTMLCanvasElement>('.live-overlay-location');
                    if(!live){
                        // WebKit for Windows cannot open the test camera; exercise
                        // the exact same geometry and raster renderer against its real layout.
                        live=document.createElement('canvas');
                        const density=Math.min(devicePixelRatio||1,2,900/Math.max(geometry.output.w,geometry.output.h));
                        const scale=Math.min(geometry.output.w*density/w,geometry.output.h*density/h);
                        live.width=Math.round(w*scale);live.height=Math.round(h*scale);
                        drawOverlayLayer(live.getContext('2d')!,live.width,live.height,w,h,scale,settings,['Remark : '+settings.defaultRemark],'location');
                    }
                    const bounds=(c:HTMLCanvasElement,region=0,end=1)=>{
                        const {width,height}=c,d=c.getContext('2d')!.getImageData(0,0,width,height).data;
                        let x0=width,y0=height,x1=-1,y1=-1,count=0;
                        for(let y=Math.floor(region*height);y<Math.ceil(end*height);y++)for(let x=0;x<width;x++){
                            const i=(y*width+x)*4;
                            if(d[i]>180&&d[i+1]>180&&d[i+2]>180&&d[i+3]>100){
                                x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);count++;
                            }
                        }
                        return {x0:x0/width,x1:x1/width,y0:y0/height,y1:y1/height,count};
                    };
                    const full=document.createElement('canvas');full.width=w;full.height=h;
                    drawOverlayLayer(full.getContext('2d')!,w,h,w,h,1,settings,['Remark : '+settings.defaultRemark],'location');
                    const reduced=document.createElement('canvas');reduced.width=Math.round(w*.4);reduced.height=Math.round(h*.4);
                    drawOverlayLayer(reduced.getContext('2d')!,reduced.width,reduced.height,w,h,.4,settings,['Remark : '+settings.defaultRemark],'location');
                    const image=document.createElement('canvas');image.width=640;image.height=480;
                    const baseBlob=await new Promise<Blob>(resolve=>image.toBlob(b=>resolve(b!),'image/png'));
                    const photo={id:'qa',width:640,height:480,baseBlob,thumbUrl:'',createdAtISO:new Date().toISOString(),timeValueISO:new Date().toISOString(),timeMode:'now',sourceName:'qa',fromFrontMirror:false,remark:settings.defaultRemark};
                    const exported=await renderPhotoToCanvas(photo,settings);
                    const preview=await renderPhotoToCanvas(photo,settings,600);
                    const expectedTime=document.createElement('canvas');expectedTime.width=w;expectedTime.height=h;
                    drawOverlayLayer(expectedTime.getContext('2d')!,w,h,w,h,1,settings,getPhotoOverlay(photo,settings).timeLines,'time');
                    const liveTime=document.querySelector<HTMLCanvasElement>('.live-overlay-time')||expectedTime;
                    const blob=await renderPhotoToBlob(photo,settings,'png',1);
                    const bitmap=await createImageBitmap(blob);const size=[bitmap.width,bitmap.height];bitmap.close();
                    return {live:bounds(live),full:bounds(full),reduced:bounds(reduced),exported:bounds(exported,.34),preview:bounds(preview,.34),ratio:frame.width/frame.height,size,time:[bounds(liveTime,0,.33),bounds(expectedTime,0,.33),bounds(exported,0,.33),bounds(preview,0,.33)]};
                },engine);
                expect(result.ratio).toBeCloseTo(w/h,2);
                expect(result.size).toEqual([w,h]);
                for(const b of result.time){
                    expect(b.count).toBeGreaterThan(0);
                    expect(b.x0).toBeGreaterThanOrEqual(.1-.012);
                    expect(b.x1).toBeLessThanOrEqual(.9+.012);
                    expect(b.y0).toBeGreaterThanOrEqual(.03-.012);
                    expect(b.y1).toBeLessThanOrEqual(.31+.012);
                }
                for(const b of result.time.slice(1))for(const k of ['x0','x1','y0','y1'] as const)
                    expect(Math.abs(b[k]-result.time[0][k])).toBeLessThan(.04);
                for(const b of [result.live,result.full,result.reduced,result.exported,result.preview]){
                    expect(b.count).toBeGreaterThan(0);
                    expect(b.x0).toBeGreaterThanOrEqual(.53-.012);
                    expect(b.x1).toBeLessThanOrEqual(.96+.012);
                    expect(b.y0).toBeGreaterThanOrEqual(.35-.012);
                    expect(b.y1).toBeLessThanOrEqual(.85+.012);
                }
                for(const k of ['x0','x1','y0','y1'] as const){
                    expect(Math.abs(result.live[k]-result.full[k])).toBeLessThan(.035);
                    expect(Math.abs(result.reduced[k]-result.full[k])).toBeLessThan(.015);
                    expect(Math.abs(result.exported[k]-result.full[k])).toBeLessThan(.015);
                    expect(Math.abs(result.preview[k]-result.full[k])).toBeLessThan(.02);
                }
            }
        }
        // Camera capture is exercised only in Chromium; Windows WebKit has no
        // working mock media stream. Its independent canvas and export tests above
        // still use the actual WebKit renderer and decoded PNG dimensions.
        if(engine==='chromium'){
            await page.locator('.shutter-btn').click();
            await expect(page.locator('.thumbnail')).toHaveCount(1);
            await page.locator('.thumbnail').click();
            await expect(page.locator('.active-preview-canvas')).toBeVisible();
            const ratio=await page.locator('.active-preview-canvas').evaluate((c:HTMLCanvasElement)=>c.width/c.height);
            expect(ratio).toBeCloseTo(1000/1400,2);
        }
        await ctx.close();
    }finally{await browser.close();}
});
}
