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
