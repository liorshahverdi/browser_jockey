import { SEGMENT_FRAMES as N, STEM_NAMES, SAMPLE_RATE, MAX_SOURCE_SECONDS } from './config.js';
import { encodeFloatWav } from './audio.js';

// Only the current overlap window stays in mutable PCM memory. Once the next
// window starts, preceding samples cannot receive more contributions and flush.
// onFlush must consume synchronously; its views are reused immediately afterward.
export function createRollingAccumulator(frames, onFlush) {
  if (!Number.isInteger(frames) || frames < 1 || frames > SAMPLE_RATE * MAX_SOURCE_SECONDS) throw new Error('Invalid source length.');
  const stems = Object.fromEntries(STEM_NAMES.map(name => [name, [new Float32Array(N), new Float32Array(N)]]));
  const weight = new Float32Array(N);
  let base = 0, lastStart = -1, coveredEnd = 0, finished = false;
  function flush(end) {
    const count = end - base;
    if (count < 0 || count > N || end > coveredEnd) throw new Error('Invalid flush range.');
    if (!count) return;
    for (let i = 0; i < count; i++) {
      if (!(weight[i] > 0)) throw new Error('Uncovered output frame.');
      for (const name of STEM_NAMES) for (let c = 0; c < 2; c++) stems[name][c][i] /= weight[i];
    }
    onFlush(Object.fromEntries(STEM_NAMES.map(name => [name, stems[name].map(c => c.subarray(0, count))])), base);
    for (const name of STEM_NAMES) for (const channel of stems[name]) {
      channel.copyWithin(0, count); channel.fill(0, N - count);
    }
    weight.copyWithin(0, count); weight.fill(0, N - count);
    base = end;
  }
  return {
    workingFrames: N,
    add(chunk, output) {
      if (finished || !Number.isInteger(chunk.start) || chunk.start <= lastStart ||
          (lastStart < 0 && chunk.start !== 0) || chunk.start > coveredEnd ||
          !Number.isInteger(chunk.frames) || chunk.frames < 1 || chunk.frames > N ||
          chunk.start + chunk.frames > frames || chunk.start + chunk.frames < coveredEnd) throw new Error('Invalid chunk order or range.');
      for (const name of STEM_NAMES) for (let c = 0; c < 2; c++) {
        if (!(output[name]?.[c] instanceof Float32Array) || output[name][c].length !== chunk.frames) throw new Error('Invalid chunk output layout.');
      }
      flush(chunk.start);
      for (let i = 0; i < chunk.frames; i++) {
        const w = Math.min(i + 1, N - i) / (N / 2);
        weight[i] += w;
        for (const name of STEM_NAMES) for (let c = 0; c < 2; c++) {
          const value = output[name][c][i];
          if (!Number.isFinite(value)) throw new Error('Non-finite output sample.');
          stems[name][c][i] += value * w;
        }
      }
      coveredEnd = chunk.start + chunk.frames;
      lastStart = chunk.start;
    },
    finish() {
      if (finished || coveredEnd !== frames) throw new Error('Incomplete or already finished output.');
      flush(frames); finished = true;
    },
  };
}

function wavBuilder(totalFrames) {
  const parts = [];
  let written = 0;
  return {
    append(channels) {
      written += channels[0].length;
      // Snapshot a small block into an immutable Blob. The browser manages Blob
      // storage (possibly disk-backed); never allocate a song-sized WAV buffer.
      const wav = encodeFloatWav(channels);
      parts.push(new Blob([new Uint8Array(wav, 44)]));
    },
    finish() {
      if (written !== totalFrames) throw new Error('Incorrect exported frame count.');
      const header = encodeFloatWav([new Float32Array(1), new Float32Array(1)]).slice(0, 44);
      const view = new DataView(header);
      view.setUint32(4, 36 + totalFrames * 8, true);
      view.setUint32(40, totalFrames * 8, true);
      const blob = new Blob([header, ...parts], { type: 'audio/wav' });
      parts.length = 0;
      return blob;
    },
  };
}

export function createStreamingExport(mix, frames) {
  const builders = Object.fromEntries(['Original', ...STEM_NAMES].map(name => [name, wavBuilder(frames)]));
  const totals = Object.fromEntries(STEM_NAMES.map(name => [name, { peak: 0, energy: 0 }]));
  let residualEnergy = 0, sourceEnergy = 0;
  const accumulator = createRollingAccumulator(frames, (stems, start) => {
    const count = stems.drums[0].length;
    builders.Original.append([mix.subarray(start, start + count), mix.subarray(frames + start, frames + start + count)]);
    for (const name of STEM_NAMES) {
      builders[name].append(stems[name]);
      for (const channel of stems[name]) for (const x of channel) {
        totals[name].peak = Math.max(totals[name].peak, Math.abs(x));
        totals[name].energy += x * x;
      }
    }
    for (let c = 0; c < 2; c++) for (let i = 0; i < count; i++) {
      const original = mix[c * frames + start + i];
      const sum = STEM_NAMES.reduce((v, name) => v + stems[name][c][i], 0);
      residualEnergy += (sum - original) ** 2; sourceEnergy += original ** 2;
    }
  });
  return {
    add: (chunk, output) => accumulator.add(chunk, output),
    finish() {
      accumulator.finish();
      return {
        wavs: Object.fromEntries(Object.entries(builders).map(([name, builder]) => [name, builder.finish()])),
        metrics: {
          levels: Object.fromEntries(STEM_NAMES.map(name => [name, { peak: totals[name].peak, rms: Math.sqrt(totals[name].energy / (2 * frames)) }])),
          relativeResidualDb: 10 * Math.log10(Math.max(residualEnergy, 1e-30) / Math.max(sourceEnergy, 1e-30)),
        },
      };
    },
  };
}
