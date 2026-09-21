import test from 'node:test';
import assert from 'node:assert/strict';
import { preparePreview, validateMix, unpackStems, measureSeparation, encodeFloatWav } from '../../app/static/js/stem-spike/audio.js';
import { SeparationJob } from '../../app/static/js/stem-spike/job.js';
import { MODEL, SAMPLE_RATE, SEGMENT_FRAMES, STEM_NAMES } from '../../app/static/js/stem-spike/config.js';
import { verifyModel } from '../../app/static/js/stem-spike/model-loader.js';
import { extractBrowserCore } from '../../app/static/js/stem-spike/model-compat.js';
import { inverseFFT, combineHybridOutputs } from '../../app/static/js/stem-spike/synthesis.js';

const nonSilent = n => new Float32Array(n).fill(0.25);

test('inverse FFT matches a direct inverse DFT, including complex phase', () => {
  const real = Float64Array.from([.2, .5, -.1, .8, 1, -.4, .7, -.3]);
  const imag = Float64Array.from([0, .3, -.5, .1, 0, -.1, .5, -.3]);
  const a = real.slice(), b = imag.slice(), n = real.length;
  inverseFFT(real, imag);
  for (let i = 0; i < n; i++) {
    let re = 0, im = 0;
    for (let k = 0; k < n; k++) {
      const theta = 2 * Math.PI * k * i / n;
      re += a[k] * Math.cos(theta) - b[k] * Math.sin(theta);
      im += a[k] * Math.sin(theta) + b[k] * Math.cos(theta);
    }
    assert.ok(Math.abs(real[i] - re / n) < 1e-12);
    assert.ok(Math.abs(imag[i] - im / n) < 1e-12);
  }
  assert.throws(() => inverseFFT(new Float64Array(7), new Float64Array(7)));
});

test('hybrid synthesis rejects incorrect layouts instead of silently producing audio', () => {
  assert.throws(() => combineHybridOutputs({ type: 'float32', dims: [1] }, null), /layout/);
});

test('model extraction rejects missing/truncated/unexpected protobufs', () => {
  for (const data of [[], [0], [58, 127], [58, 0], [255,255,255,255,255,255]]) {
    assert.throws(() => extractBrowserCore(Uint8Array.from(data).buffer));
  }
});

test('preview copies mono to planar stereo, pads once and retains sample offsets', () => {
  const input = nonSilent(1000);
  const result = preparePreview([input], SAMPLE_RATE, 100 / SAMPLE_RATE);
  assert.equal(result.offsetFrames, 100); assert.equal(result.frames, 900);
  assert.equal(result.mix.length, 2 * SEGMENT_FRAMES);
  assert.equal(result.mix[899], .25); assert.equal(result.mix[900], 0);
  assert.equal(result.mix[SEGMENT_FRAMES], .25);
  result.mix[0] = 0; assert.equal(input[100], .25);
});

test('preview preserves stereo and bounds output to one window', () => {
  const result = preparePreview([nonSilent(SEGMENT_FRAMES + 9), new Float32Array(SEGMENT_FRAMES + 9).fill(-.5)], SAMPLE_RATE);
  assert.equal(result.frames, SEGMENT_FRAMES);
  assert.equal(result.mix[SEGMENT_FRAMES], -.5);
  validateMix(result.mix, result.frames);
});

test('invalid input, non-finite values, unsupported channels/rate and silence fail before inference', () => {
  const x = nonSilent(20);
  for (const args of [ [[x], 48000], [[x,x,x], SAMPLE_RATE], [[x], SAMPLE_RATE, -1],
    [[x], SAMPLE_RATE, 1], [[x], SAMPLE_RATE, NaN], [[new Float32Array(20)], SAMPLE_RATE],
    [[new Float32Array([NaN])], SAMPLE_RATE], [[x, nonSilent(3)], SAMPLE_RATE] ]) {
    assert.throws(() => preparePreview(...args));
  }
  assert.throws(() => validateMix(x, 20));
  assert.throws(() => validateMix(new Float32Array(2 * SEGMENT_FRAMES), 0));
});

test('model output contract, stem/channel ordering and identical crop are enforced', () => {
  const data = new Float32Array(8 * SEGMENT_FRAMES);
  for (let i = 0; i < 8; i++) data.fill(i / 10, i * SEGMENT_FRAMES, (i + 1) * SEGMENT_FRAMES);
  const tensor = { type: 'float32', dims: [1,4,2,SEGMENT_FRAMES], data };
  const stems = unpackStems(tensor, 12);
  for (let s = 0; s < 4; s++) for (let c = 0; c < 2; c++) {
    assert.equal(stems[STEM_NAMES[s]][c].length, 12);
    assert.ok(Math.abs(stems[STEM_NAMES[s]][c][0] - (s * 2 + c) / 10) < 1e-6);
  }
  assert.throws(() => unpackStems({ ...tensor, dims: [1,6,2,SEGMENT_FRAMES] }, 12));
  data[0] = Infinity; assert.throws(() => unpackStems(tensor, 12));
});

test('diagnostics do not normalize stems; Float32 WAV retains levels and alignment', () => {
  const stems = Object.fromEntries(STEM_NAMES.map(name => [name, [nonSilent(5), nonSilent(5)]]));
  const mix = new Float32Array(SEGMENT_FRAMES * 2).fill(1);
  const metrics = measureSeparation(stems, mix, 5);
  assert.ok(metrics.relativeResidualDb < -100);
  assert.equal(metrics.levels.vocals.peak, .25);
  const wav = new DataView(encodeFloatWav([new Float32Array([1.2,-.5]), new Float32Array([.3,.7])]));
  assert.equal(wav.getUint16(20, true), 3); assert.equal(wav.getUint32(24, true), SAMPLE_RATE);
  assert.equal(wav.getUint32(40, true), 16);
  assert.ok(wav.getFloat32(44, true) > 1); assert.equal(wav.getFloat32(52, true), -.5);
});

test('model manifest is immutable and rejects wrong-sized downloads', async () => {
  assert.ok(Object.isFrozen(MODEL)); assert.match(MODEL.url, new RegExp(MODEL.revision));
  await assert.rejects(verifyModel(new ArrayBuffer(1)), /size mismatch/);
});

function fakeWorker() {
  return { terminated: false, sent: null,
    postMessage(message) { this.sent = message; },
    terminate() { this.terminated = true; },
    send(data) { this.onmessage?.({ data }); } };
}
const payload = () => ({ mix: new Float32Array(2 * SEGMENT_FRAMES), frames: 5 });

test('job reports progress, ignores foreign IDs, returns result and terminates worker', async () => {
  const worker = fakeWorker(), seen = [];
  const job = new SeparationJob({ createWorker: () => worker });
  const promise = job.run(payload(), p => seen.push(p.phase));
  worker.send({ type: 'result', id: 999 });
  assert.equal(worker.terminated, false);
  worker.send({ type: 'progress', id: worker.sent.id, phase: 'download' });
  worker.send({ type: 'result', id: worker.sent.id, stems: {} });
  assert.deepEqual((await promise).stems, {}); assert.deepEqual(seen, ['download']);
  assert.equal(worker.terminated, true); assert.equal(job.current, null);
});

test('cancel/restart rejects pending work and stale completion cannot replace new job', async () => {
  const workers = [];
  const job = new SeparationJob({ createWorker: () => { const w = fakeWorker(); workers.push(w); return w; } });
  const first = job.run(payload()); const rejected = assert.rejects(first, { name: 'AbortError' });
  const staleHandler = workers[0].onmessage;
  const second = job.run(payload()); await rejected;
  staleHandler({ data: { type: 'result', id: workers[0].sent.id } });
  assert.equal(workers[1].terminated, false);
  workers[1].send({ type: 'result', id: workers[1].sent.id }); await second;
  assert.ok(workers.every(w => w.terminated)); job.destroy(); job.destroy();
});

test('valid progress resets the idle watchdog so full songs can exceed the preview deadline', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const worker = fakeWorker();
  const job = new SeparationJob({ createWorker: () => worker, timeoutMs: 100 });
  const result = job.run(payload());
  context.mock.timers.tick(90);
  worker.send({ type: 'progress', id: worker.sent.id, message: 'chunk completed' });
  context.mock.timers.tick(90);
  assert.ok(job.current);
  worker.send({ type: 'result', id: worker.sent.id });
  await result;
  assert.equal(job.current, null); assert.equal(worker.terminated, true);
});

test('worker error and watchdog both reject and release resources', async () => {
  const w = fakeWorker(); const job = new SeparationJob({ createWorker: () => w });
  const first = job.run(payload()); w.onerror({ message: 'load failed' });
  await assert.rejects(first, /load failed/); assert.equal(w.terminated, true);
  const timed = new SeparationJob({ createWorker: fakeWorker, timeoutMs: 5 });
  await assert.rejects(timed.run(payload()), /timed out/); assert.equal(timed.current, null);
});
