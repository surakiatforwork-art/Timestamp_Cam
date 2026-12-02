import { test, expect } from '@playwright/test';

test('font options preserve old defaults and existing choices across reload', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    const openFonts = async () => {
        await page.getByRole('button', { name: 'เมนูเพิ่มเติม', exact: true }).click();
        await page.getByTitle('ตั้งค่า', { exact: true }).click();
        await page.getByRole('button', { name: 'ตัวอักษรและการจัดวาง', exact: true }).click();
    };
    await openFonts();
    const picker = page.getByLabel('ฟอนต์ลายน้ำ', { exact: true });
    await expect(picker).toHaveValue('android-ui');
    await expect(picker.locator('option[value="system-sans"]')).toHaveText('ใช้ฟอนต์ตามระบบ');
    const before = await page.evaluate(async () => (await import('/src/lib/settings.ts')).DEFAULT_SETTINGS);
    await picker.selectOption('system-sans');
    await expect(page.locator('.overlay-font-preview')).toBeVisible();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('timestamp-settings') || '{}').overlayFontFamily)).toBe('system-sans');
    await page.reload();
    await openFonts();
    await expect(picker).toHaveValue('system-sans');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('timestamp-settings') || '{}'));
    expect(saved.overlayFontWeight).toBe(before.overlayFontWeight);
    expect(saved.overlayStrokeWidth).toBe(before.overlayStrokeWidth);
    expect(saved.overlayFontHeightScale).toBe(before.overlayFontHeightScale);
    expect(saved.fontAutoScale).toBe(before.fontAutoScale);
    await picker.selectOption('noto-thai-looped-ui');
    await page.reload();
    await openFonts();
    await expect(picker).toHaveValue('noto-thai-looped-ui');
});

test('camera lists actual exposed device inputs, requests selected ID and remembers it', async ({ page }) => {
    await page.addInitScript(() => {
        const media = navigator.mediaDevices;
        const original = media.getUserMedia.bind(media);
        const rotated=localStorage.getItem('rotate-camera-ids')==='yes';
        const devices = [
            { kind: 'videoinput', deviceId: 'rear-main', label: 'Back camera', groupId: 'r' },
            { kind: 'videoinput', deviceId: 'rear-wide', label: 'Back wide camera', groupId: 'r2' },
            { kind: 'videoinput', deviceId: 'front', label: 'Front camera', groupId: 'f' },
            { kind: 'videoinput', deviceId: 'front-wide', label: 'Front wide camera', groupId: 'f2' },
            { kind: 'videoinput', deviceId: 'unknown', label: 'Other camera', groupId: 'x' },
            { kind: 'audioinput', deviceId: 'mic', label: 'Microphone', groupId: 'm' }
        ].map(d=>rotated&&d.kind==='videoinput'?{...d,deviceId:d.deviceId+'-new'}:d);
        Object.defineProperty(media, 'enumerateDevices', { value: async () => devices });
        Object.defineProperty(media, 'getUserMedia', { value: async (constraints: MediaStreamConstraints) => {
            const requested = constraints.video as MediaTrackConstraints;
            const exact = requested.deviceId && typeof requested.deviceId === 'object' && 'exact' in requested.deviceId ? requested.deviceId.exact : undefined;
            const id = typeof exact === 'string' ? exact : (requested.facingMode === 'user' ? 'front' : 'rear-main')+(rotated?'-new':'');
            if (!devices.some(d => d.deviceId === id && d.kind === 'videoinput')) throw new DOMException('Not found','NotFoundError');
            const stream = await original({video:{width:{ideal:640},height:{ideal:480}},audio:false});
            const track = stream.getVideoTracks()[0], get = track.getSettings.bind(track);
            Object.defineProperty(track,'getSettings',{value:()=>({...get(),deviceId:id,facingMode:id.startsWith('front')?'user':'environment'})});
            (window as any).__lastCameraId = id;
            return stream;
        }});
    });
    await page.goto('/');
    const select = page.getByRole('button', { name: 'เลือกเลนส์กล้อง', exact: true });
    const sheet = page.locator('.camera-lens-dropdown');
    await expect(select).toHaveAttribute('data-active-camera','rear-main');
    await select.click();
    await expect(sheet).toBeVisible();
    await expect.poll(async()=>{
        const a=await select.boundingBox(),b=await sheet.boundingBox();
        return !!a&&!!b&&Math.abs(a.x-b.x)<1&&b.y+b.height<=a.y-3;
    }).toBe(true);
    await expect(page.locator('.camera-lens-backdrop,.camera-lens-sheet')).toHaveCount(0);
    await expect(page.locator('.camera-live')).toBeVisible();

    await expect(sheet.getByRole('radio')).toHaveCount(2);
    await expect(sheet.getByRole('radio').nth(0)).toHaveAttribute('data-camera-id','rear-main');
    await expect(sheet.getByRole('radio').nth(1)).toHaveAttribute('data-camera-id','rear-wide');
    await expect(page.locator('.shutter-btn')).toBeDisabled();
    await page.evaluate(()=>window.dispatchEvent(new Event('native-hardware-shutter')));
    await expect(page.locator('.thumbnail')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await select.click();
    await page.locator('.viewfinder').click({position:{x:5,y:5}});
    await expect(sheet).toHaveCount(0);
    await select.click();
    await sheet.locator('[data-camera-id="rear-wide"]').click();
    await expect(sheet).toHaveCount(0);
    await expect(select).toHaveAttribute('data-active-camera','rear-wide');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await expect.poll(() => page.evaluate(() => (window as any).__lastCameraId)).toBe('rear-wide');
    await page.reload();
    await expect(select).toHaveAttribute('data-active-camera','rear-wide');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await page.getByTitle('สลับกล้อง',{exact:true}).click();
    await expect(page.locator('.viewfinder')).toHaveClass(/front-camera/);
    await expect(select).toHaveAttribute('data-active-camera','front');
    await select.click();
    await expect(sheet.getByRole('radio')).toHaveCount(2);
    await expect(sheet.getByRole('radio').nth(0)).toHaveAttribute('data-camera-id','front');
    await expect(sheet.getByRole('radio').nth(1)).toHaveAttribute('data-camera-id','front-wide');
    await sheet.locator('[data-camera-id="front-wide"]').click();
    await expect(select).toHaveAttribute('data-active-camera','front-wide');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await page.getByTitle('สลับกล้อง',{exact:true}).click();
    await expect(select).toHaveAttribute('data-active-camera','rear-wide');
    await expect(page.locator('.viewfinder')).not.toHaveClass(/front-camera/);
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await page.getByTitle('สลับกล้อง',{exact:true}).click();
    await expect(select).toHaveAttribute('data-active-camera','front-wide');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await page.reload();
    await expect(select).toHaveAttribute('data-active-camera','front-wide');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await page.getByTitle('สลับกล้อง',{exact:true}).click();
    await expect(select).toHaveAttribute('data-active-camera','rear-wide');
    await expect(page.locator('.shutter-btn')).toBeEnabled();

    // Browser changes opaque IDs but keeps exact, unambiguous device labels.
    await page.evaluate(()=>localStorage.setItem('rotate-camera-ids','yes'));
    await page.reload();
    await expect(select).toHaveAttribute('data-active-camera','rear-wide-new');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await page.getByTitle('สลับกล้อง',{exact:true}).click();
    await expect(select).toHaveAttribute('data-active-camera','front-wide-new');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    // Missing remembered rear input falls back only on rear, preserving front preference.
    await page.evaluate(() => {
        const settings = JSON.parse(localStorage.getItem('timestamp-settings') || '{}');
        localStorage.setItem('timestamp-settings', JSON.stringify({...settings,cameraDeviceId:'removed-camera',cameraFacingMode:'environment',cameraLensPreferences:{...settings.cameraLensPreferences,environment:{id:'removed-camera',label:'Removed back camera'}}}));
    });
    await page.reload();
    await expect(select).toHaveAttribute('data-active-camera','rear-main-new');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('timestamp-settings') || '{}').cameraLensPreferences)).toEqual({
        environment:{id:'rear-main-new',label:'Back camera'},user:{id:'front-wide-new',label:'Front wide camera'}
    });
    await page.getByTitle('สลับกล้อง',{exact:true}).click();
    await expect(select).toHaveAttribute('data-active-camera','front-wide-new');
});
