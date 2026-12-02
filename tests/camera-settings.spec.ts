import {test,expect,type Page} from '@playwright/test';

async function mockAndroid(page:Page,fail=false){
    await page.addInitScript(f=>{
        const w=window as any;
        w.CapacitorCustomPlatform={name:'android'};
        w.failNative=f;w.nativeStarts=0;
        w.Capacitor={PluginHeaders:[
            {name:'PhotoStorage',methods:[{name:'execute',rtype:'promise'}]},
            {name:'Camera',methods:[{name:'checkPermissions',rtype:'promise'}]},
            {name:'CameraCapabilities',methods:[{name:'scan',rtype:'promise'}]},
            {name:'SharedImages',methods:[{name:'takeNext',rtype:'promise'}]},
            {name:'DeviceFeedback',methods:[{name:'setShutterEnabled',rtype:'promise'}]},
        ],nativePromise:async(plugin:string,method:string)=>{
            if(plugin==='PhotoStorage')return {activeMigrated:true,migrated:true,ids:[]};
            if(plugin==='Camera')return {camera:'granted'};
            if(plugin==='CameraCapabilities')return {schema:1,scannedAt:Date.now(),cached:false,publicIds:[],cameras:[],physical:[],warnings:[]};
            return {};
        }};
    },fail);
    await page.route('**/src/lib/nativeCamera.ts*',route=>route.fulfill({contentType:'application/javascript',body:
        "export const nativeEnabled=s=>s.cameraEngine==='native'; export const nativeInputs=()=>[{id:'native:0',nativeId:'0',label:'Wide',facing:'environment',opticalZoom:1}]; export const nativeDimensions=()=>({width:3024,height:4032}); export const takeNativeJpeg=async()=>({}); export const nativeCamera={list:async()=>({ids:['0']}),start:async()=>{window.nativeStarts++;if(window.failNative)throw Error('camera unavailable');return {width:3024,height:4032,hasTorch:false}},stop:async()=>{},layout:async()=>{},setZoom:async()=>{},addListener:async(_,cb)=>{window.cameraError=cb;return {remove:async()=>{}}}};"
    }));
}
async function panel(page:Page){
    await page.locator('.topbar button').last().click();
    await page.locator('.topbar-more-panel button').first().click();
    await page.locator('.settings-category').last().click();
    await expect(page.locator('.camera-capabilities-panel')).toBeVisible();
}
test('Android defaults to CameraX and capture mode popup matches confirm theme',async({page})=>{
    await mockAndroid(page);
    await page.goto('/');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await panel(page);
    await expect(page.locator('#camera-engine-toggle')).toHaveAttribute('aria-checked','true');
    await expect(page.locator('.camera-capabilities-panel')).not.toContainText(/TEST|diagnostic/i);
    await page.locator('.camera-mode-trigger').click();
    await expect(page.locator('.camera-mode-card')).toBeVisible();
    await page.locator('.camera-mode-option').nth(1).click();
    await expect(page.locator('.camera-mode-trigger')).toContainText('\u0e04\u0e27\u0e32\u0e21\u0e25\u0e30\u0e40\u0e2d\u0e35\u0e22\u0e14\u0e2a\u0e39\u0e07');
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('timestamp-settings')!).nativeCaptureMode)).toBe('quality');
    await page.locator('.camera-mode-trigger').click();
    await page.evaluate(()=>window.dispatchEvent(new Event('native-app-back')));
    await expect(page.locator('.camera-mode-card')).toHaveCount(0);
    await expect(page.locator('.camera-capabilities-panel')).toBeVisible();
});
test('CameraX failure falls back to WebView and persists without retry loop',async({page})=>{
    await mockAndroid(page,true);
    await page.goto('/');
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('timestamp-settings')??'{}').cameraEngine)).toBe('webview');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await page.reload();
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    expect(await page.evaluate(()=>(window as any).nativeStarts)).toBe(0);
    await panel(page);
    await expect(page.locator('#camera-engine-toggle')).toHaveAttribute('aria-checked','false');
    await expect(page.locator('.camera-mode-trigger')).toHaveCount(0);
});
