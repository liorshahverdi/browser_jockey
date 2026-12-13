import {test, expect} from '@playwright/test';
import {encodeFloatWav} from '../../app/static/js/stem-spike/audio.js';

function tone(hz) {
    const samples = Float32Array.from({length: 44100 * 12}, (_,i) => .12 * Math.sin(2*Math.PI*i*hz/44100));
    return {name:`${hz}.wav`, mimeType:'audio/wav', buffer:Buffer.from(encodeFloatWav([samples,samples]))};
}

test('3D frames pause offscreen and resume when the visualizer returns', async ({page}) => {
    await page.addInitScript(() => {
        window.framesDrawn = 0;
        for (const gl of [WebGLRenderingContext, WebGL2RenderingContext]) {
            const clear = gl.prototype.clear;
            gl.prototype.clear = function(mask) {
                if (this.canvas.parentElement?.id === 'visualizer-container') window.framesDrawn++;
                return clear.call(this, mask);
            };
        }
    });
    await page.goto('/browser_jockey/');
    await page.locator('#audioFile1').setInputFiles(tone(440));
    await page.click('#playBtn1');
    const visualizer = page.locator('#visualizer-container canvas');
    await visualizer.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => window.framesDrawn > 2);
    await page.locator('#libraryToggle').scrollIntoViewIfNeeded();
    await expect(visualizer).not.toBeInViewport();
    const pausedAt = await page.evaluate(async () => {
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        await frame();
        await frame();
        const before = window.framesDrawn;
        for (let i = 0; i < 5; i++) await frame();
        return {before, after: window.framesDrawn};
    });
    expect(pausedAt.after).toBe(pausedAt.before);
    await visualizer.scrollIntoViewIfNeeded();
    await page.waitForFunction(before => window.framesDrawn > before, pausedAt.after);
});

test('key analysis runs off the UI thread and reports the replacement deck key', async ({page}) => {
    await page.addInitScript(() => {
        window.keyWorkers = 0;
        window.Worker = class extends Worker {
            constructor(url, options) {
                super(url, options);
                if (String(url).endsWith('/key-worker.js')) window.keyWorkers++;
            }
        };
    });
    await page.goto('/browser_jockey/');
    await page.locator('#audioFile1').setInputFiles(tone(880));
    await expect(page.locator('#fileName1')).toHaveText('880.wav');
    expect(await page.evaluate(() => window.keyWorkers)).toBe(1);
    await page.locator('#audioFile1').setInputFiles(tone(659));
    await expect(page.locator('#fileName1')).toHaveText('659.wav');
    await expect(page.locator('#key1')).toHaveText('E');
});

test('picker cancellation and failed disk writes release the tap without stopping the deck', async ({page}) => {
    await page.addInitScript(() => {
        let attempts = 0;
        window.showSaveFilePicker = async () => {
            if (++attempts === 1) throw new DOMException('Cancelled', 'AbortError');
            return {name:'full.wav', createWritable:async () => ({
                async write(chunk) { if (chunk.byteLength > 44) throw new Error('disk full'); },
                async abort() { window.aborted = true; }
            })};
        };
    });
    await page.goto('/browser_jockey/');
    await page.locator('#audioFile1').setInputFiles(tone(440));
    await expect(page.locator('#fileName1')).toHaveText('440.wav');
    await page.click('#playBtn1');
    await page.click('#recordLiveWavBtn');
    await expect(page.locator('#liveWavStatus')).toContainText('cancelled');
    await page.click('#recordLiveWavBtn');
    await expect(page.locator('#liveWavStatus')).toContainText('WAV not saved: disk full');
    expect(await page.evaluate(() => window.aborted)).toBe(true);
    expect(await page.locator('#audioElement1').evaluate(audio => audio.paused)).toBe(false);
    await expect(page.locator('#recordLiveWavBtn')).toBeEnabled();
    await expect(page.locator('#stopRecordBtn')).toBeHidden();
});

test('one streaming WAV includes consecutive deck swaps and a simultaneous mix', async ({page}) => {
    // Replace only the native picker, using a real Chromium writable file in the test origin.
    await page.addInitScript(() => {
        window.showSaveFilePicker = async () => {
            const dir = await navigator.storage.getDirectory();
            window.take = await dir.getFileHandle('take.wav', {create:true});
            return window.take;
        };
    });
    await page.goto('/browser_jockey/');
    await expect(page.locator('#performancePanel')).toHaveCount(0);
    await page.goto('/browser_jockey/?diagnostics=1');
    await expect(page.locator('#performancePanel')).toHaveCount(1);
    await page.click('#libraryToggle');
    await page.locator('#libraryFiles').setInputFiles([tone(440),tone(660),tone(880)]);
    async function play(deck,hz) {
        await page.getByRole('button',{name:`Load ${hz}.wav into Deck ${deck}`}).click();
        await expect(page.locator(`#fileName${deck}`)).toHaveText(`${hz}.wav`);
        await page.click(`#playBtn${deck}`);
        await page.waitForFunction(n => !document.querySelector(`#audioElement${n}`).paused, deck);
    }
    await play(1,440);
    await page.click('#recordLiveWavBtn', {timeout:3000});
    await expect(page.locator('#liveWavStatus')).toContainText('Recording');
    await page.waitForTimeout(600);
    await play(2,660);
    await page.waitForTimeout(650);
    await play(1,880);
    await page.waitForTimeout(700);
    await page.click('#stopRecordBtn');
    await expect(page.locator('#liveWavStatus')).toContainText('Saved');
    const result = await page.evaluate(async () => {
        const file = await window.take.getFile();
        const bytes = await file.arrayBuffer();
        const header = new DataView(bytes);
        const rate = header.getUint32(24,true);
        const samples = new Int16Array(bytes,44);
        const windows = [];
        const size = rate/10;
        for (let i=0;i+size<samples.length/2;i+=size) {
            windows.push([440,660,880].map(f=>{
                let re=0, im=0;
                for(let j=0;j<size;j++) {
                    const phase=2*Math.PI*j*f/rate;
                    re+=samples[(i+j)*2]*Math.cos(phase);
                    im+=samples[(i+j)*2]*Math.sin(phase);
                }
                return Math.hypot(re,im)/size > 20;
            }));
        }
        return {bytes:file.size, data:header.getUint32(40,true), channels:header.getUint16(22,true), windows};
    });
    const metrics = await page.evaluate(async () => {
        const { performanceSnapshot } = await import('./app/static/js/modules/performance-monitor.js');
        return performanceSnapshot();
    });
    expect(metrics.loads.count).toBe(3);
    expect(metrics.loads.maxMs).toBeGreaterThan(0);
    expect(metrics.sources).toBe(2);
    expect(metrics.recording.bytes).toBe(result.data);
    expect(metrics.recording.maxPending).toBeGreaterThan(0);
    expect(metrics.recording.pending).toBe(0);
    expect(metrics.recording.stoppedMs).toBeGreaterThan(metrics.recording.startedMs);
    expect(metrics.recording.finalizeMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(metrics)).not.toContain('440.wav');
    expect(result.data).toBe(result.bytes-44);
    expect(result.channels).toBe(2);
    expect(result.windows).toContainEqual([true,false,false]);
    expect(result.windows).toContainEqual([true,true,false]);
    expect(result.windows).toContainEqual([false,true,true]);
    expect(result.windows.every(w=>w.some(Boolean))).toBe(true);
});
