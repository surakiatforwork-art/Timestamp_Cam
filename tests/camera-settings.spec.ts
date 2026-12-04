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
        "export const nativeEnabled=s=>s.cameraEngine==='native'; export const nativeInputs=()=>[{id:'native:0',nativeId:'0',label:'Wide',facing:'environment',opticalZoom:1}]; export const nativeDimensions=()=>({width:3024,height:4032}); export const takeNativeJpeg=async()=>({}); export const nativeCamera={list:async()=>({ids:['0']}),start:async()=>{window.nativeStarts++;if(window.failNative)throw Error('camera unavailable');return {width:3024,height:4032,hasTorch:false,gestureAvailable:true}},finishGestureCycle:async()=>{},setGestureActive:async(o)=>{window.gestureConfig=o;return o},stop:async()=>{},layout:async()=>{},setZoom:async()=>{},addListener:async(_,cb)=>{window.cameraError=cb;return {remove:async()=>{}}}};"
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

test('gesture confidence defaults to 35, persists 20 to 90, and reaches the native bridge',async({page})=>{
    await mockAndroid(page);
    await page.goto('/');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await panel(page);
    const toggle=page.locator('#gesture-recognition-toggle'),range=page.locator('#gesture-confidence-slider');
    await expect(toggle).toHaveAttribute('aria-checked','true');
    await expect(range).toHaveValue('35');
    await toggle.click();
    await expect(range).toHaveCount(0);
    await toggle.click();
    await expect(range).toHaveAttribute('min','20');
    await expect(range).toHaveAttribute('max','90');
    await range.fill('20');
    await expect(page.locator('.gesture-confidence-setting').filter({has:page.locator('#gesture-confidence-slider')}).locator('.gesture-confidence-value')).toHaveText('20%');
    await range.fill('90');
    await expect(page.locator('.gesture-confidence-setting').filter({has:page.locator('#gesture-confidence-slider')}).locator('.gesture-confidence-value')).toHaveText('90%');
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('timestamp-settings')!).gestureConfidencePercent)).toBe(90);
    await page.reload();
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await expect.poll(()=>page.evaluate(()=>(window as any).gestureConfig?.confidencePercent)).toBe(90);
    await panel(page);
    await expect(range).toHaveValue('90');
    await range.fill('20');
    await page.evaluate(()=>{window.dispatchEvent(new Event('native-app-back'));});
    await page.evaluate(()=>{window.dispatchEvent(new Event('native-app-back'));});
    await expect.poll(()=>page.evaluate(()=>(window as any).gestureConfig?.confidencePercent)).toBe(20);
});

test('gesture countdown supports 50ms increments and persists fractional values',async({page})=>{
    await mockAndroid(page);
    await page.goto('/');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await panel(page);
    await expect(page.locator('#gesture-recognition-toggle')).toHaveAttribute('aria-checked','true');
    const slider=page.locator('#gesture-countdown-slider');
    const minus=page.locator('.gesture-delay-stepper button').first();
    const plus=page.locator('.gesture-delay-stepper button').last();
    const label=page.locator('.gesture-delay-stepper span');
    await expect(slider).toHaveValue('1.4');
    await slider.fill('1');
    await expect(label).toContainText('1.00');
    await expect(minus).toBeDisabled();
    await expect(slider).toHaveAttribute('step','0.05');
    await plus.click();
    await expect(label).toContainText('1.05');
    await slider.fill('1.65');
    await minus.click();
    await expect(label).toContainText('1.60');
    await slider.fill('3');
    await expect(plus).toBeDisabled();
    await slider.fill('2.35');
    await page.reload();
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await panel(page);
    await expect(slider).toHaveValue('2.35');
    await expect(label).toContainText('2.35');
});

test('gesture hold defaults to 300ms and persists and applies 200 to 1000ms',async({page})=>{
    await mockAndroid(page);
    await page.goto('/');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await panel(page);
    await expect(page.locator('#gesture-recognition-toggle')).toHaveAttribute('aria-checked','true');
    const range=page.locator('#gesture-hold-slider');
    await expect(range).toHaveValue('300');
    await expect(range).toHaveAttribute('min','200');
    await expect(range).toHaveAttribute('max','1000');
    await expect(range).toHaveAttribute('step','50');
    await range.fill('200');
    await expect(range).toHaveValue('200');
    await range.fill('1000');
    await page.reload();
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await expect.poll(()=>page.evaluate(()=>(window as any).gestureConfig?.holdMs)).toBe(1000);
    await panel(page);
    await expect(range).toHaveValue('1000');
    await range.fill('350');
    await page.evaluate(()=>window.dispatchEvent(new Event('native-app-back')));
    await page.evaluate(()=>window.dispatchEvent(new Event('native-app-back')));
    await expect.poll(()=>page.evaluate(()=>(window as any).gestureConfig?.holdMs)).toBe(350);
});
