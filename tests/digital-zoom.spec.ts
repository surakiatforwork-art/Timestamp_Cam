import {test,expect} from '@playwright/test';

test('digital zoom never changes selected lens and manual selection resets to 1x',async({page})=>{
    await page.addInitScript(()=>{
        const w=window as any;
        w.CapacitorCustomPlatform={name:'android'};
        w.Capacitor={PluginHeaders:[
            {name:'PhotoStorage',methods:[{name:'execute',rtype:'promise'}]},
            {name:'Camera',methods:[{name:'checkPermissions',rtype:'promise'}]},
            {name:'CameraCapabilities',methods:[{name:'scan',rtype:'promise'}]},
            {name:'SharedImages',methods:[{name:'takeNext',rtype:'promise'}]},
            {name:'DeviceFeedback',methods:[{name:'setShutterEnabled',rtype:'promise'}]},
        ],nativePromise:async(plugin:string)=>{
            if(plugin==='PhotoStorage')return {activeMigrated:true,migrated:true,ids:[]};
            if(plugin==='Camera')return {camera:'granted'};
            if(plugin==='CameraCapabilities')return {schema:1,scannedAt:Date.now(),cached:false,publicIds:[],cameras:[],physical:[],warnings:[]};
            return {};
        }};
    });
    await page.route('**/src/lib/nativeCamera.ts*',route=>route.fulfill({contentType:'application/javascript',body:
        "const calls=window.zoomCalls=[]; export const nativeEnabled=()=>true; export const nativeInputs=()=>[{id:'native:0',nativeId:'0',label:'Wide',facing:'environment',opticalZoom:1},{id:'native:50',nativeId:'50',label:'Tele',facing:'environment',opticalZoom:2},{id:'native:2',nativeId:'2',label:'Front',facing:'user',opticalZoom:1}]; export const nativeDimensions=()=>({width:3024,height:4032}); export const takeNativeJpeg=async()=>({}); export const nativeCamera={list:async()=>({ids:['0','50','2']}),snapshot:async()=>({dataUrl:'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2240%22 height=%2240%22%3E%3Crect width=%2240%22 height=%2240%22 fill=%22green%22/%3E%3C/svg%3E'}),start:async(o)=>{calls.push(['start',o.id]);if(calls.filter(a=>a[0]==='start').length>1)await new Promise(r=>setTimeout(r,750));return {width:3024,height:4032,hasTorch:false,zoomMax:o.id==='50'?2.5:8}},stop:async()=>{},layout:async()=>{},setZoom:async(o)=>{calls.push(['zoom',o.zoom])},addListener:async()=>({remove:async()=>{}})};"
    }));
    await page.goto('/');
    const shutter=page.locator('.shutter-btn'),zoom=page.locator('.camera-zoom-indicator'),lens=page.locator('.camera-lens-select');
    await expect(shutter).toBeEnabled();
    await expect(lens).toHaveAttribute('data-active-camera','native:0');
    const starts=()=>page.evaluate(()=>(window as any).zoomCalls.filter((a:any[])=>a[0]==='start'));
    const before=(await starts()).length;
    await expect(zoom).toHaveText('1.0×');
    for(const value of ['2.0×','3.0×','1.0×']){
        await zoom.click();await expect(zoom).toHaveText(value);
        await expect(lens).toHaveAttribute('data-active-camera','native:0');
    }
    expect(await starts()).toHaveLength(before);
    await lens.click();await page.locator('[data-camera-id="native:50"]').click();
    await expect(page.locator('.camera-switch-transition img')).toBeVisible();
    await expect(shutter).toBeDisabled();
    await expect(page.locator('.viewfinder-hint')).toHaveCount(0);
    await expect(shutter).toBeEnabled();await expect(lens).toHaveAttribute('data-active-camera','native:50');
    await expect(zoom).toHaveText('1.0×');
    const after=(await starts()).length;
    for(const value of ['2.0×','2.5×','1.0×']){
        await zoom.click();await expect(zoom).toHaveText(value);
        await expect(lens).toHaveAttribute('data-active-camera','native:50');
    }
    expect(await starts()).toHaveLength(after);
    await expect(page.locator('.camera-switch-transition')).toHaveCount(0);
    await page.locator('.capture-side-btn').last().click();
    await expect(page.locator('.camera-switch-transition img')).toBeVisible();
    await expect(shutter).toBeDisabled();
    await expect(shutter).toBeEnabled();
    await expect(page.locator('.camera-switch-transition')).toHaveCount(0);
    expect((await starts()).at(-1)).toEqual(['start','2']);
});
