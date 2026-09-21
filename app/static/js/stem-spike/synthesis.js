import { SEGMENT_FRAMES } from './config.js';

const N = 4096, H = 1024, BINS = 2048, FRAMES = 336, PADDED_FRAMES = FRAMES + 4;
const OFFSET = N / 2 + 3 * H / 2;

// Iterative radix-2 inverse FFT. Worker-only, not an AudioWorklet kernel.
export function inverseFFT(real, imag) {
  const n = real.length;
  if (n < 2 || (n & (n - 1)) || imag.length !== n) throw new Error('FFT size must be a power of two.');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const r = real[i], q = imag[i]; real[i] = real[j]; imag[i] = imag[j]; real[j] = r; imag[j] = q;
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const angle = 2 * Math.PI / size, wrStep = Math.cos(angle), wiStep = Math.sin(angle);
    for (let start = 0; start < n; start += size) {
      let wr = 1, wi = 0;
      for (let j = 0; j < size / 2; j++) {
        const a = start + j, b = a + size / 2;
        const tr = wr * real[b] - wi * imag[b], ti = wr * imag[b] + wi * real[b];
        real[b] = real[a] - tr; imag[b] = imag[a] - ti; real[a] += tr; imag[a] += ti;
        const next = wr * wrStep - wi * wiStep; wi = wr * wiStep + wi * wrStep; wr = next;
      }
    }
  }
  for (let i = 0; i < n; i++) { real[i] /= n; imag[i] /= n; }
}

// HTDemucs spectral branch: [batch, stem, channel, real/imag, bin, frame].
// Match model's normalized STFT, zero Nyquist, two padded frames either side,
// periodic Hann, center trim (2048) then model trim (1536). No stem gain changes.
export function combineHybridOutputs(waveform, spectrum) {
  if (waveform?.type !== 'float32' || spectrum?.type !== 'float32' ||
      JSON.stringify(waveform.dims) !== JSON.stringify([1,4,2,SEGMENT_FRAMES]) ||
      JSON.stringify(spectrum.dims) !== JSON.stringify([1,4,2,2,BINS,FRAMES]) ||
      waveform.data.length !== 8 * SEGMENT_FRAMES || spectrum.data.length !== 16 * BINS * FRAMES) {
    throw new Error('Unexpected hybrid model output layout.');
  }
  const output = new Float32Array(waveform.data);
  const window = Float64Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / N));
  const length = (PADDED_FRAMES - 1) * H + N;
  const denominator = new Float64Array(length);
  for (let f = 0; f < PADDED_FRAMES; f++) for (let i = 0; i < N; i++) denominator[f * H + i] += window[i] ** 2;
  const real = new Float64Array(N), imag = new Float64Array(N), sum = new Float64Array(length);
  for (let channel = 0; channel < 8; channel++) {
    sum.fill(0);
    for (let frame = 0; frame < FRAMES; frame++) {
      real.fill(0); imag.fill(0);
      for (let bin = 0; bin < BINS; bin++) {
        const index = (channel * 2 * BINS + bin) * FRAMES + frame;
        real[bin] = spectrum.data[index]; imag[bin] = spectrum.data[index + BINS * FRAMES];
        if (bin > 0) { real[N - bin] = real[bin]; imag[N - bin] = -imag[bin]; }
      }
      inverseFFT(real, imag);
      const start = (frame + 2) * H;
      for (let i = 0; i < N; i++) sum[start + i] += real[i] * window[i] * Math.sqrt(N);
    }
    for (let i = 0; i < SEGMENT_FRAMES; i++) {
      output[channel * SEGMENT_FRAMES + i] += sum[OFFSET + i] / denominator[OFFSET + i];
    }
  }
  return { type: 'float32', dims: [1,4,2,SEGMENT_FRAMES], data: output };
}
