import {test,expect} from '@playwright/test';

test('exposure drags and pinches never create a new focus point',async({page,context,isMobile})=>{
    await page.route('**/src/lib/nativeCamera.ts*',route=>route.fulfill({contentType:'application/javascript',body:
        "const calls=window.gestureCalls=[]; export const nativeEnabled=()=>true; export const nativeInputs=()=>[{id:'native:0',nativeId:'0',label:'Wide',facing:'environment',opticalZoom:1}]; export const nativeDimensions=()=>({width:3024,height:4032}); export const takeNativeJpeg=async()=>({}); export const nativeCamera={list:async()=>({ids:['0']}),start:async()=>({width:3024,height:4032,hasTorch:false,exposureMin:-20,exposureMax:20,exposureStep:.1,exposureIndex:0}),stop:async()=>{},layout:async()=>{},setZoom:async(o)=>{calls.push(['zoom',o.zoom])},focus:async(o)=>{calls.push(['focus',o.x,o.y]);return {focused:true}},setExposure:async(o)=>{calls.push(['ev',o.index]);return {index:o.index}},addListener:async()=>({remove:async()=>{}})};"
    }));
    await page.goto('/');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    const f=page.locator('.viewfinder'),ring=page.locator('.camera-focus-ring'),slider=page.locator('.camera-exposure');
    const b=(await f.boundingBox())!;
    const x=b.x+b.width*.26,y=b.y+b.height*.42,dx=b.x+b.width*.76,dy=b.y+b.height*.72;
    const calls=(kind:string)=>page.evaluate(k=>(window as any).gestureCalls.filter((a:any[])=>a[0]===k),kind);
    const drag=async(x:number,y:number,delta:number)=>{await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x,y+delta,{steps:8});};
    await drag(dx,dy,-45);
    await expect(slider).toBeVisible();await expect(ring).toHaveCount(0);
    await page.mouse.up();expect(await calls('focus')).toHaveLength(0);
    await page.mouse.click(x,y);
    await expect(ring).toBeVisible();
    const anchor=await ring.getAttribute('style');
    await expect.poll(()=>calls('focus')).toHaveLength(1);
    await drag(dx,dy,-75);
    await expect(ring).toHaveAttribute('style',anchor!);
    await expect.poll(async()=> (await calls('ev')).length).toBeGreaterThan(1);
    await page.mouse.up();
    expect(await calls('focus')).toHaveLength(1);
    await expect(ring).toHaveCount(0,{timeout:5000});
    await drag(dx,dy,55);
    await expect(ring).toHaveAttribute('style',anchor!);
    await page.mouse.up();expect(await calls('focus')).toHaveLength(1);
    if(isMobile){
        const cdp=await context.newCDPSession(page);
        const touch=(d:number)=>[{x:dx-d,y,id:1},{x:dx+d,y,id:2}];
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:touch(25)});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:touch(45)});
        await expect(ring).toHaveAttribute('style',anchor!);
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        expect(await calls('focus')).toHaveLength(1);await cdp.detach();
    }
    await page.mouse.click(dx,dy);
    await expect.poll(()=>calls('focus')).toHaveLength(2);
    await expect(ring).not.toHaveAttribute('style',anchor!);
});
