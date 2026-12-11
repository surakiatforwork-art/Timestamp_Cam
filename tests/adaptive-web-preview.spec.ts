import {test,expect} from '@playwright/test';
test('web preset owns the stage and controls adapt without crop guides',async({page})=>{
    await page.addInitScript(()=>{
        if(!localStorage.getItem('timestamp-settings')) localStorage.setItem('timestamp-settings',JSON.stringify({
            outputMode:'preset',presetSize:{w:1920,h:1080},fitMode:'cover',locationEnabled:false
        }));
    });
    await page.setViewportSize({width:390,height:844});
    await page.goto('/');
    await expect(page.locator('.live-overlay-output')).toHaveAttribute('data-output-width','1920');
    const measure=()=>page.evaluate(()=>{
        const rect=(s:string)=>{const r=document.querySelector(s)!.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,b:r.bottom};};
        return {stage:rect('.stage'),frame:rect('.viewfinder'),overlay:rect('.live-overlay-output'),source:rect('.camera-source'),top:rect('.topbar'),bottom:rect('.bottom-controls'),shutter:rect('.shutter-btn'),outline:getComputedStyle(document.querySelector('.live-overlay-output')!).outlineStyle,viewport:innerHeight};
    });
    const first=await measure();
    for(const [width,height] of [[320,568],[390,844],[430,932],[844,390]]){
        await page.setViewportSize({width,height});
        await expect.poll(async()=>{
            const m=await measure();
            return Math.max(Math.abs(m.frame.w/m.frame.h-1920/1080),Math.abs(m.frame.w-m.overlay.w),Math.abs(m.frame.h-m.overlay.h));
        }).toBeLessThan(1);
        const m=await measure();
        expect(m.outline).toBe('none');
        expect(m.shutter.b).toBeLessThanOrEqual(m.viewport+1);
        expect(Math.abs(m.top.b-m.stage.y)).toBeLessThan(1);
        expect(Math.abs(m.stage.b-m.bottom.y)).toBeLessThan(1);
        expect(Math.abs(m.source.w-m.frame.w)).toBeLessThan(1);
    }
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>{const s=JSON.parse(localStorage.getItem('timestamp-settings')!);localStorage.setItem('timestamp-settings',JSON.stringify({...s,presetSize:{w:1080,h:1920}}));});
    await page.reload();
    await expect(page.locator('.live-overlay-output')).toHaveAttribute('data-output-width','1080');
    const portrait=await measure();
    expect(portrait.frame.w/portrait.frame.h).toBeCloseTo(1080/1920,1);
    expect(portrait.top.h).toBeLessThan(first.top.h);
    expect(portrait.bottom.h).toBeLessThan(first.bottom.h);
    await page.locator('.shutter-btn').click();
    await expect(page.locator('.thumbnail')).toHaveCount(1);
    await page.locator('.thumbnail').click();
    await expect(page.locator('.active-preview-canvas')).toBeVisible();
    expect(await page.locator('.active-preview-canvas').evaluate((c:HTMLCanvasElement)=>c.width/c.height)).toBeCloseTo(1080/1920,1);
});
