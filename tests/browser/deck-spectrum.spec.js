import { test, expect } from '@playwright/test';
import { encodeFloatWav } from '../../app/static/js/stem-spike/audio.js';

function tone(hz) {
    const channel = Float32Array.from({length: 44100 * 15}, (_, i) => .15 * Math.sin(2 * Math.PI * i * hz / 44100));
    return {name: `${hz}.wav`, mimeType: 'audio/wav', buffer: Buffer.from(encodeFloatWav([channel, channel]))};
}

// Read actual rendered bars, not a flag reporting that a draw was attempted.
async function litBand(canvas) {
    return canvas.evaluate(el => {
        const {width, height} = el;
        const y = Math.floor(height * .45);
        const pixels = el.getContext('2d').getImageData(0, y, width, 1).data;
        const xs = [];
        for (let x = 0; x < width; x++) {
            if (pixels[x * 4 + 2] > 160 && pixels[x * 4 + 3] > 180) xs.push(x);
        }
        if (!xs.length) return 'quiet';
        return xs[Math.floor(xs.length / 2)] < width / 2 ? 'low' : 'high';
    });
}

async function hasBassHistory(canvas) {
    return canvas.evaluate(el => {
        const scale = el.height / el.clientHeight;
        const x = Math.round(50 * scale); // skip the BASS label
        const y = Math.round(92 * scale); // above the center line
        const pixels = el.getContext('2d').getImageData(x, y, el.width - x, 1).data;
        return pixels.some((value, index) => index % 4 === 2 && value > 160);
    });
}

test('deck spectra stay independent before the crossfader, follow replacement and settle on pause', async ({page}) => {
    await page.setViewportSize({width: 1540, height: 960});
    await page.goto('/browser_jockey/');
    const left = page.locator('#deck1 .deck-spectrum');
    const right = page.locator('#deck2 .deck-spectrum');
    await expect(left).toBeVisible();
    await expect(right).toBeVisible();
    await page.locator('#audioFile1').setInputFiles(tone(86));
    await page.locator('#audioFile2').setInputFiles(tone(4000));
    await page.locator('#crossfader').fill('100');
    await page.click('#playBtn1');
    await expect.poll(() => litBand(left)).toBe('low');
    expect(await litBand(right)).toBe('quiet');
    await page.click('#playBtn2');
    await expect.poll(() => litBand(right)).toBe('high');
    await expect.poll(() => hasBassHistory(left)).toBe(true);
    expect(await hasBassHistory(right)).toBe(false);
    await page.locator('#crossfader').fill('0');
    await page.click('#pauseBtn1');
    await expect.poll(() => litBand(left)).toBe('quiet');
    expect(await litBand(right)).toBe('high');
    await page.locator('#audioFile1').setInputFiles(tone(3000));
    await expect(page.locator('#fileName1')).toHaveText('3000.wav');
    await page.click('#playBtn1');
    await expect.poll(() => litBand(left)).toBe('high');
    expect(await hasBassHistory(left)).toBe(false);
    await page.locator('#deck1 .spectrum-panel summary').click();
    await expect(left).toBeHidden();
    await expect(right).toBeVisible();
    await page.locator('#deck1 .spectrum-panel summary').click();
    await expect.poll(() => litBand(left)).toBe('high');
});
