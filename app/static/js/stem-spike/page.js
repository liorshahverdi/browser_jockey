import { MODEL_CACHE, MAX_FILE_BYTES, MAX_SOURCE_SECONDS, SAMPLE_RATE, SEGMENT_FRAMES, STEM_NAMES } from './config.js';
import { preparePreview, encodeFloatWav } from './audio.js';
import { SeparationJob } from './job.js';
import { prepareSong } from './chunks.js';

const $ = id => document.getElementById(id);
const job = new SeparationJob();
const urls = new Set();
let capable = false, busy = false, cancelRequested = false, generation = 0, ticker = null, probe;
let capabilities = {};

function setStatus(message, progress = null) {
  $('status').textContent = message;
  if (progress === null) $('progress').removeAttribute('value');
  else $('progress').value = progress;
}
function setBusy(value) {
  busy = value;
  for (const id of ['audio-file', 'mode', 'start-seconds', 'backend', 'cache-model', 'consent', 'clear-cache']) $(id).disabled = value;
  $('start-seconds').disabled = value || $('mode').value === 'full';
  $('start').disabled = value || !capable;
  $('cancel').disabled = !value;
  if (!value) { clearInterval(ticker); ticker = null; }
}
function releaseResults() {
  for (const audio of document.querySelectorAll('#players audio')) {
    audio.pause(); audio.removeAttribute('src'); audio.load();
  }
  $('players').replaceChildren();
  $('results').hidden = true;
  $('download-diagnostics').removeAttribute('href');
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
}
function blobURL(blob) {
  const url = URL.createObjectURL(blob); urls.add(url); return url;
}
function addPlayer(name, channels, wav = null, mode = 'preview') {
  const row = document.createElement('div'); row.className = 'player';
  const label = document.createElement('strong'); label.textContent = name;
  const audio = document.createElement('audio'); audio.controls = true; audio.preload = 'metadata';
  audio.setAttribute('aria-label', `Audition ${name}`);
  const url = blobURL(new Blob([wav || encodeFloatWav(channels)], { type: 'audio/wav' }));
  audio.src = url;
  audio.addEventListener('play', () => {
    for (const other of document.querySelectorAll('#players audio')) if (other !== audio) other.pause();
  });
  const link = document.createElement('a'); link.href = url; link.download = `${name.toLowerCase()}-${mode === 'full' ? 'full-song' : 'preview'}.wav`;
  link.textContent = `Download ${name} WAV`;
  row.append(label, audio, link); $('players').append(row);
}

async function decodeSource(file, startSeconds, mode) {
  if (!file || file.size === 0 || file.size > MAX_FILE_BYTES) throw new Error(`Choose an audio file up to ${MAX_FILE_BYTES / 1024 / 1024} MiB.`);
  // An offline, decode-only context does not own an audio device or need close().
  const context = new OfflineAudioContext(2, 1, SAMPLE_RATE);
  const decoded = await context.decodeAudioData(await file.arrayBuffer());
  if (decoded.duration > MAX_SOURCE_SECONDS) throw new Error(`This spike supports entire songs up to ${MAX_SOURCE_SECONDS / 60} minutes on desktop. This file is ${(decoded.duration / 60).toFixed(1)} minutes; longer inputs need a different processing path.`);
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, c) => decoded.getChannelData(c));
  return mode === 'full' ? prepareSong(channels, decoded.sampleRate) : preparePreview(channels, decoded.sampleRate, startSeconds);
}

$('separate-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || !capable || !$('consent').checked) return;
  const token = ++generation;
  cancelRequested = false;
  releaseResults();
  setBusy(true);
  const started = performance.now();
  ticker = setInterval(() => { $('elapsed').textContent = `Elapsed: ${((performance.now() - started) / 1000).toFixed(0)} s`; }, 500);
  setStatus('Decoding audio locally…');
  const backend = $('backend').value, mode = $('mode').value;
  try {
    const { mix, frames, offsetFrames } = await decodeSource($('audio-file').files[0], Number($('start-seconds').value), mode);
    if (token !== generation) return;
    if (cancelRequested) throw new DOMException('Cancelled', 'AbortError');
    // Full-song WAV encoding happens in the worker; don't keep a second PCM source here.
    const original = mode === 'preview' ? [mix.slice(0, frames), mix.slice(SEGMENT_FRAMES, SEGMENT_FRAMES + frames)] : null;
    const result = await job.run({ mix, frames, mode, backend, cacheModel: $('cache-model').checked },
      data => { if (token === generation) setStatus(data.message, data.progress); });
    if (token !== generation) return;
    if (mode === 'full') {
      for (const name of ['Original', ...STEM_NAMES]) {
        addPlayer(name, null, result.wavs[name], mode);
        delete result.wavs[name];
      }
    } else {
      addPlayer('Original', original);
      for (const name of STEM_NAMES) addPlayer(name, result.stems[name]);
    }
    const diagnostics = { ...result.diagnostics, previewStartFrame: offsetFrames,
      pageElapsedMs: performance.now() - started, capabilities,
      userAgent: navigator.userAgent, scope: mode === 'full' ? 'overlapping full-song inference; isolation quality requires listening' : 'one preview; isolation quality requires listening' };
    const json = JSON.stringify(diagnostics, null, 2);
    $('diagnostics').textContent = json;
    $('download-diagnostics').href = blobURL(new Blob([json], { type: 'application/json' }));
    $('download-diagnostics').download = 'stem-spike-diagnostics.json';
    $('results').hidden = false;
    setStatus(`${mode === 'full' ? 'Full song' : 'Preview'} ready. Listen for bleed/artifacts; successful inference does not guarantee isolation quality.`, 1);
  } catch (error) {
    if (token === generation) {
      releaseResults();
      setStatus(error.name === 'AbortError' ? 'Cancelled.' : `Failed: ${error.message}`, 0);
    }
  } finally {
    if (token === generation) setBusy(false);
  }
});
$('mode').addEventListener('change', () => {
  $('start').textContent = $('mode').value === 'full' ? 'Separate full song' : 'Separate preview';
  setBusy(busy);
});
$('cancel').addEventListener('click', () => {
  cancelRequested = true; job.cancel(); $('cancel').disabled = true;
  setStatus('Cancelled. Waiting for any in-flight browser decode to finish; its result will be ignored.', 0);
});
$('clear-cache').addEventListener('click', async () => {
  try {
    if (!globalThis.caches) throw new Error('CacheStorage is unavailable in this browser.');
    const removed = await caches.delete(MODEL_CACHE);
    setStatus(removed ? 'Spike model cache deleted. Ordinary HTTP caches are managed by your browser.' : 'No spike model cache was present.', 0);
  } catch (error) { setStatus(`Could not delete cache: ${error.message}`, 0); }
});

// Probe a real module worker without downloading ORT/model assets.
let probeTimer;
try {
  probe = new Worker(new URL('./separation-worker.js', import.meta.url), { type: 'module' });
  const probeFailed = message => {
    clearTimeout(probeTimer); probe?.terminate(); probe = null;
    $('capabilities').textContent = message;
    setStatus('Unavailable here. Use HTTPS/localhost and a browser with module workers and WebAssembly.', 0);
  };
  probe.onerror = event => probeFailed(event.message || 'Module worker failed.');
  probe.onmessage = ({ data }) => {
    if (data.type !== 'capabilities') return;
    clearTimeout(probeTimer); probe.terminate(); probe = null;
    capabilities = data;
    capable = data.secure && data.webAssembly && typeof OfflineAudioContext === 'function';
    $('capabilities').textContent = JSON.stringify(data, null, 2);
    $('gpu-option').disabled = !data.webgpu;
    setBusy(false);
    setStatus(capable ? 'Ready. Select a file, choose preview or full song, and approve the model download.' : 'Required browser capabilities are unavailable.', 0);
  };
  probeTimer = setTimeout(() => probeFailed('Device probe timed out.'), 15000);
  probe.postMessage({ type: 'probe' });
} catch (error) {
  $('capabilities').textContent = error.message;
  setStatus('Module workers unavailable. Import externally separated stems in the main app instead.', 0);
}
window.addEventListener('beforeunload', event => {
  if (!busy) return;
  event.preventDefault(); event.returnValue = '';
});
window.addEventListener('pagehide', () => {
  generation++; clearInterval(ticker); clearTimeout(probeTimer);
  job.destroy(); probe?.terminate(); releaseResults(); setBusy(false);
  setStatus('Processing stopped when this page was left. Start a new preview to continue.', 0);
});
window.addEventListener('pageshow', event => {
  // A navigation during the initial probe must not restore a permanently disabled form.
  if (event.persisted && !capable) location.reload();
});
