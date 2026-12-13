import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { encodeFloatWav } from '../../app/static/js/stem-spike/audio.js';
const tone = () => {
    const pcm = Float32Array.from({ length: 441000 }, (_, i) => .05 * Math.sin(i * 2 * Math.PI * 220 / 44100));
    return { name: 'deck.wav', mimeType: 'audio/wav', buffer: Buffer.from(encodeFloatWav([pcm, pcm])) };
};
async function setup(page, real = false) {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.addInitScript(real => {
        const NativeWorker = Worker;
        if (!real) window.Worker = class extends NativeWorker {
            constructor(url, options) {
                if (!String(url).endsWith('/stem-spike/separation-worker.js')) { super(url, options); return; }
                return { terminate() { this.terminated = true; }, async postMessage(data) {
                    const { encodeFloatWav } = await import('/browser_jockey/app/static/js/stem-spike/audio.js');
                    const wav = new Blob([encodeFloatWav([data.mix.slice(0, data.frames).map(v => v / 4), data.mix.slice(data.frames).map(v => v / 4)])]);
                    setTimeout(() => {
                        if (!this.terminated) this.onmessage?.({ data: { id: data.id, type: 'result',
                            wavs: Object.fromEntries(['drums','bass','other','vocals'].map(name => [name, wav])) } });
                    }, window.stemDelay || 0);
                } };
            }
        };
        window.deckEdges = new Map(); window.deckSources = [];
        const connect = AudioNode.prototype.connect, disconnect = AudioNode.prototype.disconnect;
        AudioNode.prototype.connect = function (node, ...args) {
            if (node instanceof AudioNode) {
                const edges = window.deckEdges.get(this) || new Set(); edges.add(node); window.deckEdges.set(this, edges);
            }
            return connect.call(this, node, ...args);
        };
        AudioNode.prototype.disconnect = function (...args) {
            if (!args.length) window.deckEdges.delete(this);
            else if (args[0] instanceof AudioNode) window.deckEdges.get(this)?.delete(args[0]);
            return disconnect.apply(this, args);
        };
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function (...args) {
            if (!(this.context instanceof OfflineAudioContext)) window.deckSources.push({ source: this, args });
            return start.apply(this, args);
        };
    }, real);
    page.on('dialog', dialog => dialog.accept());
    await page.goto('/browser_jockey/?stems=1');
    await page.locator('#audioFile1').setInputFiles(tone());
    await expect(page.locator('#playBtn1')).toBeEnabled();
}
async function prepare(page, number, timeout = 30000) {
    const panel = page.locator(`#stemDeckPanel${number}`);
    await panel.getByRole('button', { name: 'Prepare deck stems', exact: true }).click();
    await expect(panel.getByRole('status')).toContainText('Deck stems ready', { timeout });
    return panel;
}

test('a loaded deck accepts preparation before the next polling tick', async ({page}) => {
    // A delayed UI timer must not turn the first enabled click into a no-op.
    await page.addInitScript(() => {
        const schedule = window.setInterval;
        window.setInterval = (callback, delay, ...args) =>
            schedule(callback, delay === 200 ? 60000 : delay, ...args);
    });
    await setup(page);
    await prepare(page, 1, 5000);
});

test('deck stems use common starts, existing fader/master routing, exclusive modes and cleanup (inference double)', async ({ page }) => {
    await setup(page);
    const panel = await prepare(page, 1);
    await expect(page.locator('#reverseLoopBtn1')).toBeEnabled();
    await expect(page.locator('#exportStem1')).toBeDisabled();
    await page.evaluate(() => { window.deckSources = []; });
    await page.locator('#playBtn1').click();
    await expect.poll(() => page.evaluate(() => window.deckSources.length)).toBe(4);
    const starts = await page.evaluate(() => window.deckSources.map(row => row.args));
    expect(new Set(starts.map(args => JSON.stringify(args))).size).toBe(1);
    const graph = await page.evaluate(() => {
        const seen = new Set(), stack = [window.deckSources[0].source];
        while (stack.length) { const node = stack.pop(); if (seen.has(node)) continue; seen.add(node); stack.push(...(window.deckEdges.get(node) || [])); }
        return { destination: [...seen].some(n => n instanceof AudioDestinationNode),
            media: [...window.deckEdges.keys()].filter(n => n instanceof MediaElementAudioSourceNode).map(n => ({ muted: n.mediaElement.muted, paused: n.mediaElement.paused })) };
    });
    expect(graph.destination).toBe(true);
    expect(graph.media.some(row => row.muted && row.paused)).toBe(true);
    await page.evaluate(() => {
        // Tone.js drives some zero-base gains through AudioParams. Graph traversal
        // treating gain.value === 0 as silence is wrong; measure rendered output.
        const context = window.deckSources[0].source.context;
        const analyser = context.createAnalyser(); analyser.fftSize = 2048;
        const faderProbe = context.createAnalyser(); faderProbe.fftSize = 2048;
        let faderConnected = false;
        const seen = new Set(), stack = [window.deckSources[0].source];
        while (stack.length) {
            const node = stack.pop(); if (seen.has(node)) continue; seen.add(node);
            const targets = window.deckEdges.get(node) || new Set();
            if (!faderConnected && [...targets].some(target => target instanceof StereoPannerNode)) {
                node.connect(faderProbe); faderConnected = true;
            }
            if (targets.has(context.destination)) { node.connect(analyser); break; }
            stack.push(...targets);
        }
        window.deckRms = (atFader = false) => {
            const probe = atFader ? faderProbe : analyser;
            const pcm = new Float32Array(probe.fftSize); probe.getFloatTimeDomainData(pcm);
            return Math.sqrt(pcm.reduce((sum, sample) => sum + sample * sample, 0) / pcm.length);
        };
        const volume = document.getElementById('volumeSlider1'); volume.value = 0; volume.dispatchEvent(new Event('input'));
    });
    // Measure fader silence before effect tails; then prove nonzero master output.
    await expect.poll(() => page.evaluate(() => window.deckRms(true))).toBeLessThan(1e-5);
    await page.evaluate(() => { const volume = document.getElementById('volumeSlider1'); volume.value = 100; volume.dispatchEvent(new Event('input')); });
    await expect.poll(() => page.evaluate(() => window.deckRms(true))).toBeGreaterThan(.001);
    await expect.poll(() => page.evaluate(() => window.deckRms())).toBeGreaterThan(.001);
    await panel.getByLabel('Track 1 bass solo').check();
    await expect.poll(() => page.evaluate(() => window.deckSources.map(row => [...window.deckEdges.get(row.source)][0].gain.value))).toEqual([0, 1, 0, 0]);
    await page.locator('#pauseBtn1').click();
    const stopped = await page.evaluate(() => window.deckSources.every(row => !window.deckEdges.has(row.source)));
    expect(stopped).toBe(true);
    await panel.getByRole('button', { name: 'Use original', exact: true }).click();
    await page.locator('#playBtn1').click();
    await expect.poll(() => page.evaluate(() => window.deckSources.length)).toBe(5);
    await page.locator('#stopBtn1').click();
    await panel.getByRole('button', { name: 'Return to normal deck' }).click();
    await expect(page.locator('#pitchSlider1')).toBeEnabled();
    await expect(page.locator('#exportStem1')).toBeEnabled();
    expect(await page.evaluate(() => [...window.deckEdges.keys()].filter(n => n instanceof MediaElementAudioSourceNode).every(n => !n.mediaElement.muted))).toBe(true);
});

test('both decks prepare independently and replacement cancels stale work', async ({ page }) => {
    await setup(page);
    await page.locator('#audioFile2').setInputFiles(tone());
    await expect(page.locator('#playBtn2')).toBeEnabled();
    await prepare(page, 1); await prepare(page, 2);
    await page.evaluate(() => { window.deckSources = []; });
    await page.locator('#playBtn1').click(); await page.locator('#playBtn2').click();
    await expect.poll(() => page.evaluate(() => window.deckSources.length)).toBe(8);
    await page.locator('#stopBtn1').click(); await page.locator('#stopBtn2').click();
    await page.locator('#audioFile1').setInputFiles(tone());
    await expect(page.locator('#stemDeckPanel1').getByRole('button', { name: 'Use original', exact: true })).toBeDisabled();
    await page.evaluate(() => { window.stemDelay = 10000; });
    await page.locator('#stemDeckPanel1').getByRole('button', { name: 'Prepare deck stems', exact: true }).click();
    await expect(page.locator('#stemDeckPanel1').getByRole('button', { name: 'Cancel preparation' })).toBeEnabled();
    await page.locator('#audioFile1').setInputFiles(tone());
    await expect(page.locator('#stemDeckPanel1').getByRole('button', { name: 'Cancel preparation' })).toBeDisabled();
    await expect(page.locator('#stemDeckPanel2').getByRole('button', { name: 'Use original', exact: true })).toBeEnabled();
});

test('waveform seek and native A–B loops stay aligned; recording route includes stems', async ({ page }) => {
    await setup(page); await prepare(page, 1);
    await page.evaluate(() => { window.deckSources = []; });
    await page.locator('#playBtn1').click();
    await expect.poll(() => page.evaluate(() => window.deckSources.length)).toBe(4);
    const canvas = page.locator('#waveform1');
    const box = await canvas.boundingBox();
    await canvas.click({ position: { x: box.width * .3, y: box.height / 2 } });
    await expect.poll(() => page.evaluate(() => window.deckSources.length)).toBe(8);
    const seek = await page.evaluate(() => window.deckSources.slice(-4).map(row => row.args));
    expect(new Set(seek.map(args => JSON.stringify(args))).size).toBe(1);
    expect(seek[0][1]).toBeCloseTo(3, 1);
    await page.locator('#loopBtn1').click();
    await page.locator('#loopStartInput1').fill('1');
    await page.locator('#loopEndInput1').fill('2');
    await expect.poll(() => page.evaluate(() => window.deckSources.slice(-4).every(({ source }) => source.loop && source.loopStart === 1 && source.loopEnd === 2))).toBe(true);
    await expect(page.locator('#exportLoop1')).toBeDisabled();
    await page.locator('#recordBtn').click();
    expect(await page.evaluate(() => {
        const seen = new Set(), stack = [window.deckSources.at(-1).source];
        while (stack.length) { const node = stack.pop(); if (seen.has(node)) continue; seen.add(node); stack.push(...(window.deckEdges.get(node) || [])); }
        return [...seen].some(node => node instanceof MediaStreamAudioDestinationNode);
    })).toBe(true);
    await page.locator('#stopRecordBtn').click();
    await page.locator('#stopBtn1').click();
});

test('deck controls operate on the stem clock: transforms, reverse, cues, slip, rolls and jumps', async ({ page }) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await setup(page); await prepare(page, 1);
    await page.evaluate(async () => {
        const { StemDeckTransport } = await import('/browser_jockey/app/static/js/modules/stem-deck-transport.js');
        const play = StemDeckTransport.prototype.play;
        StemDeckTransport.prototype.play = function (...args) { window.testDeck = this; return play.apply(this, args); };
    });
    await page.locator('#playBtn1').click();
    await page.locator('#pauseBtn1').click();
    await expect.poll(() => page.evaluate(() => window.testDeck.playing)).toBe(false);
    // Invoke actual slider handlers; do not substitute a pitch-processor double.
    await expect(page.locator('#tempoSlider1')).toBeEnabled();
    const setSlider = (id, value) => page.locator(`#${id}`).evaluate((input, value) => {
        input.value = value; input.dispatchEvent(new Event('input', { bubbles: true }));
    }, String(value));
    await setSlider('tempoSlider1', 1.25);
    await setSlider('stretchSlider1', .8);
    await setSlider('pitchSlider1', 3);
    expect(await page.evaluate(() => window.testDeck.rate)).toBeCloseTo(1, 6);
    await setSlider('tempoSlider1', 1);
    await setSlider('stretchSlider1', 1);
    await setSlider('pitchSlider1', 0);
    // Stationary transport makes cue coordinates deterministic.
    await page.evaluate(() => window.testDeck.seek(3));
    await page.locator('#hotCue1_0').click();
    await page.evaluate(() => window.testDeck.seek(6));
    await page.keyboard.press('1');
    await expect.poll(() => page.evaluate(() => window.testDeck.positionAt())).toBeCloseTo(3, 2);
    await page.locator('#loopBtn1').click();
    await page.locator('#loopStartInput1').fill('1'); await page.locator('#loopEndInput1').fill('4');
    await page.locator('#reverseLoopBtn1').click();
    await expect.poll(() => page.evaluate(() => ({ reverse: window.testDeck.reverse, loop: window.testDeck.loop })))
        .toEqual({ reverse: true, loop: { start: 1, end: 4 } });
    await page.locator('#playBtn1').click();
    await expect.poll(() => page.evaluate(() => [...window.testDeck.sources].every(s => s.buffer.duration === 3 && s.loop))).toBe(true);
    await page.locator('#pauseBtn1').click();
    await page.locator('#reverseLoopBtn1').click();
    await page.locator('#loopBtn1').click();
    await expect.poll(() => page.evaluate(() => window.testDeck.loop)).toBe(null);
    await page.evaluate(() => window.testDeck.seek(3));
    await page.locator('#slipBtn1').dispatchEvent('mousedown');
    await page.evaluate(() => window.testDeck.seek(6));
    await page.evaluate(() => window.dispatchEvent(new MouseEvent('mouseup')));
    await expect.poll(() => page.evaluate(() => window.testDeck.positionAt())).toBe(3);
    // Generated tone has a detected BPM; assert UI actions really reach the transport.
    const jump = page.locator('.jump-btn[data-track="1"][data-beats="1"]');
    await expect(jump).toBeEnabled(); await jump.click();
    expect(await page.evaluate(() => window.testDeck.positionAt())).toBeGreaterThan(3);
    const roll = page.locator('.roll-btn[data-track="1"]').first();
    await expect(roll).toBeEnabled(); await roll.dispatchEvent('mousedown');
    expect(await page.evaluate(() => !!window.testDeck.loop && !!window.testDeck.slip)).toBe(true);
    await page.evaluate(() => window.dispatchEvent(new MouseEvent('mouseup')));
    await expect.poll(() => page.evaluate(() => window.testDeck.loop)).toBe(null);
    expect(await page.evaluate(() => window.testDeck.slip)).toBe(null);
    await page.locator('#stopBtn1').click();
    expect(errors).toEqual([]);
});

test('missing pitch processor locks transforms without disabling stem playback', async ({ page }) => {
    await page.route('**/tone@*/**', route => route.abort());
    await setup(page);
    const panel = await prepare(page, 1);
    await expect(panel.getByRole('status')).toContainText('Pitch processor unavailable');
    for (const id of ['tempoSlider1', 'stretchSlider1', 'pitchSlider1', 'exportStem1']) {
        await expect(page.locator(`#${id}`)).toBeDisabled();
    }
    await page.evaluate(() => { window.deckSources = []; });
    await page.locator('#playBtn1').click();
    await expect.poll(() => page.evaluate(() => window.deckSources.length)).toBe(4);
    expect(await page.evaluate(() => window.deckSources.every(({ source }) => source.playbackRate.value === 1))).toBe(true);
    await page.locator('#stopBtn1').click();
    await panel.getByRole('button', { name: 'Return to normal deck' }).click();
    await expect(page.locator('#tempoSlider1')).toBeEnabled();
});

test('real model prepares and plays a deck without a manual file handoff', async ({ page }, testInfo) => {
    test.skip(!process.env.STEM_DECK_REAL, 'Real inference is opt-in.');
    test.setTimeout(15 * 60 * 1000);
    const nonGet = [];
    page.on('request', request => { if (request.method() !== 'GET') nonGet.push(request.url()); });
    await setup(page, true);
    const started = Date.now();
    await prepare(page, 1, 14 * 60 * 1000);
    await page.evaluate(() => { window.deckSources = []; });
    await page.locator('#playBtn1').click();
    await expect.poll(() => page.evaluate(() => window.deckSources.length)).toBe(4);
    const sources = await page.evaluate(() => window.deckSources.map(({ source, args }) => ({
        frames: source.buffer.length, rate: source.buffer.sampleRate, duration: source.buffer.duration, start: args })));
    expect(sources.every(row => row.frames === 441000 && row.duration === 10)).toBe(true);
    expect(new Set(sources.map(row => JSON.stringify(row.start))).size).toBe(1);
    expect(nonGet).toEqual([]);
    await page.locator('#stopBtn1').click();
    const evidencePath = testInfo.outputPath('deck-real-inference.json');
    await writeFile(evidencePath, JSON.stringify({ fixture: '10-second generated stereo 220 Hz tone', elapsedMs: Date.now() - started, sources, nonGet,
        scope: 'Actual model inference and live deck scheduling. Not musical quality, full-song deck stress or advanced transport/export parity.' }, null, 2));
    await testInfo.attach('deck-real-inference', { path: evidencePath, contentType: 'application/json' });
});
