import { test, expect } from '@playwright/test';

// Simulated native bridge, real browser font decoding and canvas rendering.
test('device fonts load only the chosen ID, render and fall back safely', async ({page}) => {
    await page.route('**/font-harness', route=>route.fulfill({
        status:200,contentType:'text/html',body:'<!doctype html><html><head><meta charset="utf-8"></head><body>font harness</body></html>'
    }));
    await page.addInitScript(() => {
        const w=window as any;
        const id='sys-'+'a'.repeat(64);
        w.CapacitorCustomPlatform={name:'android'};
        w.Capacitor={PluginHeaders:[{name:'OverlayFonts',methods:[
            {name:'listFonts',rtype:'promise'},{name:'loadFont',rtype:'promise'},{name:'importFont',rtype:'promise'}
        ]}],nativePromise:async (plugin:string, method:string, options:any)=>{
            if(plugin!=='OverlayFonts')throw new Error('Unexpected plugin');
            if(method==='listFonts')return {fonts:[{id,label:'Thai font',source:'system'}]};
            if(method==='importFont')return {cancelled:true};
            if(method==='loadFont'&&options.id===id){
                w.fontLoads=(w.fontLoads||0)+1;
                const bytes=new Uint8Array(await (await fetch('/fonts/NotoSansThaiLoopedUI-Regular.ttf')).arrayBuffer());
                return {base64:btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''))};
            }
            throw new Error('Missing font');
        }};
    });
    await page.goto('/font-harness');
    const results=await page.evaluate(async()=>{
        const fonts=await import('/src/lib/deviceFonts.ts');
        const canvas=await import('/src/lib/canvas.ts');
        const settings=await import('/src/lib/settings.ts');
        const old=canvas.getOverlayFontStack('android-ui');
        const items=await fonts.listDeviceFonts();
        const value=('device:'+items[0].id) as `device:${string}`;
        const before=canvas.getOverlayFontStack(value);
        await Promise.all([canvas.ensureOverlayFontReady(28,value,400),canvas.ensureOverlayFontReady(28,value,400)]);
        const after=canvas.getOverlayFontStack(value);
        const ctx=document.createElement('canvas').getContext('2d')!;
        ctx.font='400 28px '+after;
        const width=ctx.measureText('ทดสอบฟอนต์').width;
        const missing=('device:sys-'+'b'.repeat(64)) as `device:${string}`;
        await canvas.ensureOverlayFontReady(28,missing,400);
        return {old,before,after,width,missing:canvas.getOverlayFontStack(missing),loads:(window as any).fontLoads,
            defaultFont:settings.DEFAULT_SETTINGS.overlayFontFamily,cancelled:await fonts.importDeviceFont()};
    });
    expect(results.old).toBe('"Roboto", "Timestamp Noto Sans Thai UI", "Noto Sans Thai UI", sans-serif');
    expect(results.before).toBe(results.old);
    expect(results.after).toContain('TimestampDevice-sys-'+'a'.repeat(64));
    expect(results.width).toBeGreaterThan(0);
    expect(results.missing).toBe(results.old);
    expect(results.loads).toBe(1);
    expect(results.defaultFont).toBe('android-ui');
    expect(results.cancelled).toBe(null);
});
