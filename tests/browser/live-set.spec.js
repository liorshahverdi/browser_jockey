import {test, expect} from '@playwright/test';
import {encodeFloatWav} from '../../app/static/js/stem-spike/audio.js';

function tone(hz) {
    const samples = Float32Array.from({length: 44100 * 12}, (_,i) => .12 * Math.sin(2*Math.PI*i*hz/44100));
    return {name:`${hz}.wav`, mimeType:'audio/wav', buffer:Buffer.from(encodeFloatWav([samples,samples]))};
}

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
