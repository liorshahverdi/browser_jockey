import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { encodeFloatWav } from '../../app/static/js/stem-spike/audio.js';

const tone = () => {
    const channel = Float32Array.from({ length: 44100 * 4 }, (_, i) => .05 * Math.sin(i * 2 * Math.PI * 220 / 44100));
    return { name: 'source.wav', mimeType: 'audio/wav', buffer: Buffer.from(encodeFloatWav([channel, channel])) };
};
async function project(page) {
    const promise = page.waitForEvent('download');
    await page.locator('#exportProjectBtn').click();
    return JSON.parse(await readFile(await (await promise).path(), 'utf8'));
}
async function setup(page) {
    await page.setViewportSize({ width: 1920, height: 1080 });
    // Explicit inference double: tests real normalization/cache/decode/UI/persistence,
    // not the model's numerical or musical quality.
    await page.addInitScript(() => {
        const NativeWorker = window.Worker;
        window.stemTestCalls = 0;
        window.Worker = class extends NativeWorker {
            constructor(url, options) {
                if (!String(url).endsWith('/stem-spike/separation-worker.js')) { super(url, options); return; }
                return {
                    terminated: false,
                    terminate() { this.terminated = true; },
                    async postMessage(data) {
                        window.stemTestCalls++;
                        const { encodeFloatWav } = await import('/browser_jockey/app/static/js/stem-spike/audio.js');
                        const left = data.mix.slice(0, data.frames).map(value => value / 4);
                        const right = data.mix.slice(data.frames).map(value => value / 4);
                        const wav = new Blob([encodeFloatWav([left, right])], { type: 'audio/wav' });
                        setTimeout(() => {
                            if (!this.terminated) this.onmessage?.({ data: { id: data.id, type: 'result',
                                wavs: Object.fromEntries(['drums','bass','other','vocals'].map(name => [name, wav])) } });
                        }, window.stemTestDelay || 0);
                    }
                };
            }
        };
    });
    page.on('dialog', dialog => dialog.accept());
    await page.goto('/browser_jockey/?stems=1');
    await page.locator('#audioFile1').setInputFiles(tone());
    await page.locator('[data-tab="sequencer"]').click();
    await expect(page.locator('.clip-item .prepare-stems-button').first()).toBeVisible();
}

test('direct preparation, linked move/trim, exclusive modes and project persistence (inference double)', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        const dataTransfer = new DataTransfer();
        dataTransfer.setData('text/plain', document.querySelector('.clip-item[data-clip-id]').dataset.clipId);
        const timeline = document.querySelector('.track-timeline'), box = timeline.getBoundingClientRect();
        timeline.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer, clientX: box.left + 305, clientY: box.top + 25 }));
    });
    await expect(page.locator('.timeline-clip')).toHaveCount(1);
    const before = await project(page);
    const originalPosition = before.tracks.flatMap(t => t.clips)[0].startBar;
    expect(originalPosition).toBeGreaterThan(0);
    await page.locator('.timeline-clip .prepare-stems-button').click();
    await expect(page.locator('#stemPreparationStatus')).toContainText('Prepared stems.', { timeout: 30000 });
    await expect(page.locator('.timeline-clip')).toHaveCount(5);
    let saved = await project(page);
    expect(saved.stemGroups).toHaveLength(1);
    expect(saved.tracks.flatMap(t => t.clips).every(p => p.startBar === originalPosition)).toBe(true);
    expect(saved.tracks.flatMap(t => t.clips).filter(p => p.stemRole === 'original')).toHaveLength(1);
    expect(saved.clips.filter(c => c.stemAsset)).toHaveLength(4);

    // Exercise actual scheduling rather than only inspecting group flags.
    await page.evaluate(() => {
        window.stemScheduled = 0; window.stemStartedArgs = [];
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function (...args) { window.stemScheduled++; window.stemStartedArgs.push(args); return start.apply(this, args); };
    });
    await page.locator('#sequencerPlayBtn').click();
    await expect.poll(() => page.evaluate(() => window.stemScheduled)).toBe(4);
    const schedules = await page.evaluate(() => window.stemStartedArgs);
    expect(new Set(schedules.map(args => JSON.stringify(args))).size).toBe(1);
    expect(schedules[0][2]).toBeCloseTo(4, 5);
    await page.locator('#sequencerStopBtn').click();
    await page.locator('.timeline-clip .prepare-stems-button').first().click();
    await page.locator('#sequencerPlayBtn').click();
    await expect.poll(() => page.evaluate(() => window.stemScheduled)).toBe(5);
    await page.locator('#sequencerStopBtn').click();

    // Drag a stem, then trim its right edge. All group members must follow.
    const stem = page.locator('.timeline-clip').nth(1);
    await stem.scrollIntoViewIfNeeded();
    let box = await stem.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 8);
    await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 155, box.y + 8, { steps: 8 }); await page.mouse.up();
    await stem.scrollIntoViewIfNeeded();
    box = await stem.boundingBox();
    await page.mouse.move(box.x + box.width - 2, box.y + 8);
    await page.mouse.down(); await page.mouse.move(box.x + box.width - 50, box.y + 8, { steps: 8 }); await page.mouse.up();
    saved = await project(page);
    const members = saved.tracks.flatMap(t => t.clips);
    expect(new Set(members.map(p => p.startBar)).size).toBe(1);
    expect(members[0].startBar).toBeGreaterThan(originalPosition);
    expect(new Set(members.map(p => p.trimEnd)).size).toBe(1);
    expect(members[0].trimEnd).toBeGreaterThan(0);
    await page.locator('#saveProjectBtn').click();
    // Wait for the real IndexedDB project commit, then reload through the app UI.
    await expect.poll(async () => page.evaluate(async () => {
        const { IndexedDBManager } = await import('/browser_jockey/app/static/js/modules/indexeddb-manager.js');
        const db = new IndexedDBManager(); await db.init();
        return (await db.loadProject('autosave').catch(() => null))?.stemGroups?.length;
    })).toBe(1);
    await page.reload();
    await page.locator('[data-tab="sequencer"]').click();
    await page.locator('#loadProjectBtn').click();
    await page.getByRole('button', { name: 'Load', exact: true }).click();
    await expect(page.locator('.timeline-clip')).toHaveCount(5);
    const restored = await project(page);
    expect(restored.stemGroups).toEqual(saved.stemGroups);
    expect(restored.tracks.flatMap(t => t.clips)).toEqual(members);
});

test('deleted stem lanes can be saved but unexpected missing members block restore', async ({page}) => {
    await setup(page);
    await page.locator('.clip-item .prepare-stems-button').first().click();
    await expect(page.locator('.timeline-clip')).toHaveCount(5);
    await page.locator('.sequencer-track:has(.timeline-clip) .delete-btn').last().click();
    const save = page.waitForEvent('dialog');
    await page.click('#saveProjectBtn');
    expect((await save).message()).toContain('saved!');
    await page.reload();
    await page.click('[data-tab="sequencer"]');
    await page.click('#loadProjectBtn');
    await page.click('.sequencer-project-load-btn');
    await expect(page.locator('.timeline-clip')).toHaveCount(4);
    await page.evaluate(async () => {
        const { IndexedDBManager } = await import('/browser_jockey/app/static/js/modules/indexeddb-manager.js');
        const db = new IndexedDBManager();
        const saved = await db.loadProject('autosave');
        saved.tracks.find(track => track.clips.length).clips = [];
        await db.saveProject('autosave', saved);
        db.db.close();
    });
    await page.click('#loadProjectBtn');
    const error = page.waitForEvent('dialog');
    await page.click('.sequencer-project-load-btn');
    expect((await error).message()).toContain('Incomplete stem group');
    await expect(page.locator('.timeline-clip')).toHaveCount(4);
});

test('cancelled preparation does not mutate arrangement (inference double)', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => { window.stemTestDelay = 10000; });
    await page.locator('.clip-item .prepare-stems-button').first().click();
    await expect.poll(() => page.evaluate(() => window.stemTestCalls)).toBe(1);
    await page.getByRole('button', { name: 'Cancel preparation', exact: true }).click();
    await expect(page.locator('#stemPreparationStatus')).toContainText('cancelled');
    await expect(page.locator('.timeline-clip')).toHaveCount(0);
});

test('bounded cache evicts oldest sets atomically, supports reuse and explicit clear', async ({ page }) => {
    await page.goto('/browser_jockey/');
    const result = await page.evaluate(async () => {
        const { StemAssetStore } = await import('/browser_jockey/app/static/js/modules/stem-assets.js');
        const store = new StemAssetStore({ maxBytes: 8 });
        const asset = id => ({ id, metadata: {}, wavs: { drums: new Blob(['1234']) } });
        await store.clear(); await store.put(asset('a')); await store.put(asset('b')); await store.put(asset('c'));
        const evicted = !(await store.get('a'));
        const retained = !!(await store.get('b')) && !!(await store.get('c'));
        let oversized = false;
        try { await store.put({ ...asset('d'), wavs: { drums: new Blob(['123456789']) } }); } catch (_) { oversized = true; }
        const intact = !!(await store.get('b'));
        await store.clear(); const cleared = !(await store.get('c')); await store.close();
        return { evicted, retained, oversized, intact, cleared };
    });
    expect(result).toEqual({ evicted: true, retained: true, oversized: true, intact: true, cleared: true });
});


test('same audio from Track 2 reuses the persistent result without starting inference', async ({ page }) => {
    await setup(page);
    await page.getByLabel('Remember separated audio', { exact: false }).check();
    await page.locator('.clip-item .prepare-stems-button').first().click();
    await expect(page.locator('#stemPreparationStatus')).toContainText('Prepared stems.');
    expect(await page.evaluate(() => window.stemTestCalls)).toBe(1);
    await page.reload();
    await page.locator('#audioFile2').setInputFiles(tone());
    await page.locator('[data-tab="sequencer"]').click();
    await page.getByLabel('Remember separated audio', { exact: false }).check();
    await page.locator('.clip-item .prepare-stems-button').first().click();
    await expect(page.locator('#stemPreparationStatus')).toContainText('Reused cached stems.');
    expect(await page.evaluate(() => window.stemTestCalls)).toBe(0);
    await expect(page.locator('.timeline-clip')).toHaveCount(5);
    await page.getByRole('button', { name: 'Clear prepared audio cache', exact: true }).click();
    await expect(page.locator('#stemPreparationStatus')).toContainText('cache cleared');
    await expect(page.locator('.timeline-clip')).toHaveCount(5);
});

test('loading a new deck file does not retarget the captured source job', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => { window.stemTestDelay = 1000; });
    await page.locator('.clip-item .prepare-stems-button').first().click();
    await expect.poll(() => page.evaluate(() => window.stemTestCalls)).toBe(1);
    await page.locator('#audioFile1').setInputFiles({ ...tone(), name: 'replacement.wav' });
    await expect(page.locator('#stemPreparationStatus')).toContainText('Prepared stems.');
    const saved = await project(page);
    const original = saved.clips.find(clip => clip.id === saved.stemGroups[0].sourceClipId);
    expect(original.name).toContain('source.wav');
    expect(original.name).not.toContain('replacement.wav');
    await expect(page.locator('.timeline-clip')).toHaveCount(5);
});

test('deleting the target placement cancels preparation', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        window.stemTestDelay = 10000;
        const dataTransfer = new DataTransfer();
        dataTransfer.setData('text/plain', document.querySelector('.clip-item[data-clip-id]').dataset.clipId);
        const timeline = document.querySelector('.track-timeline'), box = timeline.getBoundingClientRect();
        timeline.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer, clientX: box.left + 5, clientY: box.top + 25 }));
    });
    await page.locator('.timeline-clip .prepare-stems-button').click();
    await expect.poll(() => page.evaluate(() => window.stemTestCalls)).toBe(1);
    await page.locator('.timeline-clip').dblclick({ position: { x: 25, y: 10 } });
    await expect(page.locator('#stemPreparationStatus')).toContainText('cancelled');
    await expect(page.locator('.timeline-clip')).toHaveCount(0);
});

test('quota failure reports actionable storage guidance instead of success', async ({ page }) => {
    await setup(page);
    await page.evaluate(async () => {
        const { IndexedDBManager } = await import('/browser_jockey/app/static/js/modules/indexeddb-manager.js');
        IndexedDBManager.prototype.saveAudioBuffer = async () => { throw new DOMException('', 'QuotaExceededError'); };
    });
    const dialog = page.waitForEvent('dialog', { predicate: event => event.message().startsWith('Failed to save') });
    await page.locator('#saveProjectBtn').click();
    expect((await dialog).message()).toContain('private browsing');
});

test('real model prepares a loaded source directly in the main app', async ({ page }, testInfo) => {
    test.skip(!process.env.STEM_IN_APP_REAL, 'Real inference is opt-in.');
    test.setTimeout(15 * 60 * 1000);
    page.on('dialog', dialog => dialog.accept());
    const nonGet = [];
    page.on('request', request => { if (request.method() !== 'GET') nonGet.push(request.url()); });
    await page.goto('/browser_jockey/?stems=1');
    await page.locator('#audioFile1').setInputFiles(tone());
    await page.locator('[data-tab="sequencer"]').click();
    const started = Date.now();
    await page.locator('.clip-item .prepare-stems-button').first().click();
    await expect(page.locator('#stemPreparationStatus')).toContainText('Prepared stems.', { timeout: 14 * 60 * 1000 });
    const saved = await project(page);
    expect(saved.stemGroups).toHaveLength(1);
    expect(saved.clips.filter(clip => clip.stemAsset)).toHaveLength(4);
    expect(saved.tracks.flatMap(track => track.clips)).toHaveLength(5);
    expect(nonGet).toEqual([]);
    expect(saved.stemGroups[0].metadata.frames).toBe(176400);
    const durations = saved.clips.filter(clip => clip.stemAsset).map(clip => clip.duration);
    for (const duration of durations) expect(duration).toBeCloseTo(4, 5);
    const evidence = { fixture: 'generated 4-second stereo 220 Hz tone', elapsedMs: Date.now() - started,
        metadata: saved.stemGroups[0].metadata, durations, nonGet };
    const evidencePath = testInfo.outputPath('in-app-real-inference.json');
    await writeFile(evidencePath, JSON.stringify(evidence, null, 2));
    await testInfo.attach('in-app-real-inference', { contentType: 'application/json', path: evidencePath });
});
