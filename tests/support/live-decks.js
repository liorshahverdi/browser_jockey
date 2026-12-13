import { expect } from '@playwright/test';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

// A library of 100 distinct filenames, backed by two reusable tone fixtures.
// Build inside the test browser to avoid shipping hundreds of MB over Playwright.
async function importTones(page) {
    return page.evaluate(async () => {
        const { encodeFloatWav } = await import('./app/static/js/stem-spike/audio.js');
        function tone(hz) {
            const channel = Float32Array.from({length: 44100 * 12}, (_, i) =>
                .12 * Math.sin(2 * Math.PI * i * hz / 44100));
            return new Blob([encodeFloatWav([channel, channel])]);
        }
        const tones = [tone(440), tone(660)];
        const transfer = new DataTransfer();
        for (let i = 0; i < 100; i++) {
            const file = new File([tones[i % 2]], `Tone-${i}.wav`, {type: 'audio/wav'});
            transfer.items.add(file);
        }
        document.querySelector('#libraryToggle').dispatchEvent(new DragEvent('drop', {
            bubbles: true, dataTransfer: transfer
        }));
        return Array.from(transfer.files, file => file.name);
    });
}

export async function populateLibrary(page, directory) {
    if (!directory) return importTones(page);
    const entries = await readdir(directory, {withFileTypes: true});
    const names = entries.filter(entry => entry.isFile() && /\.(wav|mp3|m4a|aac|ogg|flac|opus)$/i.test(entry.name))
        .map(entry => entry.name).sort();
    if (names.length < 2) throw new Error('BJ_MUSIC_DIR needs at least two local songs');
    await page.locator('#libraryFiles').setInputFiles(names.map(name => path.resolve(directory, name)));
    return names;
}

async function setControl(page, id, value) {
    await page.locator(`#${id}`).evaluate((el, value) => {
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
}

export async function cueAndPlay(page, deck, name, intervalSeconds) {
    await page.fill('#librarySearch', name);
    await page.getByRole('button', {name: `Load ${name} into Deck ${deck}`, exact: true}).click();
    await expect(page.locator(`#fileName${deck}`)).toHaveText(name, {timeout: 30000});
    await page.waitForFunction(n => document.querySelector(`#audioElement${n}`).readyState >= 2, deck);
    const duration = await page.locator(`#audioElement${deck}`).evaluate(el => el.duration);
    if (duration < 3) throw new Error('Use tracks at least three seconds long for A–B looping');

    await page.click(`#loopBtn${deck}`);
    await setControl(page, `loopStartInput${deck}`, 0.25);
    await setControl(page, `loopEndInput${deck}`, Math.min(duration - 1, Math.max(2, intervalSeconds / 2)));
    await setControl(page, `filterSlider${deck}`, 14000);
    await page.click(`#playBtn${deck}`);
    await page.waitForFunction(n => {
        const media = document.querySelector(`#audioElement${n}`);
        return !media.paused && media.currentTime > 0.1;
    }, deck);
}

export async function fadeTo(page, deck) {
    const end = deck === 1 ? 0 : 100;
    await page.locator('#crossfader').evaluate(async (slider, target) => {
        const start = Number(slider.value);
        for (let step = 1; step <= 12; step++) {
            await new Promise(resolve => requestAnimationFrame(resolve));
            slider.value = start + (target - start) * step / 12;
            slider.dispatchEvent(new Event('input', {bubbles: true}));
        }
    }, end);
}
