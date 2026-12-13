import { test, expect } from '@playwright/test';
import { encodeFloatWav } from '../../app/static/js/stem-spike/audio.js';

const hostileName = '<img src=x onerror="window.sequencerNameExecuted=true">';

async function openSequencer(page) {
    page.on('dialog', dialog => dialog.accept());
    await page.goto('/browser_jockey/');
    await page.locator('[data-tab="sequencer"]').click();
}

test('audio filenames render as literal clip text, not HTML', async ({ page }) => {
    await openSequencer(page);
    const channel = new Float32Array(44100).fill(.01);
    await page.locator('#audioFile1').setInputFiles({
        name: `${hostileName}.wav`, mimeType: 'audio/wav',
        buffer: Buffer.from(encodeFloatWav([channel, channel]))
    });
    const clip = page.locator('.clip-item[data-clip-id]').first();
    await expect(clip.locator('.clip-name')).toHaveText(`Track 1: ${hostileName}.wav`);
    await expect(clip.locator('img')).toHaveCount(0);
    expect(await page.evaluate(() => window.sequencerNameExecuted)).toBeUndefined();
    await expect(clip.locator('.clip-duration')).toHaveText('0:01');
    await expect(clip).toHaveAttribute('draggable', 'true');
});

test('saved track names render as literal text while controls retain their state', async ({ page }) => {
    await openSequencer(page);
    await page.locator('#saveProjectBtn').click();
    await expect.poll(() => page.evaluate(async () => {
        const { IndexedDBManager } = await import('/browser_jockey/app/static/js/modules/indexeddb-manager.js');
        const db = new IndexedDBManager();
        await db.init();
        try { return (await db.loadProject('autosave').catch(() => null))?.tracks?.length; }
        finally { db.db.close(); }
    })).toBe(1);
    await page.evaluate(async name => {
        const { IndexedDBManager } = await import('/browser_jockey/app/static/js/modules/indexeddb-manager.js');
        const db = new IndexedDBManager();
        await db.init();
        try {
            const project = await db.loadProject('autosave');
            Object.assign(project.tracks[0], { name, volume: .37, muted: true, solo: true });
            await db.saveProject('autosave', project);
        } finally { db.db.close(); }
    }, hostileName);
    await page.locator('#loadProjectBtn').click();
    await page.getByRole('button', { name: 'Load', exact: true }).click();
    const track = page.locator('.sequencer-track').first();
    await expect(track.locator('.track-name')).toHaveText(hostileName);
    await expect(track.locator('img')).toHaveCount(0);
    expect(await page.evaluate(() => window.sequencerNameExecuted)).toBeUndefined();
    await expect(track.locator('.track-volume-slider')).toHaveValue('37');
    await expect(track.locator('.track-volume-value')).toHaveText('37%');
    await expect(track.locator('.mute-btn')).toHaveText('🔊 Unmute');
    await track.locator('.mute-btn').click();
    await expect(track.locator('.mute-btn')).toHaveText('🔇 Mute');
    await track.locator('.delete-btn').click();
    await expect(page.locator('.sequencer-track')).toHaveCount(0);
});
