import { SAMPLE_RATE, SEGMENT_FRAMES, STEM_NAMES } from './config.js';

// Input has already been resampled by decodeAudioData at 44.1 kHz.
// Copy into planar stereo; never transfer/detach the original decoded asset.
export function preparePreview(channels, sampleRate, startSeconds = 0) {
  if (sampleRate !== SAMPLE_RATE) throw new Error('Model requires decoded 44.1 kHz audio.');
  if (channels.length < 1 || channels.length > 2) throw new Error('Only mono/stereo audio is supported.');
  const length = channels[0].length;
  if (!length || channels.some(c => !(c instanceof Float32Array) || c.length !== length)) {
    throw new Error('Invalid PCM channels.');
  }
  if (!Number.isFinite(startSeconds) || startSeconds < 0) throw new Error('Invalid preview start.');
  const offset = Math.round(startSeconds * SAMPLE_RATE);
  if (offset >= length) throw new Error('Preview start must be before the end of the file.');
  const frames = Math.min(SEGMENT_FRAMES, length - offset);
  const mix = new Float32Array(SEGMENT_FRAMES * 2);
  let energy = 0;
  for (let c = 0; c < 2; c++) {
    const input = channels[Math.min(c, channels.length - 1)];
    for (let i = 0; i < frames; i++) {
      const value = input[offset + i];
      if (!Number.isFinite(value)) throw new Error('Audio contains non-finite samples.');
      mix[c * SEGMENT_FRAMES + i] = value;
      energy += value * value;
    }
  }
  if (energy / (2 * frames) < 1e-12) throw new Error('This preview is silent. Choose another start position.');
  return { mix, frames, offsetFrames: offset };
}

export function validateMix(mix, frames) {
  if (!(mix instanceof Float32Array) || mix.length !== SEGMENT_FRAMES * 2 ||
      !Number.isInteger(frames) || frames < 1 || frames > SEGMENT_FRAMES) {
    throw new Error('Invalid preview tensor.');
  }
  for (const value of mix) if (!Number.isFinite(value)) throw new Error('Invalid input sample.');
}

export function unpackStems(tensor, frames) {
  const expected = [1, STEM_NAMES.length, 2, SEGMENT_FRAMES];
  if (!tensor || tensor.type !== 'float32' ||
      JSON.stringify(tensor.dims) !== JSON.stringify(expected) ||
      !(tensor.data instanceof Float32Array) || tensor.data.length !== 8 * SEGMENT_FRAMES) {
    throw new Error('Unexpected model output; expected stems float32 [1,4,2,343980].');
  }
  if (!Number.isInteger(frames) || frames < 1 || frames > SEGMENT_FRAMES) throw new Error('Invalid output length.');
  const stems = {};
  for (let s = 0; s < STEM_NAMES.length; s++) {
    stems[STEM_NAMES[s]] = [0, 1].map(c => {
      const base = (s * 2 + c) * SEGMENT_FRAMES;
      const channel = tensor.data.slice(base, base + frames);
      for (const value of channel) {
        if (!Number.isFinite(value) || Math.abs(value) > 100) throw new Error('Model produced invalid or unstable audio.');
      }
      return channel;
    });
  }
  return stems;
}

export function measureSeparation(stems, mix, frames, stride = SEGMENT_FRAMES) {
  let residualEnergy = 0, sourceEnergy = 0;
  const levels = {};
  for (const name of STEM_NAMES) {
    let peak = 0, energy = 0;
    for (const channel of stems[name]) for (const x of channel) {
      peak = Math.max(peak, Math.abs(x));
      energy += x * x;
    }
    levels[name] = { peak, rms: Math.sqrt(energy / (2 * frames)) };
  }
  for (let c = 0; c < 2; c++) for (let i = 0; i < frames; i++) {
    const sum = STEM_NAMES.reduce((v, name) => v + stems[name][c][i], 0);
    const original = mix[c * stride + i];
    residualEnergy += (sum - original) ** 2;
    sourceEnergy += original ** 2;
  }
  return { levels, relativeResidualDb: 10 * Math.log10(Math.max(residualEnergy, 1e-30) / Math.max(sourceEnergy, 1e-30)) };
}

// Float32 WAV preserves predicted levels, without independently normalizing stems.
export function encodeFloatWav(channels, sampleRate = SAMPLE_RATE) {
  const frames = channels[0]?.length;
  if (!frames || channels.length !== 2 || channels[1].length !== frames) throw new Error('Expected equal stereo channels.');
  const buffer = new ArrayBuffer(44 + frames * 8);
  const view = new DataView(buffer);
  const text = (offset, value) => [...value].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 3, true);
  view.setUint16(22, 2, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 8, true); view.setUint16(32, 8, true); view.setUint16(34, 32, true);
  text(36, 'data'); view.setUint32(40, frames * 8, true);
  for (let i = 0; i < frames; i++) for (let c = 0; c < 2; c++) {
    const value = channels[c][i];
    if (!Number.isFinite(value)) throw new Error('Cannot encode non-finite PCM.');
    view.setFloat32(44 + (i * 2 + c) * 4, value, true);
  }
  return buffer;
}
