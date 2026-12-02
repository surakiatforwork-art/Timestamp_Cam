import { test, expect } from '@playwright/test';

test('capability classification uses focal length and sensor, not camera IDs or digital zoom', async ({page})=>{
    await page.goto('/');
    const result=await page.evaluate(async()=>{
        const m=await import('/src/lib/cameraCapabilities.ts');
        const camera=(id:string,eq:number,physicalIds:string[]=[])=>({id,facing:'environment' as const,focalLengthsMm:[eq/Math.hypot(36,24)*Math.hypot(6.4,4.8)],sensorWidthMm:6.4,sensorHeightMm:4.8,physicalIds,zoomMin:1,zoomMax:50,flash:true,afModes:[],fpsRanges:[],previewSizes:[],jpegSizes:[]});
        const wide=camera('99',26),tele=camera('0',75),ultra=camera('8',13),logical=camera('3',26,['a','b']),missing={...wide,sensorWidthMm:undefined};
        const multi={...wide,focalLengthsMm:[2,5]};
        const front={id:'f',label:'front',facing:'user' as const},rear={id:'r',label:'rear',facing:'environment' as const};
        const input=(cameras:any[],warnings:string[]=[])=>({schema:1,scannedAt:Date.now(),cached:false,publicIds:cameras.map(c=>c.id),cameras,physical:[],warnings});
        return {classes:[wide,tele,ultra,logical,missing,multi].map(m.classifyLens),eq:m.equivalentFocalLength(wide),
            selector:[m.hasAdditionalWebInputs([rear]),m.hasAdditionalWebInputs([front,rear]),m.hasAdditionalWebInputs([front,rear,{...rear,id:'r2'}]),m.hasAdditionalWebInputs([front,{id:'other',label:'unknown'}])],
            candidates:[m.nativeCandidate(input([wide]),[front,rear]),m.nativeCandidate(input([wide,tele]),[front,rear]),m.nativeCandidate(input([logical]),[front,rear]),m.nativeCandidate(input([logical],['partial']),[front,rear])]};
    });
    expect(result.classes).toEqual(['wide','telephoto','ultrawide','unknown','unknown','unknown']);
    expect(result.eq).toBeCloseTo(26,6);
    expect(result.selector).toEqual([false,false,true,true]);
    expect(result.candidates).toEqual([false,true,true,false]);
});
test('camera scan is optional and cached without starting another stream',async({page})=>{
    await page.route('**/camera-harness',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body>camera harness</body></html>'}));
    await page.addInitScript(()=>{
        const w=window as any;
        w.CapacitorCustomPlatform={name:'android'};
        w.scanCalls=[];
        w.Capacitor={PluginHeaders:[{name:'CameraCapabilities',methods:[{name:'scan',rtype:'promise'},{name:'invalidate',rtype:'promise'}]}],
            nativePromise:async(_plugin:string,method:string,options:any)=>{
                w.scanCalls.push({method,force:options?.force});
                if(method==='invalidate')return {};
                return {schema:1,scannedAt:Date.now(),cached:!options.force,publicIds:['0'],cameras:[],physical:[],warnings:[]};
            }};
    });
    await page.goto('/camera-harness');
    const result=await page.evaluate(async()=>{
        const m=await import('/src/lib/cameraCapabilities.ts');
        await Promise.all([m.refreshCapabilities(),m.refreshCapabilities()]);
        await m.refreshCapabilities();
        await m.refreshCapabilities(true);
        await m.invalidateCapabilities();
        await m.refreshCapabilities();
        return (window as any).scanCalls;
    });
    expect(result).toEqual([{method:'scan',force:false},{method:'scan',force:true},{method:'invalidate'},{method:'scan',force:false}]);
});

test('hybrid zoom uses indexed optical metadata, switches both ways and rejects partial mapping',async({page})=>{
    await page.goto('/');
    const result=await page.evaluate(async()=>{
        const m=await import('/src/lib/cameraCapabilities.ts');
        const cam=(id:string,facing:string,f:number,w:number,h:number)=>({id,facing,focalLengthsMm:[f],sensorWidthMm:w,sensorHeightMm:h,physicalIds:[],flash:true,afModes:[],fpsRanges:[],previewSizes:[],jpegSizes:[]});
        const cameras=[cam('0','environment',4.3,5.645,4.234),cam('1','user',2.92,3.2208,2.4156),cam('2','user',2.92,3.982,2.987),cam('50','environment',6,4.032,3.024)];
        const inventory={schema:1,scannedAt:Date.now(),cached:false,publicIds:cameras.map(c=>c.id),cameras,physical:[],warnings:[]};
        const inputs=[{id:'tele',label:'tele',sourceLabel:'camera 3, facing back',facing:'environment'},{id:'front1',label:'front1',sourceLabel:'camera 1, facing front',facing:'user'},{id:'main',label:'main',sourceLabel:'camera 0, facing back',facing:'environment'},{id:'front2',label:'front2',sourceLabel:'camera 2, facing front',facing:'user'}] as const;
        const enriched=m.enrichCameraInputs([...inputs],inventory as any);
        return {
            main:m.primaryInput(enriched,'environment')?.id,
            zooms:[m.zoomInput(enriched,'environment',1.9,'main')?.id,m.zoomInput(enriched,'environment',2,'main')?.id,m.zoomInput(enriched,'environment',3,'tele')?.id,m.zoomInput(enriched,'environment',1.97,'tele')?.id,m.zoomInput(enriched,'environment',1.9,'tele')?.id],
            ratios:enriched.filter(i=>i.facing==='environment').map(i=>[i.nativeId,i.opticalZoom]),
            partial:m.enrichCameraInputs([...inputs].slice(0,3),inventory as any).every(i=>i.opticalZoom===undefined),
            bad:m.enrichCameraInputs([...inputs],{...inventory,warnings:['partial']} as any).every(i=>i.opticalZoom===undefined)
        };
    });
    expect(result).toEqual({main:'main',zooms:['main','tele','tele','tele','main'],ratios:[['50',2],['0',1]],partial:true,bad:true});
});

test('widest startup policy is independent of the 1x reference and camera order on both sides', async({page})=>{
    await page.goto('/');
    const result=await page.evaluate(async()=>{
        const m=await import('/src/lib/cameraCapabilities.ts');
        const cam=(id:string,facing:string,eq:number)=>({id,facing,focalLengthsMm:[eq/Math.hypot(36,24)*8],sensorWidthMm:6.4,sensorHeightMm:4.8,physicalIds:[],flash:true,afModes:[],fpsRanges:[],previewSizes:[],jpegSizes:[]});
        const cameras=[cam('8','environment',52),cam('1','user',40),cam('99','environment',26),cam('4','user',32),cam('0','environment',13)];
        const inventory={schema:1,scannedAt:Date.now(),cached:false,publicIds:cameras.map(c=>c.id),cameras,physical:[],warnings:[]};
        const inputs=cameras.map((c,i)=>({id:c.id,label:c.id,sourceLabel:'camera '+i+', facing '+(c.facing==='user'?'front':'back'),facing:c.facing})).reverse();
        const enriched=m.enrichCameraInputs(inputs as any,inventory as any);
        return {rear:m.widestInput(enriched,'environment')?.id,front:m.widestInput(enriched,'user')?.id,main:m.primaryInput(enriched,'environment')?.id,ultra:m.widestInput(enriched,'environment')?.opticalZoom,partial:m.widestInput(m.enrichCameraInputs(inputs.slice(1) as any,inventory as any),'environment')?.id??null,
          noMain:m.widestInput(m.enrichCameraInputs([{id:'a',label:'a',sourceLabel:'camera 0, facing front',facing:'user'},{id:'b',label:'b',sourceLabel:'camera 1, facing front',facing:'user'}],{...inventory,publicIds:['a','b'],cameras:[cam('a','user',41),cam('b','user',38)]} as any),'user')?.id};
    });
    expect(result).toEqual({rear:'0',front:'4',main:'99',ultra:0.5,partial:null,noMain:'b'});
});
