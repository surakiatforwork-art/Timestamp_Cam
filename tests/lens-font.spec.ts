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
        const devices = [
            { kind: 'videoinput', deviceId: 'rear-main', label: 'Back camera', groupId: 'r' },
            { kind: 'videoinput', deviceId: 'rear-wide', label: 'Back wide camera', groupId: 'r2' },
            { kind: 'videoinput', deviceId: 'front', label: 'Front camera', groupId: 'f' },
            { kind: 'audioinput', deviceId: 'mic', label: 'Microphone', groupId: 'm' }
        ];
        Object.defineProperty(media, 'enumerateDevices', { value: async () => devices });
        Object.defineProperty(media, 'getUserMedia', { value: async (constraints: MediaStreamConstraints) => {
            const requested = constraints.video as MediaTrackConstraints;
            const exact = requested.deviceId && typeof requested.deviceId === 'object' && 'exact' in requested.deviceId ? requested.deviceId.exact : undefined;
            const id = typeof exact === 'string' ? exact : requested.facingMode === 'user' ? 'front' : 'rear-main';
            if (!devices.some(d => d.deviceId === id && d.kind === 'videoinput')) throw new DOMException('Not found','NotFoundError');
            const stream = await original({video:{width:{ideal:640},height:{ideal:480}},audio:false});
            const track = stream.getVideoTracks()[0], get = track.getSettings.bind(track);
            Object.defineProperty(track,'getSettings',{value:()=>({...get(),deviceId:id,facingMode:id==='front'?'user':'environment'})});
            (window as any).__lastCameraId = id;
            return stream;
        }});
    });
    await page.goto('/');
    const select = page.getByLabel('เลือกเลนส์กล้อง', { exact: true });
    await expect(select).toHaveValue('rear-main');
    await expect(select.locator('option')).toHaveCount(3);
    await select.selectOption('rear-wide');
    await expect(select).toHaveValue('rear-wide');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await expect.poll(() => page.evaluate(() => (window as any).__lastCameraId)).toBe('rear-wide');
    await page.reload();
    await expect(select).toHaveValue('rear-wide');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await select.selectOption('front');
    await expect(page.locator('.viewfinder')).toHaveClass(/front-camera/);
    await expect(select).toHaveValue('front');
    await page.getByTitle('สลับกล้อง',{exact:true}).click();
    await expect(select).toHaveValue('rear-main');
    await expect(page.locator('.viewfinder')).not.toHaveClass(/front-camera/);
    // Stale persisted device IDs must fail back to automatic camera.
    await page.evaluate(() => {
        const settings = JSON.parse(localStorage.getItem('timestamp-settings') || '{}');
        localStorage.setItem('timestamp-settings', JSON.stringify({...settings,cameraDeviceId:'removed-camera',cameraFacingMode:'environment'}));
    });
    await page.reload();
    await expect(select).toHaveValue('rear-main');
    await expect(page.locator('.shutter-btn')).toBeEnabled();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('timestamp-settings') || '{}').cameraDeviceId)).toBe(null);
});
