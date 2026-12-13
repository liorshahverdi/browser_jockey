import { test, expect } from '@playwright/test';
import { encodeFloatWav } from '../../app/static/js/stem-spike/audio.js';

async function setup(page, { pending = false, deny = false } = {}) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    page.on('dialog', dialog => dialog.accept());
    await page.addInitScript(({ pending, deny }) => {
        window.cameraStreams = []; window.createdOscillators = 0;
        const createOscillator = AudioContext.prototype.createOscillator;
        AudioContext.prototype.createOscillator = function (...args) { window.createdOscillators++; return createOscillator.apply(this, args); };
        navigator.mediaDevices.getUserMedia = async () => {
            if (deny) throw new DOMException('Denied fixture', 'NotAllowedError');
            if (pending) await new Promise(resolve => { window.allowCamera = resolve; });
            const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 240;
            const context = canvas.getContext('2d'); context.fillStyle = '#444'; context.fillRect(0, 0, 320, 240);
            const stream = canvas.captureStream(10); window.cameraStreams.push(stream); return stream;
        };
        const NativeWorker = Worker;
        window.Worker = class extends NativeWorker {
            constructor(url, options) {
                if (!String(url).endsWith('/stem-spike/separation-worker.js')) { super(url, options); return; }
                return { terminate() { this.stopped = true; }, async postMessage(data) {
                    const { encodeFloatWav } = await import('/browser_jockey/app/static/js/stem-spike/audio.js');
                    const wav = new Blob([encodeFloatWav([data.mix.slice(0, data.frames).map(v => v / 4), data.mix.slice(data.frames).map(v => v / 4)])]);
                    if (!this.stopped) this.onmessage?.({ data: { id: data.id, type: 'result', wavs: Object.fromEntries(['drums','bass','other','vocals'].map(name => [name, wav])) } });
                }};
            }
        };
    }, { pending, deny });
    await page.goto('/browser_jockey/?stems=1');
}
async function prepare(page, deck) {
    const pcm = Float32Array.from({ length: 441000 }, (_, i) => .03 * Math.sin(i * 2 * Math.PI * 220 / 44100));
    await page.locator(`#audioFile${deck}`).setInputFiles({ name: `camera-deck-${deck}.wav`, mimeType: 'audio/wav', buffer: Buffer.from(encodeFloatWav([pcm, pcm])) });
    const panel = page.locator(`#stemDeckPanel${deck}`);
    await expect(panel.getByRole('button', { name: 'Prepare deck stems', exact: true })).toBeEnabled();
    await panel.getByRole('button', { name: 'Prepare deck stems', exact: true }).click();
    await expect(panel.getByRole('status')).toContainText('Deck stems ready');
}

test('camera UI maps prepared stems without touching manual mix or transport (tracking/inference doubles)', async ({ page }) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await setup(page); await prepare(page, 1); await prepare(page, 2);
    const oscillatorCount = await page.evaluate(() => window.createdOscillators);
    // Replace only tracking samples, not the modulation engine or audio nodes.
    await page.evaluate(async () => {
        const { StemCameraModulator } = await import('/browser_jockey/app/static/js/modules/stem-camera-mapping.js');
        const original = StemCameraModulator.prototype.frame;
        StemCameraModulator.prototype.frame = function () {
            // UI actions can be throttled by parallel headless workers. Keep this
            // deterministic tracking double valid during mapping/freeze checks;
            // restore the real timeout explicitly for the loss-recovery check.
            if (!window.cameraEngine) this.lossMs = 5000;
            window.cameraEngine = this;
        };
        const deliver = () => {
            if (window.cameraSample && window.cameraEngine) original.call(window.cameraEngine, window.cameraSample, performance.now());
            requestAnimationFrame(deliver);
        }; deliver();
    });
    await page.locator('#cameraControlMode').selectOption('stems');
    await page.locator('#cameraStemStart').click();
    await expect(page.locator('#cameraStemStatus')).toContainText('Camera ready');
    expect(await page.evaluate(() => window.createdOscillators)).toBe(oscillatorCount);
    await page.locator('#cameraStemArm').click();
    await page.evaluate(() => { window.cameraSample = { x: .1, y: .9, detected: true, confidence: 1 }; });
    await expect.poll(() => page.evaluate(() => window.cameraEngine.target?.cameraFactors)).toEqual({ drums: 0, bass: 0, other: 0, vocals: 0 });
    await page.evaluate(() => { window.firstCameraTarget = window.cameraEngine.target; });
    await page.locator('#loopBtn1').click();
    await page.locator('#loopStartInput1').fill('1'); await page.locator('#loopEndInput1').fill('3');
    await page.locator('#playBtn1').click();
    await expect.poll(() => page.evaluate(() => window.firstCameraTarget.sources.size)).toBe(4);
    const generation = await page.evaluate(() => window.firstCameraTarget.generation);
    await page.evaluate(() => { window.cameraSample = { x: .5, y: .5, detected: true, confidence: 1 }; });
    await expect.poll(() => page.evaluate(() => window.firstCameraTarget.cameraFactors.drums)).toBe(.5);
    expect(await page.evaluate(() => window.firstCameraTarget.generation)).toBe(generation);
    await page.evaluate(() => { window.cameraSample = { x: .1, y: .9, detected: true, confidence: 1 }; });
    await expect.poll(() => page.evaluate(() => window.firstCameraTarget.cameraFactors.drums)).toBe(0);
    const deck = page.locator('#stemDeckPanel1');
    await deck.getByLabel('Track 1 bass gain').evaluate(input => { input.value = '.5'; input.dispatchEvent(new Event('input')); });
    await deck.getByLabel('Track 1 bass mute', { exact: true }).check();
    expect(await page.evaluate(() => window.cameraEngine.target.levels.bass)).toEqual({ gain: .5, muted: true, solo: false });
    expect(await page.evaluate(() => window.cameraEngine.target.playing)).toBe(true);
    await page.evaluate(() => document.querySelector('#cameraStemFreeze').addEventListener('click', () => {
        window.frozenCameraMix = { ...window.cameraEngine.target.cameraFactors };
    }, { once: true, capture: true }));
    await page.locator('#cameraStemFreeze').click();
    await page.evaluate(() => { window.cameraSample = { x: .9, y: .1, detected: true, confidence: 1 }; });
    await expect(page.locator('#cameraStemStatus')).toContainText('Frozen');
    expect(await page.evaluate(() => window.cameraEngine.target.cameraFactors)).toEqual(await page.evaluate(() => window.frozenCameraMix));
    await page.evaluate(() => { window.cameraEngine.lossMs = 350; window.cameraSample = null; });
    await expect(page.locator('#cameraStemStatus')).toContainText('Tracking lost');
    expect(await page.evaluate(() => window.firstCameraTarget.cameraFactors.bass)).toBe(1);
    expect(await page.evaluate(() => window.firstCameraTarget.levels.bass.muted)).toBe(true);
    await page.evaluate(() => { window.cameraSample = { x: .5, y: .5, detected: true, confidence: 1 }; });
    await expect.poll(() => page.evaluate(() => window.firstCameraTarget.cameraFactors.drums)).toBe(.5);
    // Configuration disarms; inversion and a restricted output range are applied on rearm.
    await page.getByLabel('X minimum factor').fill('.2'); await page.getByLabel('X maximum factor').fill('.8');
    await page.getByLabel('Invert X', { exact: true }).check();
    await expect(page.locator('#cameraStemArm')).toHaveText('Arm');
    await page.locator('#cameraStemArm').click();
    await page.evaluate(() => { window.cameraSample = { x: .1, y: .9, detected: true, confidence: 1 }; });
    await expect.poll(() => page.evaluate(() => window.firstCameraTarget.cameraFactors.drums)).toBeCloseTo(.8, 6);
    await page.locator('#cameraStemDeck').selectOption('2');
    expect(await page.evaluate(() => window.firstCameraTarget.cameraFactors.drums)).toBe(1);
    await page.locator('#cameraStemArm').click();
    await expect.poll(() => page.evaluate(() => window.cameraEngine.target !== window.firstCameraTarget)).toBe(true);
    await page.locator('#stemDeckPanel2').getByRole('button', { name: 'Use original', exact: true }).click();
    await expect(page.locator('#cameraStemStatus')).toContainText('Deck changed');
    await expect(page.locator('#cameraStemArm')).toBeDisabled();
    await page.locator('#cameraStemStop').click();
    expect(await page.evaluate(() => window.cameraStreams.every(s => s.getTracks().every(t => t.readyState === 'ended')))).toBe(true);
    await page.locator('#cameraControlMode').selectOption('instrument');
    await expect(page.locator('#enableThereminBtn')).toBeVisible();
    await expect(page.locator('#cameraStemPanel')).toBeHidden();
    expect(errors).toEqual([]);
});

test('dragging the XY circle changes rendered stem audio and holds after release, without camera permission', async ({ page }) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await setup(page); await prepare(page, 1);
    await page.evaluate(async () => {
        const { StemCameraModulator } = await import('/browser_jockey/app/static/js/modules/stem-camera-mapping.js');
        const arm = StemCameraModulator.prototype.arm;
        StemCameraModulator.prototype.arm = function (...args) { window.pointerEngine = this; return arm.apply(this, args); };
    });
    await page.locator('#loopBtn1').click();
    await page.locator('#loopStartInput1').fill('1'); await page.locator('#loopEndInput1').fill('3');
    await page.locator('#playBtn1').click();
    await page.locator('#cameraControlMode').selectOption('stems');
    const pad = page.locator('#thereminCanvas');
    await expect(pad).toBeVisible();
    await pad.scrollIntoViewIfNeeded();
    let box = await pad.boundingBox();
    // Touching the pad selects pointer control, but never silently arms audio.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator('#cameraStemInput')).toHaveValue('pointer');
    await expect(page.locator('#cameraStemStatus')).toContainText('click Arm');
    await page.locator('#cameraStemArm').click();
    await page.evaluate(() => {
        const target = window.pointerEngine.target;
        window.pointerProbe = target.context.createAnalyser(); target.output.connect(window.pointerProbe);
        window.pointerRms = () => {
            const pcm = new Float32Array(window.pointerProbe.fftSize); window.pointerProbe.getFloatTimeDomainData(pcm);
            return Math.sqrt(pcm.reduce((sum, value) => sum + value * value, 0) / pcm.length);
        };
    });
    const drag = async (x, y) => {
        await pad.scrollIntoViewIfNeeded(); box = await pad.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 5 });
        await page.mouse.up();
    };
    await drag(.05, .95);
    await expect.poll(() => page.evaluate(() => window.pointerEngine.target.cameraFactors)).toEqual({ drums: 0, bass: 0, other: 0, vocals: 0 });
    await expect.poll(() => page.evaluate(() => window.pointerRms())).toBeLessThan(.0001);
    await expect(page.locator('[data-level="drums"]')).toContainText('control 0%');
    const released = await page.evaluate(() => window.pointerEngine.target.context.currentTime);
    await expect.poll(() => page.evaluate(() => window.pointerEngine.target.context.currentTime)).toBeGreaterThan(released + .5);
    expect(await page.evaluate(() => window.pointerRms())).toBeLessThan(.0001);
    await drag(.95, .05);
    await expect.poll(() => page.evaluate(() => window.pointerEngine.target.cameraFactors)).toEqual({ drums: 1, bass: 1, other: 1, vocals: 1 });
    await expect.poll(() => page.evaluate(() => window.pointerRms())).toBeGreaterThan(.015);
    await expect(page.locator('[data-level="drums"]')).toContainText('control 100%');
    await pad.focus(); await page.keyboard.press('ArrowLeft');
    await expect.poll(() => page.evaluate(() => window.pointerEngine.target.cameraFactors.drums)).toBeLessThan(1);
    expect(await page.evaluate(() => window.cameraStreams.length)).toBe(0);
    await page.locator('#cameraStemReset').click();
    await expect(page.locator('#cameraStemArm')).toHaveText('Arm');
    await expect.poll(() => page.evaluate(() => window.pointerRms())).toBeGreaterThan(.015);
    await page.locator('#cameraStemInput').selectOption('camera');
    await expect(page.locator('#cameraStemArm')).toBeDisabled();
    expect(errors).toEqual([]);
});

test('camera cancellation before permission resolves retires the late stream', async ({ page }) => {
    await setup(page, { pending: true });
    await page.locator('#cameraControlMode').selectOption('stems');
    await expect(page.locator('#cameraStemArm')).toBeDisabled();
    await page.locator('#cameraStemStart').click();
    await expect(page.locator('#cameraStemStatus')).toContainText('Waiting');
    await page.locator('#cameraStemStop').click();
    await page.evaluate(() => window.allowCamera());
    await expect.poll(() => page.evaluate(() => window.cameraStreams.length)).toBe(1);
    expect(await page.evaluate(() => window.cameraStreams[0].getTracks().every(t => t.readyState === 'ended'))).toBe(true);
    await expect(page.locator('#cameraStemStart')).toBeEnabled();
    await expect(page.locator('#cameraStemArm')).toBeDisabled();
});

test('legacy theremin survives mode changes and camera stop releases its stream', async ({ page }) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await setup(page);
    await page.locator('#enableThereminBtn').click();
    await expect(page.locator('#disableThereminBtn')).toBeVisible();
    await page.locator('#cameraControlMode').selectOption('stems');
    expect(await page.evaluate(() => window.cameraStreams[0].getTracks().every(t => t.readyState === 'ended'))).toBe(true);
    await page.locator('#cameraStemStart').click();
    await expect(page.locator('#cameraStemStatus')).toContainText('Camera ready');
    // Simulate the browser revoking the track, not our Stop button.
    await page.evaluate(() => { const track = window.cameraStreams.at(-1).getVideoTracks()[0]; track.stop(); track.dispatchEvent(new Event('ended')); });
    await expect(page.locator('#cameraStemStatus')).toContainText('Camera ended');
    await page.locator('#cameraControlMode').selectOption('instrument');
    await page.locator('#enableThereminBtn').click();
    await expect(page.locator('#disableThereminBtn')).toBeVisible();
    await page.locator('#disableThereminBtn').click();
    expect(await page.evaluate(() => window.cameraStreams.every(s => s.getTracks().every(t => t.readyState === 'ended')))).toBe(true);
    expect(errors).toEqual([]);
});

test('camera denial remains disarmed and allows retry', async ({ page }) => {
    await setup(page, { deny: true });
    await page.locator('#cameraControlMode').selectOption('stems');
    await page.locator('#cameraStemStart').click();
    await expect(page.locator('#cameraStemStatus')).toContainText('unavailable');
    await expect(page.locator('#cameraStemStart')).toBeEnabled();
    await expect(page.locator('#cameraStemArm')).toBeDisabled();
});
