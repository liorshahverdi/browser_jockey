import { test, expect } from '@playwright/test';
import { encodeFloatWav } from '../../app/static/js/stem-spike/audio.js';

const pcm = Float32Array.from({ length: 44100 }, (_, i) => .1 * Math.sin(i * .05));
const buffer = Buffer.from(encodeFloatWav([pcm, pcm]));
const song = name => ({ name, mimeType: 'audio/wav', buffer });

test('file drops on the collapsed header and list append without interrupting a playing deck', async ({page}) => {
    await page.goto('/browser_jockey/');
    await page.locator('#audioFile1').setInputFiles(song('Playing.wav'));
    await expect(page.locator('#fileName1')).toHaveText('Playing.wav');
    await page.locator('#audioElement1').evaluate(audio => { audio.loop = true; });
    await page.click('#playBtn1');
    await page.waitForFunction(() => !document.querySelector('#audioElement1').paused);
    const drop = (selector, names) => page.locator(selector).first().evaluate((target, names) => {
        const dataTransfer = new DataTransfer();
        for (const name of names) dataTransfer.items.add(new File(['test'], name, {lastModified: 1}));
        const event = type => new DragEvent(type, {bubbles:true, cancelable:true, dataTransfer});
        const allowed = !target.dispatchEvent(event('dragover'));
        const highlighted = document.querySelector('#trackLibrary').classList.contains('drag-over');
        const accepted = !target.dispatchEvent(event('drop'));
        return allowed && highlighted && accepted;
    }, names);
    expect(await drop('#libraryToggle', ['A.wav','B.mp3','ignored.txt'])).toBe(true);
    await expect(page.locator('.library-row')).toHaveCount(2);
    await expect(page.locator('#librarySearch')).toBeVisible();
    expect(await drop('.library-name', ['A.wav','C.flac'])).toBe(true);
    await expect(page.locator('.library-row')).toHaveCount(3);
    await expect(page.locator('#trackLibrary')).not.toHaveClass(/drag-over/);
    await expect(page.locator('#libraryStatus')).toContainText('1 duplicates');
    await page.locator('.library-row').first().getByText('Deck 1', {exact:true}).click();
    await expect(page.locator('#libraryStatus')).toContainText('Cannot load A.wav');
    await expect(page.locator('#fileName1')).toHaveText('Playing.wav');
    expect(await page.locator('#audioElement1').evaluate(audio => audio.paused)).toBe(false);
    await page.reload();
    await expect(page.locator('#libraryCount')).toHaveText('0');
});

test('a placed song survives deck replacement, but old loop and export settings do not', async ({page}) => {
    await page.goto('/browser_jockey/');
    await page.click('#libraryToggle');
    await page.locator('#libraryFiles').setInputFiles([song('First.wav'), song('Next.wav')]);
    await page.getByRole('button', {name:'Load First.wav into Deck 1'}).click();
    await expect(page.locator('#fileName1')).toHaveText('First.wav');
    await page.waitForFunction(() => document.querySelector('#audioElement1').duration > 0);
    await page.click('#loopBtn1');
    await page.fill('#loopStartInput1', '0.2');
    await page.fill('#loopEndInput1', '0.8');
    await expect(page.locator('#exportLoop1')).toBeEnabled();
    await page.click('[data-tab="sequencer"]');
    const source = page.locator('.clip-item[data-clip-id]').first();
    // Start the native drag before Playwright scrolls the wide timeline into view.
    // Otherwise Chromium can deliver mouseup on the lane without a dragstart.
    await source.hover();
    const box = await source.boundingBox();
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2, {steps: 3});
    await page.locator('.track-timeline').first().hover({position: {x: 4, y: 10}});
    await page.mouse.up();
    await expect(page.locator('.timeline-clip')).toHaveCount(1);
    await page.getByRole('button', {name:'Load Next.wav into Deck 1'}).click();
    await expect(page.locator('#fileName1')).toHaveText('Next.wav');
    await expect(page.locator('.timeline-clip')).toContainText('First.wav');
    await expect(page.locator('.clip-item[data-clip-id]')).toHaveCount(2);
    await expect(page.locator('#loopStartInput1')).toHaveValue('');
    await expect(page.locator('#exportLoop1')).toBeDisabled();
});

test('10,000 session entries remain searchable across batches and pages', async ({page}) => {
    await page.goto('/browser_jockey/');
    await page.locator('#libraryToggle').evaluate((target, wav) => {
        const audio = new Blob([Uint8Array.from(atob(wav), c => c.charCodeAt(0))]);
        for (let start = 0; start < 10000; start += 500) {
            const dataTransfer = new DataTransfer();
            for (let i = 1; i <= 500; i++) {
                dataTransfer.items.add(new File([audio], `Mix ${start+i}.wav`, {type:'audio/wav'}));
            }
            target.dispatchEvent(new DragEvent('drop', {bubbles:true, dataTransfer}));
        }
    }, buffer.toString('base64'));
    await expect(page.locator('#libraryCount')).toHaveText('10000');
    await expect(page.locator('.library-row')).toHaveCount(50);
    await page.fill('#librarySearch', 'Mix 99');
    await expect(page.locator('#libraryRange')).toHaveText('1–50 of 111');
    await page.click('#libraryNext');
    await page.click('#libraryNext');
    await expect(page.locator('#libraryRange')).toHaveText('101–111 of 111');
    await expect(page.locator('#libraryNext')).toBeDisabled();
    await page.fill('#librarySearch', '10000');
    await page.getByRole('button', {name:'Load Mix 10000.wav into Deck 2'}).click();
    await expect(page.locator('#fileName2')).toHaveText('Mix 10000.wav');
    await page.getByRole('button', {name:'Remove Mix 10000.wav from library'}).click();
    await expect(page.locator('#libraryRange')).toHaveText('No matches');
    await page.fill('#librarySearch', '');
    await expect(page.locator('#libraryRange')).toHaveText('1–50 of 9999');
});

test('80 files stay lazy; search, assign, sample and replace without filling the timeline', async ({page}) => {
    await page.addInitScript(() => {
        const decode = AudioContext.prototype.decodeAudioData;
        window.decodes = 0;
        AudioContext.prototype.decodeAudioData = function(...args) {
            window.decodes++;
            return decode.apply(this, args);
        };
    });
    await page.goto('/browser_jockey/');
    await expect(page.locator('#stemDeckPanel1, #cameraControlMode, .prepare-stems-button')).toHaveCount(0);
    await page.click('#libraryToggle');
    await page.locator('#libraryFiles').setInputFiles(Array.from({length:80}, (_,i) => song(`Song ${i+1}.wav`)));
    await expect(page.locator('#libraryCount')).toHaveText('80');
    await expect(page.locator('.library-row')).toHaveCount(50);
    await page.click('#libraryNext');
    await expect(page.locator('.library-row')).toHaveCount(30);
    await page.click('#libraryPrevious');
    expect(await page.evaluate(() => window.decodes)).toBe(0);
    const search = page.locator('#librarySearch');
    const row = page.locator('.library-row');
    await search.fill('song 78');
    await expect(row).toHaveCount(1);
    await row.getByText('Deck 1', {exact:true}).click();
    await expect(page.locator('#fileName1')).toHaveText('Song 78.wav');
    await expect(page.locator('#loopBtn1')).toBeEnabled();
    await page.click('#loopBtn1');
    await search.fill('song 79');
    await row.getByText('Deck 2', {exact:true}).click();
    await expect(page.locator('#fileName2')).toHaveText('Song 79.wav');
    await expect(page.locator('.clip-item[data-clip-id]')).toHaveCount(2);
    expect(await page.evaluate(() => window.decodes)).toBe(2);
    await search.fill('song 80');
    await row.getByText('Deck 1', {exact:true}).click();
    await expect(page.locator('#fileName1')).toHaveText('Song 80.wav');
    await expect(page.locator('#loopBtn1')).not.toHaveClass(/active/);
    await expect(page.locator('#fileName2')).toHaveText('Song 79.wav');
    await expect(page.locator('.clip-item[data-clip-id]')).toHaveCount(2);
    await expect(page.locator('.prepare-stems-button')).toHaveCount(0);
    await search.fill('song 77');
    await row.getByText('Sampler', {exact:true}).click();
    await expect(page.locator('#enableSamplerBtn')).toBeEnabled();
    await expect(page.locator('#samplerSource option:checked')).toContainText('Song 77.wav');
    await page.click('#libraryClear');
    await expect(row).toHaveCount(0);
    await expect(page.locator('#fileName1')).toHaveText('Song 80.wav');
});
