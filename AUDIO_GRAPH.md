# Browser Jockey — Audio Graph Reference

**Version:** v3.34.0
**Live-graph notes updated:** 2026-12-13
**Offline stem-workflow notes updated:** 2026-09-19

Live mixer signal processing is client-side via Web Audio. The application owns one shared live `AudioContext`; Tone.js nodes use that context via `Tone.setContext(audioContext)`. External Pattern Deck contexts are bridged separately. Opt-in AI preparation remains outside the live graph, whether invoked in-app or from the standalone page: ONNX/FFT runs in a Worker, while document-side `OfflineAudioContext`s normalize/decode audio.

---

## Top-Level Signal Flow

![Browser Jockey true client-side signal flow](docs/assets/browser-jockey-true-signal-flow.png)

The diagram above was regenerated from a review of the Graphify AST output in `graphify-out/graph.json` (5,411 AST-origin nodes and 5,816 extracted links) plus the concrete Web Audio connection code in `app/static/js/app.js` and the audio modules. The key correction is that `merger` is a `GainNode` summing bus, not a `ChannelMergerNode`; recording and visualization are taps from specific points in the graph.

```
Track 1 ──────────────────────────────────────────────────────────┐
Track 2 ──────────────────────────────────────────────────────────┤
Microphone ────────────────────────────────────────────────────────┤──► merger (GainNode) ──► [Master Chain] ──► outputs
Tab Capture ───────────────────────────────────────────────────────┤
Sampler ───────────────────────────────────────────────────────────┤
Sequencer (optional) ──────────────────────────────────────────────┘
```

---

## Audio graph ownership and lifecycle

`modules/audio-graph-lifecycle.js` is the owner of the shared application `AudioContext` and named resource scopes.

- `application` owns subsystem teardown for playback controllers, sequencer, sidechain, Pattern Deck, Lo-fi Station, transcription worker, theremin, recording loops, and capture streams.
- `microphone` is a replaceable scope. Re-enabling the microphone or switching to tab capture disposes the previous stream, source, gain, analyser, and waveform loop before adopting the replacement.
- `pagehide` disposes all scopes and closes the shared context unless the page is entering the browser back/forward cache.
- The Sequencer initializes its UI without an AudioContext. Its gain graph is created later against the shared context, eliminating the previous leaked temporary context.
- Short-lived decode-only `AudioContext`s close in `finally` blocks, including decode failures. Stem preparation/import instead use `OfflineAudioContext`s, which have no live playback device and no `close()` method.

New audio features must either register long-lived resources in a named scope or expose an idempotent `destroy()` method adopted by the `application` scope. Direct creation of an additional long-lived `AudioContext` is not allowed.

---

## 1. Master Chain

Created in `initAudioContext()` and `initMasterLimiter()` in `app/static/js/app.js`.

`merger` is a plain **GainNode** (not `ChannelMergerNode`), acting as a summing bus.

```
merger (GainNode, gain=1.0)
  │
  ▼
filterMaster (BiquadFilterNode)
  │
  ▼
pannerMaster (custom Panner: GainNode.input → StereoPannerNode → GainNode.output)
  │
  ├──► reverbMaster.convolver (ConvolverNode) ──► reverbMaster.wet (GainNode) ──┐
  │                                                                              ├──► reverbMixMaster (GainNode)
  └──► reverbMaster.dry (GainNode) ────────────────────────────────────────────┘
         │
         ▼
       reverbMixMaster
         │
         ├──► delayMaster.node (DelayNode) ──► delayMaster.wet (GainNode) ──┐
         │                                                                   ├──► finalMixMaster (GainNode)
         └──► delayMaster.dry (GainNode) ─────────────────────────────────┘
                │
                ▼
             finalMixMaster (GainNode)
                │
                ▼
             gainMaster (GainNode)  ◄── master volume slider
                │
                ▼
             limiterNode (DynamicsCompressorNode)
                ├──► masterMeterAnalyser                                     [MASTER VU]
                ├──► live-wav worklet → PCM blocks → file writer             [LIVE WAV]
                ├──► analyser (AnalyserNode, fftSize=512) ──► audioContext.destination  [SPEAKERS]
                ├──► recordingDestination (MediaStreamDestination) ──► MediaRecorder      [RECORDING]
                └──► recordingAnalyser (AnalyserNode, fftSize=2048)                       [RECORDING VIZ]

limiterNode ──► stereo tap ──► splitter ──► L/R analysers (Master scope, no outputs)
```

**Key:** Master scope and recording both capture from `limiterNode` after `gainMaster`. Other scope sources tap deck final mixes, sequencer routing gain or active mic gain without changing routing. Video exports combine the canvas with a clone of the master recording audio track, regardless of the displayed source.

---

## 2. Track 1 / Track 2 Signal Chain

Created in `audio-effects.js → initAudioEffects()`, connected by `connectEffectsChain()`.

```
source1 (MediaElementSource — from <audio> element or mic recording blob)
  │
  ▼
gain1 (GainNode)  ◄── track volume slider
  │
  ▼
panner1 (custom Panner: GainNode.input → StereoPannerNode → GainNode.output)  ◄── pan slider
  │
  ▼
[timestretchNode1]  (AudioWorkletNode — phase vocoder; optional, only when timestretch ≠ 1.0x)
  │
  ▼
pitchShifter1 (Tone.PitchShift, pitch=0 semitones default)  ◄── per-track pitch slider
  │  [if Tone.js unavailable: this node is skipped and panner connects directly to EQ]
  ▼
eqLow1 (BiquadFilterNode, lowshelf)   ◄── EQ low slider
  │
  ▼
eqMid1 (BiquadFilterNode, peaking)    ◄── EQ mid slider
  │
  ▼
eqHigh1 (BiquadFilterNode, highshelf) ◄── EQ high slider
  │
  ▼
filter1 (BiquadFilterNode, lowpass)   ◄── filter cutoff slider
  │
  ├──► reverb1.convolver (ConvolverNode) ──► reverb1.wet (GainNode) ──┐
  │                                                                    ├──► reverbMix1 (GainNode)
  └──► reverb1.dry (GainNode) ───────────────────────────────────────┘
         │
         ▼
       reverbMix1
         │
         ├──► delay1.node (DelayNode) ──► delay1.wet (GainNode) ──┐
         │                                                          ├──► finalMix1 (GainNode)
         └──► delay1.dry (GainNode) ──────────────────────────────┘
                │
                ▼
             finalMix1 (GainNode)
                │
                ▼
             merger  [under normal conditions]
```

Track 2 is identical, with `source2`, `gain2`, `panner2`, ..., `finalMix2`.

**Note:** `finalMix1`/`finalMix2` are the last nodes before `merger`. `syncDeckRoute()` sets their gain to 0 or 1 instead of connecting the deck input directly to the master. Auto-tune intercepts here (see §5).

---

## 3. Microphone Chain

Created in `microphone.js → enableMicrophone()`.

```
getUserMedia stream
  │
  ▼
micSource (MediaStreamSource)
  │
  ▼
micGain (GainNode)  ◄── mic volume slider
  │
  ├──► micAnalyser (AnalyserNode, fftSize=2048)   [mic waveform visualization]
  │
  └──► merger  [when mic is active and not in autotune/vocoder mode]
```

---

## 4. Tab Capture Chain

Initiated by `captureTabAudio()` (`app.js:1717`). The captured stream is routed through the same effect chain as a regular track.

```
getDisplayMedia stream (audio track)
  │
  ▼
tabCaptureSource1/2 (MediaStreamSource)  →  used as source1/source2
  │
  ▼
[same chain as Track 1/2 from gain1/gain2 onward]
```

---

## 5. Auto-Tune Insertion

Auto-tune intercepts **after** the full per-track effects chain (`finalMix1`/`finalMix2`), or after `micGain` for the mic source.

**Before auto-tune:**
```
finalMix1 ──► merger
```

**After auto-tune is enabled on Track 1:**
```
finalMix1.disconnect(merger)

finalMix1
  │
  ├──► autotuneAnalyser (AnalyserNode, fftSize=4096)   [pitch detection — read by correctPitch()]
  │
  ├──► dryGain (GainNode, gain = 1 - strength)
  │      │
  │      └──► merger
  │
  └──► pitchShifter.input.input (native GainNode inside Tone.PitchShift)
         │
         ▼
       [Tone.PitchShift — phase vocoder AudioWorklet]
         │
         ▼
       wetGain (GainNode, gain = strength)
         │
         └──► merger
```

**Pitch correction loop** (`correctPitch()` in `app.js`, runs every 20ms):
```
autotuneAnalyser
  │ getByteFrequencyData()
  ▼
detectPitch()  ──► detected frequency (Hz)
  │
  ▼
findNearestNoteInScale(freq, key, scaleType)  ──► target frequency (Hz)
  │
  ▼
correctPitchToTarget()  ──► pitchShifter.pitch = semitones (clamped ±12)
```

**On disable:** `disableAutotune()` disconnects `dryGain`, `wetGain`, `pitchShifter`, disposes the Tone.js node, and reconnects `finalMix1 → merger` directly.

---

## 6. Vocoder Insertion

Modulator and carrier are independently routed into the vocoder band bank. The vocoder output connects to `merger`.

```
MODULATOR (mic / track1 / track2):
  micGain / gain1 / gain2
    │
    ├──► [per band, 10 bands]:
    │       modulatorFilter (BiquadFilterNode, bandpass, fc = band center)
    │         │
    │         ▼
    │       envelopeFollower (WaveShaper — full-wave rectifier)
    │         │
    │         ▼
    │       smoothingFilter (BiquadFilterNode, lowpass, fc ≈ 15 Hz)  [BUG-003 fix]
    │         │
    │         └──► bandGain.gain (AudioParam on carrier GainNode)  [drives carrier amplitude]

CARRIER (mic / track1 / track2 / oscillator):
    carrierSource
      │
      ├──► [per band, same 10 bands]:
      │       carrierFilter (BiquadFilterNode, bandpass, fc = band center)
      │         │
      │         ▼
      │       bandGain (GainNode, gain modulated by modulator envelope above)
      │         │
      │         └──► vocoderOutput (GainNode summing all bands)
      │
      └──► vocoderOutput
               │
               └──► merger
```

When carrier = `'mix'`, a `mixGainNode` is created to sum multiple carrier sources before the band bank. This node is stored in `vocoderState.mixGainNode` for cleanup on disable.

---

## 7. Sampler Chain

Sampler plays `AudioBufferSourceNode` instances directly into `merger`. No per-note effects chain.

```
AudioBufferSourceNode (one per active key)
  │
  ▼
samplerGainNode (GainNode — ADSR envelope)
  │
  ▼
merger
```

---

## 8. Sequencer Chain

```
sequencerGain (GainNode — exposed by Sequencer module)
  │
  └──► merger  [only when "Route Sequencer to Master" checkbox is checked]
```

---

## Offline AI stem preparation (opt-in; outside the live graph)

```text
Main app: captured deck/sequencer source region
  → stem-service.js normalization + content/model cache lookup
  → dedicated inference Worker on cache miss → aligned WAV assets
  → stem-preparation.js decode/validation → linked sequencer group
  → original OR four stems → existing sequencer output/routing

Alternative: standalone stem-separation.html → WAV downloads
  → manual stem-import.js → four independent lanes at time zero
```

Main-app **Prepare stems** buttons invoke the shared service and insert results directly. The standalone link still opens another tab. Neither path connects an inference Worker to `merger` or runs inference in an AudioWorklet. The generated live signal-flow diagram intentionally omits these offline preparation/cache paths.

Directly prepared stem lanes start at unity gain without independent tempo detection. A group-level gate schedules either the retained original or the four stems; linked position/trim edits and group metadata persist in project storage. Existing clip effects and master controls still apply. Manual WAV imports remain independent lanes. All playback uses the existing sequencer shared-context graph.

Loading one exported WAV into Track 1/2 still uses ordinary deck playback. The guarded deck stem path now connects `aligned BufferSources → manual per-stem GainNodes → camera attenuation GainNodes → stem output → PlaybackController.gainNode → existing deck gain/fader → existing effects/master/recording route`. The media element is paused/muted, and any legacy buffer source is retired before attachment. All stem starts share one clock/offset; original/stems mode schedules only one representation. Camera Stem Control changes only dedicated attenuation parameters with smoothed automation; it never rewires the graph or overwrites manual gains/mute/solo. The original source bypasses camera attenuation. Disarm/loss resets camera factors to unity. No additional live AudioContext is created. Reverse loops and cues/slip/roll/jump use the stem clock. Tempo × stretch sets common source rate; the existing deck pitch processor compensates pitch on the summed signal. Transform controls are locked without that processor; selected-mix track/loop file exports remain locked. Default master/fader and recording connectivity are tested; exhaustive effect-reordering/routing parity and recorded-file fidelity remain pending. See the [workflow guide](docs/guides/STEM_SEPARATION_GUIDE.md) and [remaining integration work](FEATURE_ROADMAP.md#experimental-stem-workstream-paused).

---

## 9. Analysis and visualization

`DeckSpectrum` reads each deck before the crossfader. Neither spectrum feeds speakers or recording. Both use the same audio clock for 30 Hz display ticks and a four-second history of 30–160 Hz energy. The master analyser, by contrast, is inline on the speaker path.

| Analyser | Tapped From | Purpose |
|----------|-------------|---------|
| `DeckSpectrum` (fftSize=4096) | Deck media source and `PlaybackController.gainNode` | Independent 64-band spectra and bass histories |
| `track1MeterAnalyser`, `track2MeterAnalyser` | `finalMix1`, `finalMix2` | Post-effects deck levels |
| `analyser` (fftSize=512) | `limiterNode` | Master visualization, diagnostics and speaker feed |
| `masterMeterAnalyser` | `limiterNode` | Master VU |
| `recordingAnalyser` (fftSize=2048) | `limiterNode` | Recording level meter |
| `ScopeSignal.channels` | Selected stereo source via splitter | Oscilloscope traces and band energy |
| `micAnalyser` (fftSize=2048) | `micGain` | Mic waveform |
| `autotuneAnalyser` (fftSize=4096) | `finalMix1/2` or `micGain` | Pitch detection |

---

## 10. Recording Output

### Live WAV to disk

`limiterNode → AudioWorkletNode → stereo PCM16 blocks → LiveWav → WavWriter`. The worklet's silent output keeps it rendering without doubling the mix. At most 32 blocks of 16,384 frames may await acknowledgement. Stop drains writes, patches the RIFF header and closes the file. This is not crash recovery. The direct **Test speakers** beep bypasses the master and is not part of the WAV.

### Short-clip master recording
```
limiterNode (DynamicsCompressorNode)
  │
  └──► recordingDestination (MediaStreamDestination)
         │
         └──► MediaRecorder  →  records to WebM/OGG blob
```
Captures the **full processed mix** — all tracks, mic, master effects included.

### Mic recording (mic record button)

**Without auto-tune active:**
```
micState.micStream  (raw getUserMedia stream — pre-Web Audio)
  │
  └──► MediaRecorder  →  records to WebM blob
```
Captures the **unprocessed microphone signal**. Web Audio effects are NOT captured.

**With auto-tune active on mic source (fixed 2026-03-07):**
```
autotuneState.dryGain ──┐
                         ├──► autotuneRecordDest (MediaStreamDestination)
autotuneState.wetGain ──┘         │
                                   └──► MediaRecorder  →  records auto-tuned audio
```
A dedicated `MediaStreamDestination` is tapped from the autotune dry+wet gain nodes, capturing exactly the pitch-corrected mic signal without any other tracks. `autotuneRecordDest` is disconnected when recording stops.

---

## 11. Known Audio Graph Issues (from the v3.27.9 QA audit)

| # | Location | Issue |
|---|----------|-------|
| BUG-008 | `AudioBufferManager` | `loopBuffers` and `timestretched` Maps grow unbounded (no LRU eviction) |
| BUG-009 | `vocoder.js` | `mixGainNode` (carrier='mix') was not stored → memory leak on repeated enable/disable (fixed) |
| BUG-010 | `loop-controls.js` | RAF callback ID not stored; cannot force-cancel on mode switch |
| BUG-011 | `microphone.js` | Waveform RAF captures `enabled` primitive, not reference; loop can survive `enabled=false` |

---

## 12. Autotune Diagnostic Notes

**Why auto-tune may produce no audible effect:**

1. **Pitch detection silent** — `autoCorrelate()` (old) used a 0.9 MAD threshold that almost never triggers on music signals. Fixed (2026-03-07): `correctPitch()` now uses `getByteFrequencyData` + `detectPitch()` (frequency-domain peak), which is more reliable across signal types.

2. **Scale snap broken below root** — `getNearestNoteFrequency()` (old) called `Math.round(semitones) % 12` where semitones can be negative. JS `%` preserves sign, so noteInOctave could be e.g. -7 (never matching any interval 0–11). A note at E3 with key=G would snap to G2 instead of E3. Fixed: `correctPitch()` now uses `findNearestNoteInScale()` from the module, which uses `((Math.round(midiNote) % 12) + 12) % 12` (always 0–11).

3. **Wrong interception point** — original `enableAutotune()` used `gain1` as source. `gain1.disconnect(merger)` silently failed because `gain1` connects to `panner1`, not directly to `merger`. The original `finalMix1 → merger` path stayed active at full volume, drowning the autotune signal. Fixed (2026-03-07): source is now `finalMix1`/`finalMix2`, which does directly connect to `merger`.

4. **Tone.js PitchShift context** — if `initAudioEffects()` hasn't run yet when `enableAutotune()` is called (e.g., autotune enabled on mic before any track is loaded), `Tone.setContext(audioContext)` in `autotune.js` must succeed. Confirm with console: look for `"Auto-tune enabled with Tone.PitchShift"` (not the bypass message).
