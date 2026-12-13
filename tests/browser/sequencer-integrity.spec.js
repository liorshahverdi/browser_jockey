import { test, expect } from '@playwright/test';
import { encodeFloatWav } from '../../app/static/js/stem-spike/audio.js';

async function arrange(page) {
    await page.setViewportSize({width: 1920, height: 1080});
    await page.goto('/browser_jockey/');
    const pcm = Float32Array.from({length: 88200}, (_, i) => {
        const t = i / 44100;
        return .2 * Math.sin(2 * Math.PI * t * (t < .4 ? 440 : t < 1.6 ? 880 : 1320));
    });
    await page.locator('#audioFile1').setInputFiles({name:'markers.wav', mimeType:'audio/wav', buffer:Buffer.from(encodeFloatWav([pcm, pcm]))});
    await page.click('[data-tab="sequencer"]');
    await page.locator('.clip-item[data-clip-id]').first().waitFor();
    await page.locator('.track-timeline').first().evaluate(el => {
        const box = el.getBoundingClientRect();
        const dataTransfer = new DataTransfer();
        dataTransfer.setData('text/plain', document.querySelector('.clip-item[data-clip-id]').dataset.clipId);
        el.dispatchEvent(new DragEvent('drop', {bubbles:true, dataTransfer, clientX:box.left+1, clientY:box.top+20}));
    });
    await expect(page.locator('.timeline-clip')).toHaveCount(1);
}

async function action(page, selector) {
    const message = page.waitForEvent('dialog').then(async dialog => {
        await dialog.accept();
        return dialog.message();
    });
    await page.click(selector);
    return message;
}

test('missing audio reports the clip and preserves the active arrangement', async ({page}) => {
    await arrange(page);
    expect(await action(page, '#saveProjectBtn')).toContain('saved!');
    const clip = await page.locator('.timeline-clip').elementHandle();
    await page.evaluate(async () => {
        const { IndexedDBManager } = await import('/browser_jockey/app/static/js/modules/indexeddb-manager.js');
        const db = new IndexedDBManager();
        await db.init();
        const tx = db.db.transaction('audioBuffers', 'readwrite');
        tx.objectStore('audioBuffers').clear();
        await new Promise((resolve,reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
        db.db.close();
    });
    await page.click('#loadProjectBtn');
    expect(await action(page, '.sequencer-project-load-btn')).toMatch(/Failed to load project:.*markers\.wav/i);
    expect(await clip.evaluate(el => el.isConnected)).toBe(true);
});

test('aborted metadata write rolls back new audio and preserves the saved timeline', async ({page}) => {
    await arrange(page);
    expect(await action(page, '#saveProjectBtn')).toContain('saved!');
    const keys = () => page.evaluate(async () => {
        const { IndexedDBManager } = await import('/browser_jockey/app/static/js/modules/indexeddb-manager.js');
        const db = new IndexedDBManager();
        await db.init();
        const req = db.db.transaction('audioBuffers').objectStore('audioBuffers').getAllKeys();
        db.db.close();
        return new Promise((resolve, reject) => {
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    });
    const before = await keys();
    const pcm = new Float32Array(44100).fill(.05);
    await page.locator('#audioFile2').setInputFiles({name:'extra.wav', mimeType:'audio/wav', buffer:Buffer.from(encodeFloatWav([pcm,pcm]))});
    await expect(page.locator('.clip-item[data-clip-id]')).toHaveCount(2);
    await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function(...args) {
            const request = put.apply(this,args);
            if (this.name === 'projects') request.addEventListener('success', () => this.transaction.abort());
            return request;
        };
    });
    expect(await action(page, '#saveProjectBtn')).toContain('Failed to save');
    expect(await keys()).toEqual(before);
    await page.reload();
    await page.click('[data-tab="sequencer"]');
    await page.click('#loadProjectBtn');
    expect(await action(page, '.sequencer-project-load-btn')).toContain('loaded!');
    await expect(page.locator('.timeline-clip')).toHaveCount(1);
    await expect(page.locator('.clip-item[data-clip-id]')).toHaveCount(1);
});

test('Load previous restores the earlier revision without overwriting the latest', async ({page}) => {
    await arrange(page);
    expect(await action(page, '#saveProjectBtn')).toContain('saved!');
    await page.locator('.track-volume-slider').first().fill('30');
    await page.locator('.track-volume-slider').first().dispatchEvent('input');
    expect(await action(page, '#saveProjectBtn')).toContain('saved!');
    await page.reload();
    await page.click('[data-tab="sequencer"]');
    await page.click('#loadProjectBtn');
    expect(await action(page, '.sequencer-project-previous-btn')).toContain('loaded!');
    await expect(page.locator('.track-volume-slider').first()).toHaveValue('80');
    await page.click('#loadProjectBtn');
    expect(await action(page, '.sequencer-project-load-btn')).toContain('loaded!');
    await expect(page.locator('.track-volume-slider').first()).toHaveValue('30');
});

test('immediate Stop cancels startup and releases the recording stream', async ({page}) => {
    await arrange(page);
    await page.evaluate(() => {
        const start = MediaRecorder.prototype.start;
        window.streams = [];
        MediaRecorder.prototype.start = function(...args) {
            window.streams.push(this.stream);
            return start.apply(this, args);
        };
        const record = document.querySelector('#sequencerRecordBtn');
        record.click();
        record.click();
        document.querySelector('#stopSequencerRecordBtn').click();
    });
    await expect(page.locator('#sequencerRecordBtn')).toBeEnabled();
    await expect(page.locator('#stopSequencerRecordBtn')).toBeDisabled();
    await page.waitForTimeout(800); // Beyond both legacy timers: no delayed restart.
    expect(await page.evaluate(() => ({
        active: window.streams.filter(stream => stream.active).length,
        preview: document.querySelector('#sequencerRecordedAudio').src
    }))).toEqual({active:0, preview:''});
});

for (const warm of [true, false]) test(`recording keeps all three tones in order (${warm ? 'warm' : 'cold'})`, async ({page}) => {
    await arrange(page);
    if (warm) {
        await page.click('#sequencerPlayBtn');
        await page.waitForTimeout(1000);
        await page.click('#sequencerStopBtn');
    } else {
        expect(await action(page, '#saveProjectBtn')).toContain('saved!');
        await page.reload();
        await page.click('[data-tab="sequencer"]');
        await page.click('#loadProjectBtn');
        expect(await action(page, '.sequencer-project-load-btn')).toContain('loaded!');
    }
    const errors = [];
    page.on('dialog', async dialog => { errors.push(dialog.message()); await dialog.accept(); });
    if (!warm) {
        // One bar at 120 BPM ends exactly at the last tone: exercise natural stop.
        await page.locator('#removeBarBtn').evaluate(button => {
            for (let i = 0; i < 7; i++) button.click();
        });
    }
    await page.click('#sequencerRecordBtn');
    if (warm) {
        await page.waitForTimeout(2700);
        await page.click('#stopSequencerRecordBtn');
    }
    await expect(page.locator('#sequencerRecordedAudio')).toHaveAttribute('src', /^blob:/, {timeout: 8000});
    expect(errors).toEqual([]);
    const peaks = await page.evaluate(async () => {
        const response = await fetch(document.querySelector('#sequencerRecordedAudio').src);
        const audio = await new OfflineAudioContext(1,1,44100).decodeAudioData(await response.arrayBuffer());
        const samples = audio.getChannelData(0);
        // Find the first strong 50 ms window for each marker, allowing codec padding.
        return [440,880,1320].map(f => {
            for (let i=0; i+2205<=samples.length; i+=2205) {
                let a=0, b=0;
                for (let j=0; j<2205; j++) {
                    const phase = 2*Math.PI*f*j/44100;
                    a += samples[i+j]*Math.sin(phase);
                    b += samples[i+j]*Math.cos(phase);
                }
                if (Math.hypot(a,b)/2205 > .005) return i/44100;
            }
            return -1;
        });
    });
    expect(peaks[0]).toBeGreaterThanOrEqual(0);
    expect(Math.abs(peaks[1] - peaks[0] - .4)).toBeLessThan(.15);
    expect(Math.abs(peaks[2] - peaks[1] - 1.2)).toBeLessThan(.15);
});
