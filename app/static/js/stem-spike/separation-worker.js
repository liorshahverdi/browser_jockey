import { MODEL, ORT_BASE, ORT_VERSION, SAMPLE_RATE, SEGMENT_FRAMES } from './config.js';
import { validateMix, unpackStems, measureSeparation } from './audio.js';
import { createStreamingExport } from './streaming-export.js';
import { validateSource, planChunks, copyChunk, createAccumulator } from './chunks.js';
import { loadModelBytes } from './model-loader.js';
import { extractBrowserCore, CORE_OUTPUTS } from './model-compat.js';
import { combineHybridOutputs } from './synthesis.js';

let busy = false;
self.onmessage = async ({ data }) => {
  if (data.type === 'probe') {
    let gpu = false, gpuError = null;
    try { gpu = Boolean(await navigator.gpu?.requestAdapter()); }
    catch (error) { gpuError = error.message; }
    self.postMessage({ type: 'capabilities', secure: self.isSecureContext,
      webAssembly: typeof WebAssembly === 'object', webgpu: gpu, gpuError,
      crossOriginIsolated: self.crossOriginIsolated, wasmThreads: 1 });
    return;
  }
  if (data.type !== 'separate' || busy) return;
  busy = true;
  const { id, mix, frames, backend, cacheModel, mode = 'preview' } = data;
  const report = (phase, message, progress = null) => self.postMessage({ type: 'progress', id, phase, message, progress });
  let session, input, output;
  try {
    if (!['preview', 'full'].includes(mode)) throw new Error('Unsupported separation mode.');
    const stride = mode === 'full' ? frames : SEGMENT_FRAMES;
    if (mode === 'preview') validateMix(mix, frames);
    validateSource(mix, frames, stride);
    const chunks = planChunks(frames);
    if (!['wasm', 'webgpu'].includes(backend)) throw new Error('Unsupported execution provider.');
    if (!self.isSecureContext) throw new Error('Use HTTPS or localhost.');
    if (backend === 'webgpu' && !(await navigator.gpu?.requestAdapter())) {
      throw new Error('WebGPU adapter unavailable in this worker. Select WASM explicitly.');
    }
    const started = performance.now();
    report('runtime', `Loading pinned ONNX Runtime ${ORT_VERSION}…`);
    const ort = await import(`${ORT_BASE}ort.webgpu.min.mjs`);
    // No SharedArrayBuffer, COOP/COEP, or ORT proxy worker required.
    // This module is already running in our own dedicated Worker.
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = ORT_BASE;
    const downloaded = await loadModelBytes({ cacheModel, report });
    const cacheHit = downloaded.cacheHit;
    report('compatibility', 'Extracting the neural graph; inverse FFT runs in this worker to avoid WASM export limits…');
    const compatible = extractBrowserCore(downloaded.buffer);
    downloaded.buffer = null;
    report('session', `Compiling ${backend} session. This may take minutes and >1 GB RAM…`);
    const sessionStart = performance.now();
    session = await ort.InferenceSession.create(compatible.buffer, {
      executionProviders: backend === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'],
      graphOptimizationLevel: 'all',
      enableCpuMemArena: true,
      enableMemPattern: true,
    });
    if (!session.inputNames.includes('mix') || !Object.values(CORE_OUTPUTS).every(name => session.outputNames.includes(name))) {
      throw new Error('Model tensor names do not match the pinned contract.');
    }
    const sessionMs = performance.now() - sessionStart;
    compatible.buffer = null; // Session owns its model; don't retain the extracted protobuf.
    // One session for the entire job, one inference at a time. Every tensor is
    // disposed before the next window; cancellation terminates this worker.
    let inferenceMs = 0, synthesisMs = 0;
    const accumulator = mode === 'full' ? createStreamingExport(mix, frames) : createAccumulator(frames);
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const pcm = copyChunk(mix, stride, chunk);
      report('inference', `Separating chunk ${i + 1}/${chunks.length}. Keep this tab open.`, i / chunks.length);
      let energy = 0;
      for (const x of pcm) energy += x * x;
      let predicted;
      if (energy / (chunk.frames * 2) < 1e-12) {
        // Truly silent spans should stay silent, not trigger a model failure.
        predicted = Object.fromEntries(['drums', 'bass', 'other', 'vocals'].map(name =>
          [name, [new Float32Array(chunk.frames), new Float32Array(chunk.frames)]]));
      } else {
        try {
          input = new ort.Tensor('float32', pcm, [1, 2, SEGMENT_FRAMES]);
          const inferenceStart = performance.now();
          output = await session.run({ mix: input });
          inferenceMs += performance.now() - inferenceStart;
          const synthesisStart = performance.now();
          predicted = unpackStems(combineHybridOutputs(output[CORE_OUTPUTS.waveform], output[CORE_OUTPUTS.spectrum]), chunk.frames);
          synthesisMs += performance.now() - synthesisStart;
        } finally {
          input?.dispose(); input = null;
          if (output) for (const tensor of Object.values(output)) tensor.dispose();
          output = null;
        }
      }
      accumulator.add(chunk, predicted);
      report('chunk', `Completed chunk ${i + 1}/${chunks.length}.`, (i + 1) / chunks.length);
    }
    report('export', 'Finishing aligned outputs…');
    const assembled = accumulator.finish();
    const stems = mode === 'full' ? null : assembled;
    const metrics = mode === 'full' ? assembled.metrics : measureSeparation(stems, mix, frames, stride);
    // A silent stem is legitimate; all-zero output for non-silent input is not.
    if (Object.values(metrics.levels).every(level => level.peak < 1e-10)) {
      throw new Error('All stems are silent. This runtime/model combination is not usable.');
    }
    const diagnostics = { model: MODEL.id, modelRevision: MODEL.revision, modelSha256: MODEL.sha256,
      ortVersion: ORT_VERSION, requestedBackend: backend,
      compatibilityRepair: compatible.repair, coreNodes: compatible.keptNodes, synthesisMs,
      providerPolicy: backend === 'webgpu' ? 'WebGPU with per-operator WASM fallback; GPU coverage not profiled' : 'single-thread WASM',
      crossOriginIsolated: self.crossOriginIsolated, wasmThreads: 1, cacheHit,
      sampleRate: SAMPLE_RATE, frames, modelFrames: SEGMENT_FRAMES, mode, chunks: chunks.length, overlap: .25,
      assembly: mode === 'full' ? 'rolling-overlap-add-blob-chunks-v1' : 'preview-pcm',
      accumulatorFrames: mode === 'full' ? SEGMENT_FRAMES : frames,
      sessionMs, inferenceMs, totalMs: performance.now() - started,
      realTimeFactor: inferenceMs / 1000 / (frames / SAMPLE_RATE), ...metrics };
    if (mode === 'full') {
      await session.release(); session = null;
      diagnostics.totalMs = performance.now() - started;
      // Blobs can share immutable backing data across the worker boundary;
      // this export path never allocates whole-song WAV ArrayBuffers.
      self.postMessage({ type: 'result', id, wavs: assembled.wavs, diagnostics });
    } else {
      self.postMessage({ type: 'result', id, stems, diagnostics },
        Object.values(stems).flat().map(channel => channel.buffer));
    }
  } catch (error) {
    self.postMessage({ type: 'error', id, message: error?.message || String(error) });
  } finally {
    input?.dispose();
    if (output) for (const tensor of Object.values(output)) tensor.dispose();
    try { await session?.release(); } catch { /* Worker termination is the final ownership boundary. */ }
    busy = false;
  }
};
