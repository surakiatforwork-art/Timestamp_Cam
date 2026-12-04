import {test,expect} from '@playwright/test';
test('gesture ring confirms then counts down, fires once, and cancels on menu',async({page})=>{
    await page.addInitScript(()=>{
        localStorage.setItem('timestamp-settings',JSON.stringify({gestureRecognitionEnabled:true,gestureCountdownSeconds:1.35,gestureHoldMs:400}));
        (window as any).gestureShutters=[];
        window.addEventListener('timestamp-gesture-shutter',()=>{(window as any).gestureShutters.push(performance.now());});
    });
    await page.route('**/src/lib/nativeCamera.ts*',route=>route.fulfill({contentType:'application/javascript',body:
        "const listeners=new Set();window.emitHand=s=>{for(const cb of listeners)cb(s)};export const nativeEnabled=()=>true;export const nativeInputs=()=>[{id:'native:0',nativeId:'0',label:'Wide',facing:'environment',opticalZoom:1}];export const nativeDimensions=()=>({width:3024,height:4032});export const takeNativeJpeg=async()=>{throw Error('test capture boundary')};export const nativeCamera={list:async()=>({ids:['0']}),start:async()=>({width:3024,height:4032,hasTorch:false,gestureAvailable:true}),stop:async()=>{},layout:async()=>{},setZoom:async()=>{},finishGestureCycle:async()=>{window.gestureCycles=(window.gestureCycles||0)+1},setGestureActive:async(o)=>{window.handEnabled=o.active;return o},addListener:async(e,cb)=>{if(e==='gestureStatus')listeners.add(cb);return {remove:async()=>listeners.delete(cb)}}};"
    }));
    await page.goto('/');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await expect.poll(()=>page.evaluate(()=>(window as any).handEnabled)).toBe(true);
    const emit=async(state:string,progress:number,hands=1,handId=1,left=.3)=>page.evaluate(({state,progress,hands,handId,left})=>(window as any).emitHand({state,progress,hands,handId,score:.8,elapsedMs:50,gesture:'Open_Palm',bounds:hands?{left,top:.3,right:left+.2,bottom:.5,width:480,height:640}:undefined}),{state,progress,hands,handId,left});
    const ring=page.locator('.gesture-hand-ring');
    await emit('detecting',.5);
    await expect(ring).toHaveAttribute('data-phase','confirm');
    await expect(ring.locator('.gesture-ring-path')).toHaveCount(1);
    await expect(ring.locator('.gesture-ring-confirm')).toHaveAttribute('data-progress','0.5');
    const length=await ring.locator('.gesture-ring-path').evaluate(el=>(el as SVGPathElement).getTotalLength());
    expect(length).toBeCloseTo(2*Math.PI*46,0);
    const offset=()=>ring.locator('.gesture-ring-path').evaluate(el=>parseFloat(getComputedStyle(el).strokeDashoffset));
    const before=await offset();
    await page.waitForTimeout(100);
    expect(await offset()).toBeLessThan(before);
    const start=await page.evaluate(()=>performance.now());
    await emit('confirmed',1);
    await expect(ring).toHaveAttribute('data-phase','countdown');
    await expect(ring.locator('.gesture-ring-path')).toHaveCount(1);
    const gestureIcon=ring.locator('.gesture-confirm-icon');
    await expect(gestureIcon).toHaveAttribute('data-gesture','Open_Palm');
    const colors=await ring.locator('.gesture-ring-countdown').evaluate(el=>(el.getAnimations()[0]?.effect as KeyframeEffect).getKeyframes().map(k=>String(k.stroke)));
    expect(colors.some(c=>c.includes('22c55e')||c.includes('34, 197, 94'))).toBe(true);
    expect(colors.some(c=>c.includes('facc15')||c.includes('250, 204, 21'))).toBe(true);
    await expect(ring.locator('.gesture-ring-countdown')).toHaveCSS('stroke','rgb(250, 204, 21)');
    await expect(gestureIcon).toHaveCSS('color','rgb(250, 204, 21)');
    expect(await ring.locator('.gesture-ring-countdown').evaluate(el=>el.getAnimations()[0]?.effect?.getTiming().duration)).toBe(1350);
    const lockedPosition=await ring.evaluate(el=>(el as HTMLElement).style.transform);
    // A second detected hand must not steal the countdown, even if it is
    // reported as confirmed before the first cycle ends.
    await emit('confirmed',1,2,2,.65);
    await expect.poll(()=>ring.evaluate(el=>(el as HTMLElement).style.transform)).toBe(lockedPosition);
    await emit('detecting',0,0);
    await page.waitForTimeout(100);
    const first=await offset();
    await emit('detecting',.2);
    await page.waitForTimeout(100);
    expect(await offset()).toBeLessThan(first);
    await expect(gestureIcon).toHaveCSS('opacity','0');
    await expect(ring).toHaveAttribute('data-phase','countdown');
    await emit('confirmed',1);
    await expect.poll(()=>page.evaluate(()=>(window as any).gestureShutters.length)).toBe(1);
    const times=await page.evaluate(()=>(window as any).gestureShutters);
    expect(times[0]-start).toBeGreaterThanOrEqual(1300);
    await expect.poll(()=>page.evaluate(()=>(window as any).gestureCycles)).toBe(1);
    await expect.poll(()=>page.evaluate(()=>(window as any).handEnabled)).toBe(true);
    await emit('confirmed',1);
    await expect(ring).toHaveAttribute('data-phase','countdown');
    await page.locator('.topbar button').last().click();
    await expect(ring).toHaveCount(0);
    await page.waitForTimeout(1500);
    expect(await page.evaluate(()=>(window as any).gestureShutters.length)).toBe(1);
});
