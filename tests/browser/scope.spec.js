import {test, expect} from '@playwright/test';
import {encodeFloatWav} from '../../app/static/js/stem-spike/audio.js';

async function play(page, polarity = 1) {
    const l = Float32Array.from({length:44100*20}, (_,i) => .15*Math.sin(2*Math.PI*i*440/44100));
    const r = l.map(v => v*polarity);
    await page.goto('/browser_jockey/');
    await page.locator('#audioFile1').setInputFiles({name:'stereo.wav',mimeType:'audio/wav',buffer:Buffer.from(encodeFloatWav([l,r]))});
    await page.click('#playBtn1');
    await page.locator('#oscilloscope').scrollIntoViewIfNeeded();
    await expect(page.locator('#scopeStatus')).toContainText('Live');
}

function extent(canvas) {
    return canvas.evaluate(c => {
        const pixels = c.getContext('2d').getImageData(0,0,c.width,c.height).data;
        let x = 0, y = 0;
        for (let i=0; i<pixels.length; i+=4) {
            if (Math.max(pixels[i],pixels[i+1],pixels[i+2])<175) continue;
            const dx = Math.abs(i/4%c.width-c.width/2);
            const dy = Math.abs(Math.floor(i/4/c.width)-c.height/2);
            if (dx > c.width/2-32 || dy > c.height/2-32) continue; // axis labels
            x = Math.max(x,dx);
            y = Math.max(y,dy);
        }
        return {x,y};
    });
}

test('scope modes draw live signals, save preferences and freeze a PNG', async ({page}) => {
    await play(page);
    const canvas = page.locator('#oscilloscope');
    await page.getByLabel('Scope theme').selectOption('Amber');
    await page.click('#scopeSettings');
    await page.getByLabel('WebGL bloom').check();
    for (const mode of ['Classic','Radial','Dual Deck','Lissajous','Frequency Bands','3D Tunnel']) {
        await page.getByLabel('Scope mode').selectOption(mode);
        await expect.poll(async () => (await extent(canvas)).y).toBeGreaterThan(15);
    }
    await page.click('#scopeFreeze');
    const [image] = await Promise.all([page.waitForEvent('download'),page.click('#scopePhoto')]);
    expect(image.suggestedFilename()).toMatch(/\.png$/);
    await page.reload();
    await expect(page.getByLabel('Scope theme')).toHaveValue('Amber');
    await expect(page.getByLabel('Scope mode')).toHaveValue('3D Tunnel');
});

for (const polarity of [1,-1]) test(`stereo vectorscope resolves channel polarity ${polarity}`, async ({page}) => {
    await play(page,polarity);
    await page.getByLabel('Scope mode').selectOption('Stereo');
    await page.getByLabel('Scope theme').selectOption('Monochrome');
    await expect.poll(async () => {
        const {x,y} = await extent(page.locator('#oscilloscope'));
        return polarity*(y-x);
    }).toBeGreaterThan(30);
});

test('scope video includes the master audio track and leaves playback running', async ({page}) => {
    await play(page);
    await page.click('#scopeVideo');
    await expect(page.locator('#scopeVideo')).toHaveText('Stop video');
    await page.waitForFunction(() => document.querySelector('#audioElement1').currentTime > 2);
    const [video] = await Promise.all([page.waitForEvent('download'),page.click('#scopeVideo')]);
    expect(video.suggestedFilename()).toMatch(/\.(webm|mp4)$/);
    const input = await page.evaluateHandle(() => {
        const el = document.createElement('input');
        el.type='file'; document.body.append(el);
        return el;
    });
    await input.setInputFiles(await video.path());
    const tracks = await input.evaluate(async el => {
        const v = document.createElement('video');
        v.src = URL.createObjectURL(el.files[0]);
        v.muted = true;
        await v.play();
        const kinds = v.captureStream().getTracks().map(track => track.kind);
        v.pause(); URL.revokeObjectURL(v.src);
        return kinds.sort();
    });
    expect(tracks).toEqual(['audio','video']);
    await expect(page.locator('#scopeStatus')).toContainText('Live');
    await expect(page.locator('#audioElement1')).toHaveJSProperty('paused',false);
});
