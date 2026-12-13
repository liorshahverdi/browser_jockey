import { test, expect } from '@playwright/test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cueAndPlay, fadeTo, populateLibrary } from '../support/live-decks.js';
import { scanWav } from '../support/scan-wav.js';

test.skip(process.env.BJ_LIVE_STRESS !== '1', 'Run npm run test:live for the disk-backed DJ stress test');

function positiveInteger(name, fallback) {
    const value = Number(process.env[name] ?? fallback);
    if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
    return value;
}

async function prepareBrowser(page) {
    // Replace the OS picker only. PCM still flows through the real master,
    // AudioWorklet and Chromium file writer. Never overwrite a personal file.
    await page.addInitScript(() => {
        window.showSaveFilePicker = async () => {
            const directory = await navigator.storage.getDirectory();
            window.testTake = await directory.getFileHandle('stress.wav', {create: true});
            return window.testTake;
        };
    });
    await page.goto('/browser_jockey/?diagnostics=1');
    await page.evaluate(async () => {
        const { performanceSnapshot } = await import('./app/static/js/modules/performance-monitor.js');
        window.snapshot = performanceSnapshot;
        window.loopSeeks = 0;
        for (const audio of document.querySelectorAll('#audioElement1, #audioElement2')) {
            audio.addEventListener('seeked', () => {
                if (!audio.paused && Math.abs(audio.currentTime - 0.25) < 0.1) window.loopSeeks++;
            });
        }
    });
}

async function sample(page) {
    return page.evaluate(() => ({
        ...window.snapshot(),
        loopSeeks: window.loopSeeks,
        jsHeapBytes: performance.memory?.usedJSHeapSize ?? null,
        elapsedMs: Math.round(performance.now() - window.takeStart)
    }));
}

async function runSet(page, names, swaps, interval, samples) {
    await cueAndPlay(page, 1, names[0], interval);
    await fadeTo(page, 1);
    expect(await page.evaluate(() => window.snapshot().audio)).toBe('running');
    await page.click('#recordLiveWavBtn');
    await expect(page.locator('#liveWavStatus')).toContainText('Recording');
    await page.evaluate(() => { window.takeStart = window.snapshot().recording.startedMs; });

    for (let i = 1; i <= swaps; i++) {
        // Schedule from the start of the take so loading time doesn't accumulate.
        await page.waitForFunction(deadline => {
            return window.snapshot().phase !== 'recording' || performance.now() >= window.takeStart + deadline;
        }, i * interval * 1000, {polling: 250, timeout: (interval + 30) * 1000});
        await expect(page.locator('#liveWavStatus')).toContainText('Recording');
        const incoming = i % 2 === 1 ? 2 : 1;
        await cueAndPlay(page, incoming, names[i % names.length], interval);
        await fadeTo(page, incoming);
        await page.click(`#stopBtn${3 - incoming}`);
        const state = await sample(page);
        samples.push(state);
        expect(state.phase).toBe('recording');
        expect(state.sources).toBe(2);
        if (i % 10 === 0) console.log(`Completed ${i}/${swaps} transitions in ${state.elapsedMs} ms`);
    }
    await page.waitForFunction(() => window.snapshot().keyWorkers === 0);
    await page.click('#stopRecordBtn');
    await expect(page.locator('#liveWavStatus')).toHaveText(/^Saved /, {timeout: 30000});
}

test('sustained master capture while alternating two decks', async ({playwright, baseURL}, info) => {
    const swaps = positiveInteger('BJ_SWAPS', 12);
    const interval = positiveInteger('BJ_INTERVAL_SECONDS', 2);
    const directory = process.env.BJ_MUSIC_DIR;
    test.setTimeout((swaps * (interval + 15) + 180) * 1000);
    const profile = await mkdtemp(path.join(tmpdir(), 'bj-live-'));
    const samples = [];
    const errors = [];
    let context;
    try {
        context = await playwright.chromium.launchPersistentContext(profile, {
            baseURL, headless: true, args: ['--enable-precise-memory-info']
        });
        const page = await context.newPage();
        page.on('pageerror', error => errors.push(error.message));
        await prepareBrowser(page);
        const names = await populateLibrary(page, directory);
        await expect(page.locator('#libraryCount')).toHaveText(String(names.length));
        await runSet(page, names, swaps, interval, samples);
        const final = await sample(page);
        const elapsedMs = Math.round(final.recording.stoppedMs - final.recording.startedMs);
        const file = await page.evaluateHandle(() => window.testTake.getFile());
        const wav = await page.evaluate(scanWav, file);
        const driftMs = Math.round(wav.durationSeconds * 1000 - elapsedMs);
        const durations = samples.map(row => row.loads.lastMs).sort((a,b) => a - b);
        const report = {
            input: directory ? 'local' : 'synthetic', tracks: names.length, swaps, interval,
            browser: await page.evaluate(() => navigator.userAgent),
            peakSourcePcmBytes: Math.max(...samples.map(row => row.sourcePcmBytes)),
            deckLoadP95Ms: durations[Math.ceil(swaps * .95) - 1],
            elapsedMs, driftMs, wav, final
        };
        console.log(JSON.stringify(report, null, 2));
        await writeFile(info.outputPath('report.json'), JSON.stringify(report, null, 2));
        expect(errors).toEqual([]);
        expect(final.recording.bytes).toBe(wav.bytes);
        expect(final.recording.pending).toBe(0);
        expect(final.loads.count).toBe(swaps + 1);
        expect(final.keyWorkers).toBe(0);
        if (interval >= 2 && swaps >= 3) expect(final.loopSeeks).toBeGreaterThan(0);
        expect(Math.abs(driftMs)).toBeLessThan(Math.max(1000, elapsedMs * .002));
        // Silence in real music may be intentional; the synthetic input is continuous.
        if (!directory) expect(wav.quietRuns100ms).toBe(0);
    } finally {
        try {
            await context?.close();
            await writeFile(info.outputPath('transitions.json'), JSON.stringify(samples, null, 2));
        } finally {
            await rm(profile, {recursive:true, force:true});
        }
    }
});
