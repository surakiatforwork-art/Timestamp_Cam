import { test,expect } from '@playwright/test';

test('capture feedback follows actual save and clears on failure',async({page})=>{
    await page.goto('/');
    const ring=page.locator('.capture-progress');
    await expect(ring).toHaveAttribute('data-phase','idle');
    await page.evaluate(()=>{
        const phases:string[]=[];
        (window as any).capturePhases=phases;
        const el=document.querySelector('.capture-progress')!;
        new MutationObserver(()=>phases.push(el.getAttribute('data-phase')!)).observe(el,{attributes:true,attributeFilter:['data-phase']});
    });
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await page.locator('.shutter-btn').click();
    await expect(page.locator('.thumbnail')).toHaveCount(1);
    await expect.poll(()=>page.evaluate(()=>(window as any).capturePhases)).toEqual(['capture','saving','complete','idle']);
    await page.evaluate(()=>window.dispatchEvent(new Event('timestamp-capture-start')));
    await expect(ring).toHaveAttribute('data-phase','capture');
    await page.evaluate(()=>window.dispatchEvent(new Event('timestamp-capture-failed')));
    await expect(ring).toHaveAttribute('data-phase','idle');
});
test('settings and overflow menu share popup theme tokens',async({page})=>{
    await page.goto('/');
    await page.locator('.topbar button').last().click();
    const menu=page.locator('.topbar-more-panel');
    await expect(menu).toBeVisible();
    const colors=await menu.evaluate(el=>({bg:getComputedStyle(el).backgroundColor,border:getComputedStyle(el).borderTopColor}));
    await menu.locator('button').first().click();
    const modal=page.locator('.settings-modal .modal-content');
    await expect(modal).toBeVisible();
    expect(await modal.evaluate(el=>({bg:getComputedStyle(el).backgroundColor,border:getComputedStyle(el).borderTopColor}))).toEqual(colors);
});
