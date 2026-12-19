# JavaScript Module Structure

The JavaScript codebase has been refactored into smaller, focused modules for better organization and maintainability.

## Live workstation path (v3.34.0)

Start in `app/static/js/app.js` at `loadDeckFile`, `applyDeckTempo` and `liveSet`. The library, deck visualizations and capture are separate from the shared output graph. See [Audio graph](AUDIO_GRAPH.md) for signal paths.

| File under `app/static/js/` | Responsibility |
|---|---|
| `modules/track-library.js` | Session file references, search, pagination and assignment to two decks or sampler. |
| `modules/key-worker.js` | Background key analysis of a bounded mono sample. |
| `modules/beat-grid.js` | Source-time beat positions and tap calibration. `liveBPM` in `app.js` scales the display by playback speed. |
| `modules/deck-spectrum.js` | Pre-fader FFT bars and bass history; shared audio-clock ticks, visibility checks and tap cleanup. |
| `live-wav-processor.js` / `modules/live-wav.js` | Audio-thread PCM16 capture and bounded, serialized WAV file writes. `modules/recording.js` retains short-clip conversion. |
| `modules/performance-monitor.js` | Opt-in speaker check, level readouts, resource and timing metrics. |
| `modules/sequencer-recorder.js` / `modules/sequencer-project.js` | Capture synchronization and validated project restore. `modules/indexeddb-manager.js` commits snapshots atomically. |

## Module Overview

### `/app/static/js/modules/`

#### **constants.js**
Musical constants and mappings:
- `scales` - Major, minor, chromatic scale intervals
- `keyboardMap` - Keyboard key to note index mapping  
- `noteFrequencies` - Note frequencies and color mappings
- `musicScales` - Scale definitions for autotune/vocoder

**Exports:** `scales`, `keyboardMap`, `noteFrequencies`, `musicScales`

---

#### **loop-controls.js**
Loop playback functionality:
- `formatTime(seconds)` - Format time as M:SS
- `updateLoopRegion(...)` - Update loop marker positions with zoom
- `clearLoopPoints(...)` - Clear loop markers
- `animateReversePlayback(...)` - Reverse playback animation using requestAnimationFrame
- `stopReversePlayback(...)` - Stop reverse playback
- `handleLoopPlayback(...)` - Enforce loop boundaries during playback

**Exports:** All functions above

---

#### **audio-utils.js**
Audio analysis and waveform rendering:
- `drawWaveform(...)` - Draw waveform with zoom support
- `redrawWaveformWithZoom(...)` - Redraw waveform helper
- `drawWaveformSimple(...)` - Simple waveform (no zoom)
- `detectBPM(audioBuffer)` - BPM detection using autocorrelation
- `detectKey(audioBuffer)` - Musical key detection from buffer
- `detectMusicalKey(...)` - Real-time key detection from frequency data
- `loadAudioFile(...)` - Load and analyze audio file

**Exports:** All functions above

**Dependencies:** `constants.js` (noteFrequencies)

---

#### **audio-effects.js**
Audio effects creation and routing:
- `createReverb(context)` - Create convolution reverb
- `createDelay(context)` - Create delay with feedback
- `initAudioEffects(context, trackNumber)` - Initialize effect chain for a track
- `connectEffectsChain(...)` - Connect source through effects to destination

**Exports:** All functions above

---

#### **audio-graph-lifecycle.js**
Deterministic ownership for long-lived audio resources:
- Owns the shared application `AudioContext`
- Groups nodes, streams, workers, timers, object URLs, and cleanup callbacks into named scopes
- Replaces dynamic scopes without leaking the previous generation
- Disposes the complete graph on page shutdown

**Exports:** `AudioGraphLifecycle`, `AudioResourceScope`

---

#### **recording.js**
Master output recording:
- `startRecording(...)` - Start recording mixed output
- `stopRecording(...)` - Stop recording
- `drawRecordingWaveform(...)` - Real-time recording visualization
- `audioBufferToWav(audioBuffer)` - Convert AudioBuffer to WAV format
- `downloadRecording(...)` - Download recording in chosen format

**Exports:** All functions above

**Dependencies:** 
- `audio-utils.js` (drawWaveform)
- `loop-controls.js` (formatTime)

---

#### **sampler.js**  
Keyboard sampler functionality:
- `playSamplerNote(...)` - Play a note from loaded sample
- `handleKeyDown(...)` - Handle keyboard press for sampler
- `handleKeyUp(...)` - Handle keyboard release
- `enableSampler(...)` - Enable sampler mode
- `disableSampler(...)` - Disable sampler mode

**Exports:** All functions above

**Dependencies:** `constants.js` (scales, keyboardMap)

---

#### **microphone.js**
Microphone input handling and visualization:
- `enableMicrophone(context, merger)` - Request and setup microphone access
- `disableMicrophone(state)` - Cleanup microphone resources
- `drawMicWaveform(canvas, analyser, enabled)` - Visualize mic input
- `updateMicVolume(gain, volume)` - Adjust microphone gain

**Exports:** All functions above

**Dependencies:** None

---

#### **vocoder.js**
Vocoder effect implementation:
- `enableVocoder(context, micSource, carrierSource, merger, numBands)` - Create vocoder with band-pass filters
- `disableVocoder(state)` - Cleanup vocoder resources
- `updateVocoderMix(gain, mixValue)` - Adjust wet/dry mix
- `getVocoderCarrierSource(type, source1, source2, micSource)` - Get carrier signal source

**Exports:** All functions above

**Dependencies:** None

---

#### **autotune.js**
Pitch correction and auto-tune:
- `enableAutotune(context, micGain, merger, strength)` - Enable pitch correction
- `disableAutotune(state)` - Cleanup autotune resources
- `updateAutotuneStrength(dryGain, wetGain, strength)` - Adjust correction strength
- `detectPitch(frequencyData, sampleRate, fftSize)` - Detect pitch from audio
- `findNearestNoteInScale(freq, key, scaleType)` - Find nearest scale note
- `correctPitchToTarget(state, currentFreq, targetFreq)` - Apply pitch correction

**Exports:** All functions above

**Dependencies:** `constants.js` (musicScales)

---

### Experimental stem preparation and handoff

This is an **opt-in sequencer preparation workflow** (`?stems=1`) with an experimental shared-clock deck stem player. Inference is still offline preparation, not a live insert.

| Path | Responsibility |
|---|---|
| `stem-separation.html`, `app/static/js/stem-spike/page.js` | Separate static page; consent, local decode, preview/full-song selection, audition and manual downloads |
| `app/static/js/stem-spike/job.js` | Dedicated Worker ownership, cancellation, stale-result protection and progress-based idle timeout |
| `app/static/js/stem-spike/separation-worker.js` | Pinned runtime/model inference; one session with sequential overlapping windows |
| `app/static/js/stem-spike/config.js`, `model-loader.js`, `model-compat.js` | Shared limits/model contract; checksum/cache; restricted extraction of the browser-compatible neural graph |
| `app/static/js/stem-spike/synthesis.js`, `audio.js` | External inverse FFT/hybrid reconstruction, PCM checks, preview metrics and Float32 WAV encoding |
| `app/static/js/stem-spike/chunks.js`, `streaming-export.js` | Chunk planning and rolling overlap-add; incremental full-song WAV Blobs and metrics |
| `app/static/js/modules/stem-import.js` | Four-file validation and manual sequencer handoff; shares limits from `stem-spike/config.js`, but loads no model/runtime |
| `app/static/js/modules/stem-service.js` | Owned separation jobs, raw-region normalization, content/model identity, optional reusable audio cache; CPU/WASM baseline |
| `app/static/js/modules/stem-assets.js` | Separate IndexedDB asset cache; 1 GiB WAV budget, transactional whole-set eviction and clearing |
| `app/static/js/modules/stem-deck-transport.js` | Shared-clock sources, exclusive mode switching and per-stem mix; connected through PlaybackController's existing effects entry |
| `app/static/js/modules/stem-camera-mapping.js` | Pure XY mappings and armed/frozen/loss-recovery controller; no camera/audio-context ownership |
| `app/static/js/modules/camera-stem-panel.js` | Camera Theremin mode UI, deck selection, configuration, stream/session lifecycle and tracking watchdog |
| `app/static/js/modules/deck-stem-preparation.js` | Per-deck preparation/UI, captured-source cancellation and cleanup; shared reverse/cue/slip controls, conditional pitch-processor transforms and file-export locks |
| `app/static/js/modules/stem-preparation.js` | In-app controls, direct decode/insert transaction, original/stems mode, linked placement edits and invalidation |
| `app/static/js/modules/sequencer.js` | Preparation/import hooks, group playback gating, linked move/trim calls and explicit group/project serialization |

The main app can now pass a captured source region to the shared service and receive aligned assets directly, without file juggling. Direct preparation creates an explicit group with a pinned original, four stem placements, exclusive playback mode and linked position/trims. Metadata persists with normal project audio; evicting the optional result cache does not remove project buffers. Same-asset placements reuse stem source IDs/buffers. This does not impose a global project-storage budget.

The old **download WAVs → select files** workflow remains separate: `stem-import.js` creates ordinary independent lanes at zero, not a group. Decks can load single WAVs but still lack synchronized multi-stem transport and stem gain controls.

Preparation/import use `OfflineAudioContext` for normalization/decoding; they do not create a second live mixer context. `Sequencer.destroy()` cancels its preparation service, terminates the owned Worker and closes its cache connection. Loading another project cancels pending insertion; browser rendering/decoding finishes before cancellation can discard it. The separate page still owns its own Worker, audition elements and Blob URLs. Source PCM and Blob storage still grow with song length even though the full-song mutable overlap buffers are one window long.

See the [user guide](docs/guides/STEM_SEPARATION_GUIDE.md) and [technical report](docs/STEM_SEPARATION_SPIKE.md) for the current 10-minute / 256 MiB contract and validation boundaries.

### Main Files

#### **app.js**
Main application integration file for dual-track DJ mode. It remains the primary refactoring target; audio lifecycle ownership is being moved into dedicated modules.

Contains:
- DOM element references
- Application state
- Event listeners
- Track management
- Integration of all modules

#### **simple-player.js**
Deprecated single-track visualizer retained for compatibility. It shares constants and key-detection utilities with the main application.

---

## Runtime Audio Signal Flow

The full Web Audio graph is documented in [AUDIO_GRAPH.md](AUDIO_GRAPH.md), including the generated signal-flow diagram at `docs/assets/browser-jockey-true-signal-flow.png`.

Key runtime routing facts reflected in the diagram:

- `AudioGraphLifecycle` owns the one long-lived application `AudioContext`; `initAudioContext()` creates its summing bus, master analyser/recording taps, track effect nodes, and feature integrations.
- Short-lived decode-only `AudioContext`s close in `finally` blocks. Stem preparation/import instead use decode-only `OfflineAudioContext`s, which have no live device or `close()` lifecycle. Neither path becomes part of the live signal graph.
- `merger` is a plain `GainNode` used as a stereo summing bus, not a `ChannelMergerNode`.
- `connectEffectsChain()` routes track and tab-capture sources through gain → pan → optional timestretch → optional Tone.js pitch shift → EQ → filter → reverb → delay → final mix.
- Microphone, sampler, sequencer, Pattern Deck, and Lo-fi Station can feed the same `merger` bus.
- Master recording and the scope's Master source both tap `limiterNode` after master effects. `scope-signal.js` creates analysis-only stereo branches; `scope.js` owns their selection and lifecycle.
- Auto-tune and vocoder are optional inserts that reconnect source/final-mix nodes through their own dry/wet or band-bank output before returning to `merger`.

---

## Benefits of Modularization

1. **Better Organization** - Related functionality grouped together
2. **Reusability** - Modules can be used in both simple-player.js and app.js
3. **Easier Testing** - Individual modules can be tested independently
4. **Incremental Boundaries** - New ownership boundaries can be extracted from the integration files without rewriting the complete application
5. **Clearer Dependencies** - Import statements show what each module needs
6. **Better Collaboration** - Team members can work on different modules without conflicts

---

## Usage Example

```javascript
// Import what you need
import { formatTime, animateReversePlayback } from './modules/loop-controls.js';
import { detectBPM, detectKey } from './modules/audio-utils.js';
import { createReverb, createDelay } from './modules/audio-effects.js';
import { enableMicrophone, disableMicrophone } from './modules/microphone.js';
import { enableVocoder, updateVocoderMix } from './modules/vocoder.js';
import { enableAutotune, detectPitch } from './modules/autotune.js';

// Use the functions
const bpm = detectBPM(audioBuffer);
const timeString = formatTime(currentTime);
const reverb = createReverb(audioContext);
const micState = await enableMicrophone(audioContext, merger);
```

---

## Future Module Candidates

These features could be extracted into modules next (optional):

1. ✅ **microphone.js** - Microphone input handling (COMPLETED)
2. ✅ **vocoder.js** - Vocoder effect (COMPLETED)
3. ✅ **autotune.js** - Pitch correction (COMPLETED)
4. **deck-controller.js** - Shared Track 1/Track 2 source, playback, effects, and lifecycle ownership
5. **scope.js** - Scope controls, with `scope-renderer.js`, `scope-bloom.js` and `scope-export.js` for drawing and capture
6. **export.js** - Audio export functionality (stems, loops)
7. **ui-controls.js** - UI interaction helpers

---

## Migration Notes

- Modules use ES6 `export` syntax
- Main files must use `<script type="module">` in HTML
- Imports must include `.js` extension
- All paths are relative to the importing file
- Long-lived audio resources must use an `AudioGraphLifecycle` scope or expose an idempotent `destroy()` method
- Decode-only `AudioContext` instances must close in a `finally` block
