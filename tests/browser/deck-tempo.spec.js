import { test, expect } from '@playwright/test';
import { encodeFloatWav } from '../../app/static/js/stem-spike/audio.js';

function beatTrack() {
    // Short bursts spaced half a second apart.
    const samples = Float32Array.from({length: 44100 * 10}, (_, i) =>
        i % 22050 < 2205 ? .15 * Math.sin(i * .04) : 0);
    return { name: 'Beats.wav', mimeType: 'audio/wav', buffer: Buffer.from(encodeFloatWav([samples, samples])) };
}

test('live BPM follows both tempos without rescaling sync or source loop points', async ({page}) => {
    await page.goto('/browser_jockey/');
    const track = beatTrack();
    for (const deck of [1, 2]) {
        await page.locator(`#audioFile${deck}`).setInputFiles(track);
        await expect(page.locator(`#bpm${deck}`)).toHaveText(/^\d+(\.\d+)?$/);
    }
    const source = Number(await page.locator('#bpm1').textContent());
    const tempo = page.locator('#tempoSlider1');
    for (const rate of [1.25, .85, 1, 1.1]) {
        await tempo.fill(String(rate));
        const expected = (source * rate).toFixed(1);
        await expect(page.locator('#bpm1')).toHaveText(expected);
        await expect(page.locator('#beatGridBPM1')).toHaveText(expected);
        expect(Number(await page.locator('#bpm2').textContent())).toBe(source);
    }
    await page.click('#syncTrack1to2Btn');
    await expect(page.locator('#tempoSlider2')).toHaveValue('1.1');
    await expect(page.locator('#bpm2')).toHaveText((source * 1.1).toFixed(1));
    await page.locator('#tempoSlider2').fill('0.95');
    await expect(page.locator('#syncStatusText')).toContainText(`${(source * .95).toFixed(1)} BPM`);
    await page.click('#loopBtn1');
    await page.click('.quick-loop-btn[data-track="1"][data-bars="1"]');
    expect(Number(await page.locator('#loopEndInput1').inputValue())).toBeCloseTo(240 / source, 2);
});

test('replacement playback uses the tempo shown on the deck', async ({page}) => {
    await page.goto('/browser_jockey/');
    const picker = page.locator('#audioFile1');
    await picker.setInputFiles(beatTrack());
    await expect(page.locator('#playBtn1')).toBeEnabled();
    await page.locator('#tempoSlider1').fill('1.25');
    await picker.setInputFiles({...beatTrack(), name: 'Next.wav'});
    await expect(page.locator('#fileName1')).toHaveText('Next.wav');
    await page.click('#playBtn1');
    await expect(page.locator('#audioElement1')).toHaveJSProperty('playbackRate', 1.25);
    await expect(page.locator('#bpm1')).toHaveText('150.0');
});
