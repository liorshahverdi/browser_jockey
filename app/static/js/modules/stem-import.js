// File-based handoff: no cross-tab storage, model download or inference in the mixer.
import { MAX_FILE_BYTES, MAX_SOURCE_SECONDS } from '../stem-spike/config.js';
const NAMES = ['drums', 'bass', 'other', 'vocals'];

export function orderStemFiles(files) {
  if (files.length !== 4) throw new Error('Select exactly four WAVs: drums, bass, other and vocals from the same separation.');
  const named = new Map();
  let suffix;
  for (const file of files) {
    const match = /^(drums|bass|other|vocals)-(preview|full-song)\.wav$/i.exec(file.name);
    if (!match || file.size <= 0 || file.size > MAX_FILE_BYTES) throw new Error(`Use the four unrenamed stem WAV downloads (up to ${MAX_FILE_BYTES / 1024 / 1024} MiB each), without Original.`);
    const name = match[1].toLowerCase(), kind = match[2].toLowerCase();
    if (named.has(name) || (suffix && suffix !== kind)) throw new Error('Duplicate or mixed preview/full-song stems.');
    suffix = kind; named.set(name, file);
  }
  return NAMES.map(name => ({ name, file: named.get(name) }));
}

export async function importAlignedStems(sequencer, files, onProgress = () => {}) {
  if (sequencer.isPlaying || sequencer.isRecording) throw new Error('Stop sequencer playback/recording before importing stems.');
  const ordered = orderStemFiles(files);
  const context = new OfflineAudioContext(2, 1, sequencer.audioContext?.sampleRate || 44100);
  const decoded = [];
  for (const { name, file } of ordered) {
    onProgress(`Decoding ${name} (${decoded.length + 1}/4)…`);
    const buffer = await context.decodeAudioData(await file.arrayBuffer());
    if (buffer.numberOfChannels !== 2 || buffer.duration > MAX_SOURCE_SECONDS ||
        (decoded.length && (buffer.length !== decoded[0].buffer.length || buffer.sampleRate !== decoded[0].buffer.sampleRate))) {
      throw new Error(`Stem WAVs must be stereo, identical length/sample rate, and at most ${MAX_SOURCE_SECONDS / 60} minutes. Nothing was imported.`);
    }
    decoded.push({ name, buffer });
  }
  // All validation/decode completes before touching the current project.
  if (sequencer.isPlaying || sequencer.isRecording) throw new Error('Playback/recording started during decode. Stop it and import again.');
  const group = `stems-${crypto.randomUUID()}`, tracks = [], clips = [];
  try {
    for (const { name, buffer } of decoded) {
      const id = `${group}-${name}`;
      clips.push(id);
      // Deliberately no independent BPM detection/time-stretch: preserve alignment.
      sequencer.addClip(id, `Stem: ${name}`, buffer, buffer.duration, 0, null, { detectTempo: false });
      const track = sequencer.addSequencerTrack(`Stem: ${name}`, { id: `${id}-track`, volume: 1 });
      tracks.push(track.id);
      sequencer.addClipToTrack(track.id, sequencer.clips.get(id), 0, { id: `${id}-placed` });
    }
    return group;
  } catch (error) {
    for (const id of tracks) sequencer.deleteTrack(id);
    for (const id of clips) sequencer.clips.delete(id);
    sequencer.updateClipsList();
    throw error;
  }
}

export function attachStemImport(sequencer) {
  const input = document.getElementById('sequencerStemUpload');
  const status = document.getElementById('sequencerStemStatus');
  input?.addEventListener('change', async () => {
    if (input.disabled || !input.files.length) return;
    input.disabled = true;
    try {
      await importAlignedStems(sequencer, [...input.files], message => { status.textContent = message; });
      status.textContent = 'Four aligned stem lanes added at the beginning, at unity volume. Lower master volume before playing. Save the project to keep them.';
    } catch (error) { status.textContent = `Stem import failed: ${error.message}`; }
    finally { input.value = ''; input.disabled = false; }
  });
}
