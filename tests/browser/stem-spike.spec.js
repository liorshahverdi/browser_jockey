import { test, expect } from '@playwright/test';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { encodeFloatWav } from '../../app/static/js/stem-spike/audio.js';

function fixture(seconds = 1) {
  const rate = 44100, frames = rate * seconds;
  const left = Float32Array.from({ length: frames }, (_, i) => .15 * Math.sin(2 * Math.PI * 220 * i / rate));
  const right = Float32Array.from({ length: frames }, (_, i) => .1 * Math.sin(2 * Math.PI * 440 * i / rate));
  return { name: 'synthetic-test.wav', mimeType: 'audio/wav', buffer: Buffer.from(encodeFloatWav([left,right])) };
}

test('isolated spike boots with real worker under Pages subpath, no AI downloads or isolation headers', async ({ page }, testInfo) => {
  const external = [], errors = [];
  page.on('request', req => { if (/^https?:/.test(req.url()) && !req.url().startsWith(`${testInfo.project.use.baseURL}/`)) external.push(req.url()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/browser_jockey/stem-separation.html');
  await expect(page.locator('#start')).toBeEnabled();
  await expect(page.locator('#capabilities')).toContainText('"wasmThreads": 1');
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
  expect(external).toEqual([]); expect(errors).toEqual([]);
  await expect(page.locator('#results')).toBeHidden();
});

test('invalid file fails before loading AI runtime', async ({ page }) => {
  const external = [];
  page.on('request', req => { if (req.url().startsWith('https://')) external.push(req.url()); });
  await page.goto('/browser_jockey/stem-separation.html');
  await expect(page.locator('#start')).toBeEnabled();
  await page.locator('#audio-file').setInputFiles({ name: 'bad.wav', mimeType: 'audio/wav', buffer: Buffer.from('bad') });
  await page.locator('#consent').check(); await page.locator('#start').click();
  await expect(page.locator('#status')).toContainText('Failed:');
  await expect(page.locator('#start')).toBeEnabled(); expect(external).toEqual([]);
});

// This test double checks UI/lifecycle only. It is NOT AI inference evidence.
test('stubbed inference UI renders aligned downloads and cancellation recovers', async ({ page }) => {
  await page.addInitScript(() => {
    window.Worker = class {
      postMessage(data) {
        if (data.type === 'probe') {
          setTimeout(() => this.onmessage?.({ data: { type: 'capabilities', secure: true, webAssembly: true,
            webgpu: false, crossOriginIsolated: false, wasmThreads: 1 } }), 0);
        } else {
          this.timer = setTimeout(() => {
            const stems = Object.fromEntries(['drums','bass','other','vocals'].map(name =>
              [name, [new Float32Array(data.frames).fill(.1), new Float32Array(data.frames).fill(.2)]]));
            this.onmessage?.({ data: { type: 'result', id: data.id, stems,
              diagnostics: { testDouble: true, sampleRate: 44100, frames: data.frames } } });
          }, 500);
        }
      }
      terminate() { clearTimeout(this.timer); }
    };
  });
  await page.goto('/browser_jockey/stem-separation.html');
  await expect(page.locator('#start')).toBeEnabled();
  await page.locator('#audio-file').setInputFiles(fixture());
  await page.locator('#consent').check(); await page.locator('#start').click();
  await page.locator('#cancel').click();
  await expect(page.locator('#status')).toContainText('Cancelled');
  await expect(page.locator('#start')).toBeEnabled();
  await page.locator('#start').click();
  await expect(page.locator('#results')).toBeVisible();
  await expect(page.locator('#players audio')).toHaveCount(5);
  await expect(page.locator('#diagnostics')).toContainText('"testDouble": true');
  const durations = await page.evaluate(async () => {
    const context = new OfflineAudioContext(2, 1, 44100);
    return Promise.all([...document.querySelectorAll('#players audio')].map(async audio => {
      const buffer = await context.decodeAudioData(await (await fetch(audio.src)).arrayBuffer());
      return [buffer.length, buffer.numberOfChannels, buffer.sampleRate];
    }));
  });
  expect(durations).toEqual(Array(5).fill([44100,2,44100]));
});

// Explicit opt-in: downloads ~166 MB, uses >1 GB RAM, and can take minutes.
// Run: STEM_SPIKE_REAL=1 npx playwright test tests/browser/stem-spike.spec.js -g 'real model'
test('real model produces four finite stems without cross-origin isolation', async ({ page }, testInfo) => {
  test.skip(process.env.STEM_SPIKE_REAL !== '1', 'Large network/model smoke is opt-in, never normal CI.');
  page.setDefaultTimeout(30_000);
  const full = process.env.STEM_SPIKE_MODE === 'full';
  test.setTimeout((full ? 60 : 10) * 60 * 1000);
  const audioUploads = [];
  page.on('request', req => { if (req.method() !== 'GET') audioUploads.push(`${req.method()} ${req.url()}`); });
  await page.goto('/browser_jockey/stem-separation.html');
  await expect(page.locator('#start')).toBeEnabled();
  await page.locator('#audio-file').setInputFiles(process.env.STEM_SPIKE_AUDIO || fixture(full ? 16 : 1));
  if (full) await page.locator('#mode').selectOption('full');
  await page.locator('#cache-model').uncheck();
  await page.locator('#consent').check();
  await page.locator('#start').click();
  let lastProgress;
  await expect.poll(async () => {
    const text = await page.locator('#status').textContent();
    if (text.startsWith('Separating chunk') && text !== lastProgress) {
      console.log(text); lastProgress = text;
    }
    return /^(Preview ready|Full song ready|Failed:)/.test(text) ? text : 'running';
  }, { timeout: (full ? 59 : 9) * 60 * 1000, intervals: [1000] }).not.toBe('running');
  const status = await page.locator('#status').textContent();
  await testInfo.attach('status', { body: status, contentType: 'text/plain' });
  expect(status).toMatch(full ? /^Full song ready/ : /^Preview ready/);
  const diagnostics = JSON.parse(await page.locator('#diagnostics').textContent());
  if (process.env.STEM_SPIKE_REFERENCE) {
    const referenceBytes = await readFile(process.env.STEM_SPIKE_REFERENCE);
    const reference = new Float32Array(referenceBytes.buffer.slice(referenceBytes.byteOffset, referenceBytes.byteOffset + referenceBytes.byteLength));
    const actual = await page.evaluate(async () => {
      const context = new OfflineAudioContext(2, 1, 44100);
      const channels = [];
      for (const audio of [...document.querySelectorAll('#players audio')].slice(1)) {
        const decoded = await context.decodeAudioData(await (await fetch(audio.src)).arrayBuffer());
        for (let c = 0; c < 2; c++) for (const value of decoded.getChannelData(c)) channels.push(value);
      }
      return channels;
    });
    expect(actual.length).toBe(reference.length);
    let peak = 0, energy = 0, originalEnergy = 0;
    for (let i = 0; i < actual.length; i++) {
      const error = actual[i] - reference[i];
      peak = Math.max(peak, Math.abs(error)); energy += error * error; originalEnergy += reference[i] ** 2;
    }
    diagnostics.nativeParity = { maximumAbsoluteDifference: peak, relativeRmsDb: 10 * Math.log10(energy / originalEnergy) };
    expect(peak).toBeLessThan(1e-3);
  }
  const json = JSON.stringify(diagnostics, null, 2);
  await writeFile(testInfo.outputPath('real-inference.json'), json);
  await testInfo.attach('real-inference', { body: json, contentType: 'application/json' });
  console.log(`Real inference: session=${diagnostics.sessionMs.toFixed(0)}ms, inference=${diagnostics.inferenceMs.toFixed(0)}ms, synthesis=${diagnostics.synthesisMs.toFixed(0)}ms, total=${diagnostics.totalMs.toFixed(0)}ms`);
  expect(diagnostics.crossOriginIsolated).toBe(false);
  expect(diagnostics.wasmThreads).toBe(1);
  expect(diagnostics.mode).toBe(full ? 'full' : 'preview');
  if (full) {
    expect(diagnostics.assembly).toBe('rolling-overlap-add-blob-chunks-v1');
    expect(diagnostics.accumulatorFrames).toBe(343980);
  }
  const layouts = await page.evaluate(async () => {
    const context = new OfflineAudioContext(2, 1, 44100), result = [];
    for (const audio of document.querySelectorAll('#players audio')) {
      const decoded = await context.decodeAudioData(await (await fetch(audio.src)).arrayBuffer());
      result.push([decoded.length, decoded.numberOfChannels, decoded.sampleRate]);
    }
    return result;
  });
  expect(layouts).toEqual(Array(5).fill([diagnostics.frames, 2, 44100]));
  expect(diagnostics.requestedBackend).toBe('wasm');
  expect(Object.keys(diagnostics.levels)).toEqual(['drums','bass','other','vocals']);
  expect(Object.values(diagnostics.levels).some(level => level.peak > 0)).toBe(true);
  expect(audioUploads).toEqual([]);
  if (process.env.STEM_SPIKE_EXPORT_DIR) {
    await mkdir(process.env.STEM_SPIKE_EXPORT_DIR, { recursive: true });
    for (const name of ['drums', 'bass', 'other', 'vocals']) {
      const filename = `${name}-${full ? 'full-song' : 'preview'}.wav`;
      const pending = page.waitForEvent('download');
      await page.locator(`#players a[download="${filename}"]`).click();
      const download = await pending;
      await download.saveAs(path.join(process.env.STEM_SPIKE_EXPORT_DIR, filename));
    }
  }
});
