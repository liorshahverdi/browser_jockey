import { test, expect } from '@playwright/test';
import { encodeFloatWav } from '../../app/static/js/stem-spike/audio.js';

// Observe only live edges to the hardware destination. Do not reconnect the
// mixer, resume the context, or use the recorder as a proxy for the speakers.
function observeSpeakerEdges() {
    const edges = new Map();
    const { connect, disconnect } = AudioNode.prototype;
    AudioNode.prototype.connect = function (target, ...args) {
        const result = connect.call(this, target, ...args);
        if (this.context instanceof AudioContext && target === this.context.destination && !edges.has(this)) {
            const probe = this.context.createAnalyser();
            probe.fftSize = 4096;
            probe.smoothingTimeConstant = 0;
            connect.call(this, probe);
            edges.set(this, probe);
        }
        return result;
    };
    AudioNode.prototype.disconnect = function (...args) {
        const result = disconnect.apply(this, args);
        if (edges.has(this) && (!args.length || args[0] === 0 || args[0] === this.context.destination)) {
            if (args[0] === this.context.destination) disconnect.call(this, edges.get(this));
            edges.delete(this);
        }
        return result;
    };
    window.speakerLevel = hz => {
        let peak = -Infinity;
        for (const probe of edges.values()) {
            if (probe.context.state !== 'running') continue;
            const bins = new Float32Array(probe.frequencyBinCount);
            probe.getFloatFrequencyData(bins);
            const bin = Math.round(hz * probe.fftSize / probe.context.sampleRate);
            peak = Math.max(peak, bins[bin]);
        }
        return peak;
    };
}

function tone(hz) {
    const samples = Float32Array.from({ length: 44100 * 15 }, (_, i) => .12 * Math.sin(2 * Math.PI * i * hz / 44100));
    return { name: 'Check.wav', mimeType: 'audio/wav', buffer: Buffer.from(encodeFloatWav([samples, samples])) };
}

test('diagnostics speaker test bypasses a muted deck and stops on its own', async ({page}) => {
    await page.addInitScript(observeSpeakerEdges);
    await page.goto('/browser_jockey/?diagnostics=1');
    await page.locator('#audioFile1').setInputFiles(tone(440));
    await page.click('#playBtn1');
    await expect(page.locator('#deck1 .output-check')).toContainText(/Master −?\d+ dB/);
    await page.uncheck('#routeTrack1');
    await expect(page.locator('#deck1 .output-check')).toContainText('Master silent');
    await page.locator('#deck1 .output-check button').click();
    const beep = () => page.evaluate(() => window.speakerLevel(880));
    await expect.poll(beep, {intervals: [50]}).toBeGreaterThan(-48);
    await expect.poll(beep).toBeLessThan(-75);
});

for (const deck of [1, 2]) {
    for (const source of ['picker', 'library']) {
        test(`Deck ${deck} alone via ${source}: speaker signal follows Play, routing and Pause`, async ({page}) => {
            await page.addInitScript(observeSpeakerEdges);
            await page.goto('/browser_jockey/');
            const hz = deck === 1 ? 440 : 660;
            const signal = () => page.evaluate(frequency => window.speakerLevel(frequency), hz);
            if (source === 'picker') {
                await page.locator(`#audioFile${deck}`).setInputFiles(tone(hz));
            } else {
                await page.click('#libraryToggle');
                await page.locator('#libraryFiles').setInputFiles(tone(hz));
                await page.getByRole('button', {name: `Load Check.wav into Deck ${deck}`}).click();
            }
            await page.click(`#playBtn${deck}`);
            await expect.poll(signal, {message: 'Play must deliver the test tone to the speaker output'}).toBeGreaterThan(-45);

            const route = page.locator(`#routeTrack${deck}`);
            await route.uncheck();
            await expect.poll(signal, {message: 'Disabling this deck in Master Routing must silence it'}).toBeLessThan(-75);
            await route.check();
            await expect.poll(signal, {message: 'Re-enabling the deck must restore output'}).toBeGreaterThan(-45);
            await page.click(`#pauseBtn${deck}`);
            await expect.poll(signal, {message: 'Pause must silence the output'}).toBeLessThan(-75);
        });
    }
}
