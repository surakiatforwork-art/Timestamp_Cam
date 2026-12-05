import { test, expect } from '@playwright/test';

test('map picker shows current GPS separately, searches place names and saves selected coordinates', async ({ page, context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 13.7563, longitude: 100.5018 });
    await page.route('https://nominatim.openstreetmap.org/**', async route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/search')) {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify([{
                    lat: '13.7466',
                    lon: '100.5347',
                    display_name: 'Siam Paragon, Pathum Wan, Bangkok, Thailand',
                    address: { suburb: 'Pathum Wan', city_district: 'Pathum Wan', state: 'Bangkok' },
                }]),
            });
            return;
        }
        if (url.pathname.endsWith('/reverse')) {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    display_name: 'Siam Paragon, Pathum Wan, Bangkok, Thailand',
                    address: { suburb: 'Pathum Wan', city_district: 'Pathum Wan', state: 'Bangkok' },
                }),
            });
            return;
        }
        await route.continue();
    });
    await page.route('https://*.tile.openstreetmap.org/**', route => route.fulfill({ status: 204, body: '' }));

    await page.goto('/');
    await page.locator('.topbar-menu-anchor > button').click();
    await page.locator('.topbar-more-panel button').first().click();
    await page.locator('.settings-home .settings-category-list').first().locator('.settings-category').nth(1).click();
    await page.locator('#settings-location .settings-row button.btn-secondary').click();

    const dialog = page.locator('.map-modal');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.web-map-fallback.leaflet-container')).toBeVisible();
    await expect(dialog.locator('.map-location-legend')).toContainText('GPS');

    await dialog.locator('.map-search-field input').fill('Siam Paragon');
    await dialog.locator('.map-search-field button').click();
    const result = dialog.locator('.map-search-result').first();
    await expect(result).toBeVisible();
    await result.click();

    await expect(dialog.locator('.map-selection-summary')).toContainText('13.746600, 100.534700');
    await expect(dialog.locator('.map-selection-summary')).toContainText('Siam Paragon');
    await dialog.locator('.map-modal-footer .btn-primary').click();

    const coordinates = page.locator('#settings-location input[type="number"]');
    await expect(coordinates.nth(0)).toHaveValue('13.7466');
    await expect(coordinates.nth(1)).toHaveValue('100.5347');
    await expect(page.locator('#settings-location')).toContainText('Siam Paragon, Pathum Wan, Bangkok, Thailand');
});
