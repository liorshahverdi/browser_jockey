import { test as base, expect } from '@playwright/test';
import { open, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Default Playwright contexts are private/off-the-record. Large project storage
// must also be tested in a normal disk-backed browser profile.
const test = base.extend({
    page: async ({ playwright, baseURL }, use) => {
        const profile = await mkdtemp(path.join(tmpdir(), 'stem-group-profile-'));
        let context;
        try {
            context = await playwright.chromium.launchPersistentContext(profile, { headless: true, baseURL });
            await use(await context.newPage());
        } finally {
            await context?.close();
            await rm(profile, { recursive: true, force: true });
        }
    }
});
test.skip(!process.env.STEM_GROUP_SOURCE || !process.env.STEM_GROUP_WAV_DIR, 'Large local assets are opt-in.');

// This tests real full-length assets at the direct-insertion boundary, NOT another
// model run. The supplied WAVs must be outputs from the supplied source song.
test('full-song direct group survives browser project save and reload', async ({ page }, testInfo) => {
    test.setTimeout(10 * 60 * 1000);
    const names = ['drums', 'bass', 'other', 'vocals'];
    const files = names.map(name => path.join(process.env.STEM_GROUP_WAV_DIR, `${name}-full-song.wav`));
    const file = await open(files[0]);
    const header = Buffer.alloc(44);
    try { await file.read(header, 0, 44, 0); } finally { await file.close(); }
    expect(header.toString('ascii', 36, 40)).toBe('data');
    const rate = header.readUInt32LE(24), frames = header.readUInt32LE(40) / 8;
    expect(rate).toBe(44100);
    const duration = frames / rate;
    const errors = [];
    page.on('console', async message => {
        if (message.type() === 'error') {
            const details = await Promise.all(message.args().map(arg => arg.evaluate(value => ({ name: value?.name, message: value?.message, text: String(value) })).catch(() => null)));
            console.log('Browser error:', JSON.stringify(details));
        }
    });
    page.on('dialog', async dialog => {
        if (dialog.message().startsWith('Failed')) errors.push(dialog.message());
        await dialog.accept();
    });
    const nonGet = [];
    page.on('request', request => { if (request.method() !== 'GET') nonGet.push(request.url()); });
    await page.addInitScript(() => {
        const NativeWorker = window.Worker;
        window.Worker = class extends NativeWorker {
            constructor(url, options) {
                if (!String(url).endsWith('/stem-spike/separation-worker.js')) { super(url, options); return; }
                return {
                    terminated: false,
                    terminate() { this.terminated = true; },
                    postMessage(data) {
                        // Native File/Blob handles: do not marshal hundreds of MB
                        // through page.evaluate or the browser automation protocol.
                        const wavs = Object.fromEntries([...document.getElementById('stem-fixtures').files]
                            .map(file => [file.name.split('-')[0], file]));
                        queueMicrotask(() => {
                            if (!this.terminated) this.onmessage?.({ data: { id: data.id, type: 'result', wavs } });
                        });
                    }
                };
            }
        };
    });
    await page.goto('/browser_jockey/?stems=1');
    await page.evaluate(() => {
        const input = document.createElement('input');
        input.id = 'stem-fixtures'; input.type = 'file'; input.multiple = true; input.hidden = true;
        document.body.append(input);
    });
    await page.locator('#stem-fixtures').setInputFiles(files);
    await page.locator('#audioFile1').setInputFiles(process.env.STEM_GROUP_SOURCE);
    await page.locator('[data-tab="sequencer"]').click();
    await expect(page.locator('.clip-item .prepare-stems-button').first()).toBeVisible({ timeout: 120000 });
    const started = Date.now();
    await page.locator('.clip-item .prepare-stems-button').first().click();
    await expect(page.locator('#stemPreparationStatus')).toContainText('Prepared stems.', { timeout: 180000 });
    await expect(page.locator('.timeline-clip')).toHaveCount(5);
    const insertedMs = Date.now() - started;
    console.log('Storage before save:', await page.evaluate(() => navigator.storage.estimate()));
    const savedDialog = page.waitForEvent('dialog', { predicate: dialog => dialog.message().includes('saved!') || dialog.message().startsWith('Failed'), timeout: 180000 });
    await page.locator('#saveProjectBtn').click();
    await savedDialog;
    console.log('Storage after save:', await page.evaluate(() => navigator.storage.estimate()));
    expect(errors).toEqual([]);
    const savedMs = Date.now() - started;
    await page.reload();
    await page.locator('[data-tab="sequencer"]').click();
    await page.locator('#loadProjectBtn').click();
    const loadedDialog = page.waitForEvent('dialog', { predicate: dialog => dialog.message().includes('loaded!') || dialog.message().startsWith('Failed'), timeout: 180000 });
    await page.getByRole('button', { name: 'Load', exact: true }).click();
    await loadedDialog;
    expect(errors).toEqual([]);
    await expect(page.locator('.timeline-clip')).toHaveCount(5);
    const download = page.waitForEvent('download');
    await page.locator('#exportProjectBtn').click();
    const project = JSON.parse(await readFile(await (await download).path(), 'utf8'));
    expect(project.stemGroups).toHaveLength(1);
    const group = project.stemGroups[0];
    expect(group.mode).toBe('stems');
    expect(group.metadata.frames).toBe(frames);
    const stems = project.clips.filter(clip => clip.stemAsset);
    expect(stems).toHaveLength(4);
    for (const clip of stems) expect(clip.duration).toBeCloseTo(duration, 5);
    const placements = project.tracks.flatMap(track => track.clips);
    expect(placements.every(p => p.stemGroupId === group.id && p.startBar === 0)).toBe(true);
    expect(placements.filter(p => p.stemRole === 'original')).toHaveLength(1);
    // Assert real stored PCM dimensions, not just optimistic project metadata.
    const stored = await page.evaluate(async ids => {
        const { IndexedDBManager } = await import('/browser_jockey/app/static/js/modules/indexeddb-manager.js');
        const db = new IndexedDBManager(); await db.init();
        const rows = [];
        const saved = await db.loadProject('autosave');
        for (const id of ids) {
            const key = saved.clips.find(clip => clip.id === id).audioKey;
            rows.push(await new Promise((resolve, reject) => {
                const request = db.db.transaction('audioBuffers').objectStore('audioBuffers').get(key);
                request.onerror = () => reject(request.error);
                request.onsuccess = () => {
                    const data = request.result;
                    resolve({ channels: data.numberOfChannels, lengths: data.channels.map(c => c instanceof Blob ? c.size / 4 : c.length), rate: data.sampleRate });
                };
            }));
        }
        db.db.close(); return rows;
    }, stems.map(clip => clip.id));
    for (const row of stored) {
        expect(row.channels).toBe(2);
        expect(row.lengths[0]).toBe(row.lengths[1]);
        expect(row.lengths[0] / row.rate).toBeCloseTo(duration, 5);
    }
    expect(nonGet).toEqual([]);
    const evidence = { scope: 'Real pre-generated WAVs; inference replaced at Worker boundary. Direct insertion and project PCM save/reload are real.',
        source: path.basename(process.env.STEM_GROUP_SOURCE), frames, duration, insertedMs, savedMs,
        totalMs: Date.now() - started, group: { mode: group.mode, metadata: group.metadata }, stored, nonGet };
    const evidencePath = testInfo.outputPath('full-song-group.json');
    await writeFile(evidencePath, JSON.stringify(evidence, null, 2));
    await testInfo.attach('full-song-group', { path: evidencePath, contentType: 'application/json' });
});
