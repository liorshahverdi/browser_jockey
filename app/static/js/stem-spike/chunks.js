import { SAMPLE_RATE, SEGMENT_FRAMES, MAX_SOURCE_SECONDS, STEM_NAMES } from './config.js';

export function validateSource(mix, frames, stride = frames) {
  if (!(mix instanceof Float32Array) || !Number.isInteger(frames) || frames < 1 ||
      frames > SAMPLE_RATE * MAX_SOURCE_SECONDS || !Number.isInteger(stride) || stride < frames || mix.length !== stride * 2) {
    throw new Error('Invalid or oversized source PCM.');
  }
  let energy = 0;
  for (const x of mix) {
    if (!Number.isFinite(x)) throw new Error('Non-finite input audio.');
    energy += x * x;
  }
  if (energy / (frames * 2) < 1e-12) throw new Error('Source is silent.');
}

export function prepareSong(channels, sampleRate) {
  const frames = channels[0]?.length;
  if (sampleRate !== SAMPLE_RATE || channels.length < 1 || channels.length > 2 ||
      !frames || frames > SAMPLE_RATE * MAX_SOURCE_SECONDS ||
      channels.some(c => !(c instanceof Float32Array) || c.length !== frames)) throw new Error(`Expected mono/stereo audio up to ${MAX_SOURCE_SECONDS / 60} minutes at 44.1 kHz.`);
  const mix = new Float32Array(frames * 2);
  mix.set(channels[0]); mix.set(channels[channels.length - 1], frames);
  validateSource(mix, frames);
  return { mix, frames, offsetFrames: 0 };
}

// 25% overlap; anchor the final window at the end instead of a tiny padded tail.
export function planChunks(frames) {
  if (!Number.isInteger(frames) || frames < 1 || frames > SAMPLE_RATE * MAX_SOURCE_SECONDS) throw new Error('Invalid source length.');
  const starts = [0], hop = Math.floor(SEGMENT_FRAMES * .75);
  while (starts.at(-1) + SEGMENT_FRAMES < frames) starts.push(Math.min(starts.at(-1) + hop, frames - SEGMENT_FRAMES));
  return starts.map(start => ({ start, frames: Math.min(SEGMENT_FRAMES, frames - start) }));
}

export function copyChunk(source, stride, { start, frames }) {
  const mix = new Float32Array(SEGMENT_FRAMES * 2);
  for (let c = 0; c < 2; c++) mix.set(source.subarray(c * stride + start, c * stride + start + frames), c * SEGMENT_FRAMES);
  return mix;
}

// Retained for the short preview/reference path, never for full-song assembly.
export function createAccumulator(frames) {
  const stems = Object.fromEntries(STEM_NAMES.map(name => [name, [new Float32Array(frames), new Float32Array(frames)]]));
  const weight = new Float32Array(frames);
  return {
    add(chunk, output) {
      for (let i = 0; i < chunk.frames; i++) {
        // Nonzero endpoints also cover song boundaries and short single windows.
        const w = Math.min(i + 1, SEGMENT_FRAMES - i) / (SEGMENT_FRAMES / 2);
        const at = chunk.start + i;
        weight[at] += w;
        for (const name of STEM_NAMES) for (let c = 0; c < 2; c++) stems[name][c][at] += output[name][c][i] * w;
      }
    },
    finish() {
      for (let i = 0; i < frames; i++) {
        if (!(weight[i] > 0)) throw new Error('Uncovered output frame.');
        for (const name of STEM_NAMES) for (let c = 0; c < 2; c++) stems[name][c][i] /= weight[i];
      }
      return stems;
    },
  };
}
