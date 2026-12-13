import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { encodeFloatWav } from '../../app/static/js/stem-spike/audio.js';

async function exportProject(page) {
    const download = page.waitForEvent('download');
    await page.locator('#exportProjectBtn').click();
    return JSON.parse(await readFile(await (await download).path(), 'utf8'));
}

async function setSlider(page, id, value) {
    await page.locator(`#${id}`).evaluate((element, value) => {
        element.value = value;
        element.dispatchEvent(new Event('input', { bubbles: true }));
    }, String(value));
}

async function loadSavedProject(page) {
    await page.locator('#loadProjectBtn').click();
    await page.getByRole('button', { name: 'Load', exact: true }).click();
    await expect(page.locator('.timeline-clip')).toHaveCount(2);
}

test('project save/load preserves independent placement effects after a fresh page load', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    const dialogs = [];
    page.on('dialog', async dialog => {
        dialogs.push(dialog.message());
        await dialog.accept();
    });
    await page.goto('/browser_jockey/');
    const channel = Float32Array.from({ length: 44100 }, (_, i) => .05 * Math.sin(i * 2 * Math.PI * 220 / 44100));
    await page.locator('#audioFile1').setInputFiles({
        name: 'effects-source.wav', mimeType: 'audio/wav',
        buffer: Buffer.from(encodeFloatWav([channel, channel]))
    });
    await page.locator('[data-tab="sequencer"]').click();
    await expect(page.locator('.clip-item[data-clip-id]').first()).toBeVisible();
    await page.evaluate(() => {
        const source = document.querySelector('.clip-item[data-clip-id]');
        const timeline = document.querySelector('.track-timeline');
        const box = timeline.getBoundingClientRect();
        for (const offset of [5, 305]) {
            const dataTransfer = new DataTransfer();
            dataTransfer.setData('text/plain', source.dataset.clipId);
            timeline.dispatchEvent(new DragEvent('drop', {
                bubbles: true, dataTransfer, clientX: box.left + offset, clientY: box.top + 25
            }));
        }
    });
    await expect(page.locator('.timeline-clip')).toHaveCount(2);
    await page.locator('.timeline-clip').first().click({ position: { x: 15, y: 8 } });
    const settings = {
        clipVolumeSlider: 37, clipPitchSlider: -3, clipFilterSlider: 2400,
        clipReverbSlider: 21, clipDelaySlider: 32, clipDelayTimeSlider: 450,
        clipAdsrAttackSlider: 120, clipAdsrDecaySlider: 240,
        clipAdsrSustainSlider: 61, clipAdsrReleaseSlider: 360
    };
    for (const [id, value] of Object.entries(settings)) await setSlider(page, id, value);
    await page.locator('#clipFilterType').selectOption('highpass');
    await page.locator('.timeline-clip').nth(1).click({ position: { x: 15, y: 8 } });
    await setSlider(page, 'clipVolumeSlider', 82);
    await setSlider(page, 'clipPitchSlider', 5);

    const before = await exportProject(page);
    const placements = before.tracks.flatMap(track => track.clips);
    expect(placements[0].effects).toEqual({
        volume: .37, pitch: -3, filterFreq: 2400, filterType: 'highpass',
        reverb: .21, delay: .32, delayTime: .45,
        adsrAttack: .12, adsrDecay: .24, adsrSustain: .61, adsrRelease: .36
    });
    expect(placements[1].effects).toMatchObject({ volume: .82, pitch: 5 });
    expect(placements[0].sourceClipId).toBe(placements[1].sourceClipId);

    await page.locator('#saveProjectBtn').click();
    await expect.poll(() => dialogs.some(message => message.includes('saved!'))).toBe(true);
    await page.reload();
    await page.locator('[data-tab="sequencer"]').click();
    await loadSavedProject(page);
    expect((await exportProject(page)).tracks).toEqual(before.tracks);
    await page.locator('.timeline-clip').first().click({ position: { x: 15, y: 8 } });
    for (const [id, value] of Object.entries(settings)) {
        await expect(page.locator(`#${id}`)).toHaveValue(String(value));
    }
    await expect(page.locator('#clipFilterType')).toHaveValue('highpass');

    // Loading in the same session must replace unsaved effects, not merge them.
    await setSlider(page, 'clipVolumeSlider', 99);
    await loadSavedProject(page);
    await page.locator('.timeline-clip').first().click({ position: { x: 15, y: 8 } });
    await expect(page.locator('#clipVolumeSlider')).toHaveValue('37');

    // A pre-effects project must load defaults rather than retain this session's values.
    await page.evaluate(async () => {
        const { IndexedDBManager } = await import('/browser_jockey/app/static/js/modules/indexeddb-manager.js');
        const db = new IndexedDBManager();
        await db.init();
        try {
            const legacy = await db.loadProject('autosave');
            legacy.version = '1.1';
            for (const track of legacy.tracks) {
                for (const placement of track.clips) delete placement.effects;
            }
            await db.saveProject('autosave', legacy);
        } finally {
            db.db.close();
        }
    });
    await loadSavedProject(page);
    await page.locator('.timeline-clip').first().click({ position: { x: 15, y: 8 } });
    await expect(page.locator('#clipVolumeSlider')).toHaveValue('100');
    await expect(page.locator('#clipPitchSlider')).toHaveValue('0');
    await expect(page.locator('#clipFilterType')).toHaveValue('lowpass');
});
