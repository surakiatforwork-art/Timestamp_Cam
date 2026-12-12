import {test,expect,chromium,webkit,type Page} from '@playwright/test';

async function installIOSMock(page:Page){
    await page.addInitScript(()=>{
            const win=window as any;
            win.CapacitorCustomPlatform={name:'ios'};
            const qa=win.iosQA={permission:'granted',starts:0,stops:0,snapshots:0,startIds:[] as string[],layouts:[],captures:[],saveAttempts:0,activeWrites:0,maxWrites:0,failSaveAt:0,releases:0,failStore:false,failedCaptures:0,savedCaptures:0};
            window.addEventListener('timestamp-capture-failed',()=>qa.failedCaptures++);
            window.addEventListener('timestamp-capture-saved',()=>qa.savedCaptures++);
            const add=IDBObjectStore.prototype.add;
            IDBObjectStore.prototype.add=function(...args:Parameters<IDBObjectStore['add']>){
                if(qa.failStore&&this.name==='photos')throw new DOMException('Injected storage write failure','QuotaExceededError');
                return add.apply(this,args);
            };
            const metadata=(id:string,facing:string)=>({id,facing,focalLengthsMm:[28],sensorWidthMm:36,sensorHeightMm:24,flash:facing==='environment',physicalIds:[],afModes:[],fpsRanges:[],previewSizes:[],jpegSizes:[]});
            const methods:Record<string,string[]>={
                Camera:['checkPermissions','requestPermissions'],
                CameraCapabilities:['scan','invalidate'],
                NativeCamera:['list','start','stop','layout','snapshot','capture','release','focus','setZoom','setTorch','setExposure','finishGestureCycle','setGestureActive','addListener','removeListener'],
                DeviceFeedback:['setShutterEnabled','setCameraKeepScreenOn','vibrate'],
                MediaStore:['saveImage']
            };
            win.Capacitor={
                PluginHeaders:Object.entries(methods).map(([name,ms])=>({name,methods:ms.map(name=>({name,rtype:name==='addListener'?'callback':'promise'}))})),
                convertFileSrc:(p:string)=>p,
                nativeCallback:async()=>String(Math.random()),
                nativePromise:async(plugin:string,method:string,o:any)=>{
                    if(plugin==='Camera')return {camera:qa.permission,photos:'granted'};
                    if(plugin==='CameraCapabilities'&&method==='scan')return {schema:1,scannedAt:Date.now(),cached:false,publicIds:['rear','front'],cameras:[metadata('rear','environment'),metadata('front','user')],physical:[],warnings:[]};
                    if(plugin==='NativeCamera'){
                        if(method==='list')return {ids:['rear','front']};
                        if(method==='snapshot'){qa.snapshots++;throw Error('iOS switch must not request a snapshot');}
                        if(method==='start'){qa.starts++;qa.startIds.push(o.id);await new Promise(r=>setTimeout(r,75));return {width:1080,height:1440,hasTorch:true,gestureAvailable:false,zoomMax:3,exposureMin:-3,exposureMax:3,exposureStep:1/3,exposureIndex:0};}
                        if(method==='stop'){qa.stops++;return {};}
                        if(method==='layout'){qa.layouts.push(o);return {};}
                        if(method==='capture'){
                            qa.captures.push(o);
                            const h=Math.round(Math.min(480,640/o.aspect)),w=Math.round(h*o.aspect);
                            const c=document.createElement('canvas');c.width=w;c.height=h;
                            c.getContext('2d')!.fillRect(0,0,w,h);
                            const path=URL.createObjectURL(await new Promise<Blob>(r=>c.toBlob(b=>r(b!),'image/jpeg',.92)));c.width=0;c.height=0;
                            return {path,width:w,height:h};
                        }
                        if(method==='release'){qa.releases++;URL.revokeObjectURL(o.path);return {};} if(method==='setExposure')return {index:o.index};
                        if(method==='setGestureActive')return {active:o.active};
                        return {};
                    }
                    if(plugin==='MediaStore'&&method==='saveImage'){
                        const attempt=++qa.saveAttempts;qa.activeWrites++;qa.maxWrites=Math.max(qa.maxWrites,qa.activeWrites);
                        try{await new Promise(r=>setTimeout(r,40));if(attempt===qa.failSaveAt)throw Error('Photos permission denied');return {uri:'photo-'+attempt};}
                        finally{qa.activeWrites--;}
                    }
                    return {};
                }
            };
        });
}

for(const engine of ['chromium','webkit'] as const){
test('iOS bridge contract, camera geometry, resume and export safety '+engine,async()=>{
    test.setTimeout(150000);
    const browser=await (engine==='webkit'?webkit:chromium).launch();
    try{
        const context=await browser.newContext({viewport:{width:414,height:736},deviceScaleFactor:2,isMobile:true,hasTouch:true});
        const page=await context.newPage(); page.on('console',msg=>{if(msg.type()==='error'||msg.text().includes('Capture')||msg.text().includes('Photo added'))console.log(engine,msg.text());}); page.on('pageerror',e=>console.log(engine,'pageerror',e.message));
        await installIOSMock(page);
        await page.goto('http://127.0.0.1:4187/');
        const ratios=[[720,960],[720,1280],[1280,720],[720,720],[720,1560],[700,1000]];
        let cases=0;
        for(const [w,h] of ratios){
            for(const fitMode of ['cover','contain']){
                await page.evaluate(({w,h,fitMode})=>localStorage.setItem('timestamp-settings',JSON.stringify({
                    cameraEngine:'native',outputMode:'preset',presetSize:{w,h},fitMode,locationEnabled:false,showRemark:true,defaultRemark:'LongUnbrokenAddress123456789012345678901234567890',fontMode:'fixed',fontFixedPx:48,locationFrame:{x:.46,y:.32,width:.5,height:.6},timeFrame:{x:.08,y:.02,width:.9,height:.25},gestureRecognitionEnabled:false
                })),{w,h,fitMode});
                await page.reload();
                await expect(page.locator('.live-overlay-output')).toHaveAttribute('data-output-width',String(w));
                for(const [width,height] of [[320,568],[414,736],[390,844],[768,1024]]){
                    await page.setViewportSize({width,height});
                    await expect.poll(()=>page.evaluate(()=>{
                        const q=(window as any).iosQA;
                        const o=document.querySelector('.live-overlay-output')!.getBoundingClientRect();
                        const s=document.querySelector('.camera-source')!.getBoundingClientRect();
                        const f=document.querySelector('.viewfinder')!.getBoundingClientRect();
                        const l=q.layouts.filter((x:any)=>x.visible).at(-1);
                        return l?Math.max(Math.abs(o.width-f.width),Math.abs(o.height-f.height),Math.abs(o.x-f.x),Math.abs(o.y-f.y),Math.abs(l.x-s.x),Math.abs(l.y-s.y),Math.abs(l.width-s.width),Math.abs(l.height-s.height),l.coordinateSpace==='css'?0:100):100;
                    })).toBeLessThan(1);
                    const m=await page.evaluate(()=>{
                        const f=document.querySelector('.viewfinder')!.getBoundingClientRect(),s=document.querySelector('.camera-source')!.getBoundingClientRect(),button=document.querySelector('.shutter-btn')!.getBoundingClientRect();
                        return {frame:f.width/f.height,source:s.width/s.height,bottom:button.bottom,viewport:innerHeight};
                    });
                    expect(m.frame).toBeCloseTo(w/h,2);
                    expect(m.source).toBeCloseTo(fitMode==='contain'?.75:w/h,2);
                    expect(m.bottom).toBeLessThanOrEqual(m.viewport+1);
                    cases++;
                }
                const pixels=await page.evaluate(async()=>{
                    const {renderPhotoToCanvas,renderPhotoToBlob}=await import('/src/lib/canvas.ts');
                    const {loadSettings}=await import('/src/lib/settings.ts');
                    const settings=loadSettings();
                    const c=document.createElement('canvas');c.width=640;c.height=480;c.getContext('2d')!.fillRect(0,0,640,480);
                    const blob=await new Promise<Blob>(r=>c.toBlob(b=>r(b!),'image/png'));
                    const p={id:'fixture',baseBlob:blob,thumbUrl:'',width:640,height:480,createdAtISO:new Date().toISOString(),timeValueISO:new Date().toISOString(),timeMode:'now',sourceName:'qa',fromFrontMirror:false,remark:settings.defaultRemark} as const;
                    const b=await renderPhotoToCanvas(p,settings);
                    const file=await renderPhotoToBlob(p,settings,'png',1);
                    const bitmap=await createImageBitmap(file);const size=[bitmap.width,bitmap.height];bitmap.close();
                    const bounds=(canvas:HTMLCanvasElement,from:number)=>{
                        const {width:w,height:h}=canvas,data=canvas.getContext('2d')!.getImageData(0,0,w,h).data;
                        let x0=w,y0=h,x1=-1,y1=-1,count=0;
                        for(let y=Math.floor(h*from);y<h;y++)for(let x=0;x<w;x++){const i=(y*w+x)*4;if(data[i]>180&&data[i+1]>180&&data[i+2]>180&&data[i+3]>100){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);count++;}}
                        return {x0:x0/w,x1:x1/w,y0:y0/h,y1:y1/h,count};
                    };
                    const live=bounds(document.querySelector<HTMLCanvasElement>('.live-overlay-location')!,0),out=bounds(b,.31);
                    b.width=0;b.height=0;c.width=0;c.height=0;
                    return {live,out,size};
                });
                expect(pixels.size).toEqual([w,h]);
                for(const k of ['x0','x1','y0','y1'] as const)expect(Math.abs(pixels.live[k]-pixels.out[k])).toBeLessThan(.04);
                expect(pixels.live.count).toBeGreaterThan(0);
                expect(pixels.live.x1).toBeLessThanOrEqual(.97);
            }
        }
        // Native bridge response uses the same source aspect and captures to the library.
        await page.evaluate(()=>(window as any).iosQA.failStore=true);
        await page.locator('.shutter-btn').click();
        await expect.poll(()=>page.evaluate(()=>(window as any).iosQA.failedCaptures)).toBe(1);
        expect(await page.evaluate(()=>(window as any).iosQA.releases)).toBe(0);
        await expect(page.locator('.thumbnail')).toHaveCount(0);
        await page.evaluate(()=>(window as any).iosQA.failStore=false);
        await expect(page.locator('.shutter-btn')).toBeEnabled();
        await page.locator('.shutter-btn').click();
        await expect.poll(()=>page.evaluate(()=>{const q=(window as any).iosQA;return q.savedCaptures+q.failedCaptures;})).toBe(2);
        const stored=await page.evaluate(()=>(window as any).iosQA.savedCaptures===1);
        if(stored){
            await expect(page.locator('.thumbnail')).toHaveCount(1);
            await expect.poll(()=>page.evaluate(()=>(window as any).iosQA.releases)).toBe(1);
        }else{
            await expect(page.locator('.thumbnail')).toHaveCount(0);
            expect(await page.evaluate(()=>(window as any).iosQA.releases)).toBe(0);
            console.log(engine+' storage compatibility BLOCKED: genuine Blob write failed; both staged captures retained');
        }
        // Record the compatibility failure without preventing the remaining checks.
        expect.soft(stored,'Normal iOS library Blob write must succeed before release').toBe(true);
        const aspect=await page.evaluate(()=>(window as any).iosQA.captures.at(-1).aspect);
        expect(aspect).toBeCloseTo(.75,3);
        const before=await page.evaluate(()=>(window as any).iosQA.starts);
        await page.evaluate(()=>{window.dispatchEvent(new Event('native-app-pause'));window.dispatchEvent(new Event('native-app-resume'));});
        await expect.poll(()=>page.evaluate(()=>(window as any).iosQA.starts)).toBeGreaterThan(before);
        await expect(page.locator('.shutter-btn')).toBeEnabled();
        // An interrupted resume must not start a camera while suspended.
        const resumed=await page.evaluate(()=>(window as any).iosQA.starts);
        await page.evaluate(()=>{window.dispatchEvent(new Event('native-app-pause'));window.dispatchEvent(new Event('native-app-resume'));window.dispatchEvent(new Event('native-app-pause'));});
        await page.waitForTimeout(450);
        expect(await page.evaluate(()=>(window as any).iosQA.starts)).toBe(resumed);
        await page.evaluate(()=>window.dispatchEvent(new Event('native-app-resume')));
        await expect(page.locator('.shutter-btn')).toBeEnabled();
        // Partial PhotoKit failure: only acknowledged photos may be trashed.
        const saving=await page.evaluate(async()=>{
            const q=(window as any).iosQA;
            const {downloadAll}=await import('/src/lib/download.ts');
            const {finishDownload}=await import('/src/lib/downloadCleanup.ts');
            const {loadSettings}=await import('/src/lib/settings.ts');
            const c=document.createElement('canvas');c.width=360;c.height=480;c.getContext('2d')!.fillRect(0,0,360,480);
            const baseBlob=await new Promise<Blob>(r=>c.toBlob(b=>r(b!),'image/jpeg',.92));
            c.width=0;c.height=0;
            const p={baseBlob,width:360,height:480,createdAtISO:new Date().toISOString(),timeValueISO:new Date().toISOString(),timeMode:'now',sourceName:'qa',fromFrontMirror:false} as const;
            const photos=['a','b','c'].map(id=>({...p,id,thumbUrl:''}));
            q.saveAttempts=0;q.failSaveAt=2;q.maxWrites=0;
            const result=await downloadAll(photos,loadSettings(),'jpeg',.92,()=>{},'stamp');
            let moved:string[]=[];
            await finishDownload(result,3,true,async ids=>{moved=ids;return ids.length;},()=>{});
            return {result,moved,maxWrites:q.maxWrites};
        });
        expect(saving.result.confirmedIds).toEqual(['a','c']);
        expect(saving.result.success).toBe(false);
        expect(saving.moved).toEqual(['a','c']);
        expect(saving.maxWrites).toBe(1);
        console.log(engine+' '+cases+' geometry combinations, failed-capture retention, mock native resume, export failure isolation');
        await context.close();
    }finally{await browser.close();}
});
}

for(const engine of ['chromium','webkit'] as const){
test('iOS reported alpha regressions: right-aligned stamp and camera switch '+engine,async()=>{
    test.setTimeout(120000);
    const browser=await (engine==='webkit'?webkit:chromium).launch();
    try{
        for(const dpr of [2,3]){
            const ctx=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:dpr,isMobile:true,hasTouch:true});
            const page=await ctx.newPage();
            const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
            await installIOSMock(page);
            await page.addInitScript(()=>{
                localStorage.setItem('timestamp-settings',JSON.stringify({
                    cameraEngine:'native',outputMode:'preset',presetSize:{w:1080,h:1440},fitMode:'cover',
                    locationEnabled:false,showRemark:true,defaultRemark:'ทดสอบลายน้ำภาษาไทย ข้อความยาวมากที่ขอบด้านขวา 12345678901234567890',
                    gestureRecognitionEnabled:false
                }));
            });
            await page.goto('http://127.0.0.1:4187/');
            const button=page.getByTitle('สลับกล้อง',{exact:true});
            await expect(button).toBeEnabled();
            for(let i=0;i<10;i++){
                const before=await page.evaluate(()=>(window as any).iosQA.starts);
                await button.evaluate(b=>{(b as HTMLButtonElement).click();(b as HTMLButtonElement).click();});
                await expect.poll(()=>page.evaluate(()=>(window as any).iosQA.starts)).toBe(before+1);
                await expect(button).toBeEnabled();
                expect(await page.evaluate(()=>(window as any).iosQA.startIds.at(-1))).toBe(i%2===0?'front':'rear');
            }
            expect(await page.evaluate(()=>(window as any).iosQA.snapshots)).toBe(0);
            for(const [width,height] of [[320,568],[414,736],[390,844],[768,1024]]){
                await page.setViewportSize({width,height});
                const result=await page.evaluate(async()=>{
                    const {loadSettings}=await import('/src/lib/settings.ts');
                    const {drawOverlayLayer}=await import('/src/lib/canvas.ts');
                    const settings=loadSettings();
                    const lines=['12 ธ.ค. 2026 14:21:59','ข้อความทดสอบด้านขวา 12345678901234567890'];
                    const bounds=(c:HTMLCanvasElement)=>{
                        const w=c.width,h=c.height,data=c.getContext('2d')!.getImageData(0,0,w,h).data;
                        let left=w,right=-1,top=h,bottom=-1,count=0;
                        for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*w+x)*4;if(data[i]>180&&data[i+1]>180&&data[i+2]>180&&data[i+3]>100){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);count++;}}
                        return {left:left/w,right:right/w,top:top/h,bottom:bottom/h,count};
                    };
                    const f=document.querySelector('.viewfinder')!.getBoundingClientRect(),o=document.querySelector('.live-overlay-output')!.getBoundingClientRect();
                    const w=settings.presetSize.w,h=settings.presetSize.h;
                    const draw=(cw:number,ch:number,layer:'time'|'location')=>{
                        const c=document.createElement('canvas');c.width=cw;c.height=ch;
                        drawOverlayLayer(c.getContext('2d')!,cw,ch,w,h,cw/w,settings,lines,layer);
                        const b=bounds(c);c.width=0;c.height=0;return b;
                    };
                    const r=Math.min(o.width/w,o.height/h)*Math.min(devicePixelRatio,2);
                    const reduced=[Math.max(1,Math.round(w*r)),Math.max(1,Math.round(h*r))];
                    return {delta:Math.max(Math.abs(f.x-o.x),Math.abs(f.y-o.y),Math.abs(f.width-o.width),Math.abs(f.height-o.height)),
                        checks:(['time','location'] as const).map(layer=>({frame:layer==='time'?settings.timeFrame:settings.locationFrame,full:draw(w,h,layer),small:draw(reduced[0],reduced[1],layer)}))};
                });
                expect(result.delta).toBeLessThan(1);
                for(const {frame,full,small} of result.checks){
                    for(const b of [full,small]){
                        expect(b.count).toBeGreaterThan(0);
                        expect(b.right).toBeLessThanOrEqual(frame.x+frame.width);
                        expect(b.left).toBeGreaterThanOrEqual(frame.x-.015);
                        expect(b.bottom).toBeLessThanOrEqual(frame.y+frame.height+.015);
                    }
                    for(const k of ['left','right','top','bottom'] as const)expect(Math.abs(full[k]-small[k])).toBeLessThan(.025);
                }
            }
            expect(errors).toEqual([]);
            await ctx.close();
        }
    }finally{await browser.close();}
});
}
