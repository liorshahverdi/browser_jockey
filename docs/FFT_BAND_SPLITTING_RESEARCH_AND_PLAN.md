# FFT band splitting: architecture review, research, and integration plan

**Status:** Original frequency-band research proposal; the proposed Low/Mid/High feature remains unimplemented. This is a historical review of the revision below, not the current stem-delivery status.
**Reviewed revision:** `568c0f3d` (`restore oscilloscope position after fullscreen`).
**Research date:** 2026-09-17.
**Primary scope:** Tracks 1/2 and the sequencer. Here, “deck” means the main Track 1/2 players; “lane” means a sequencer track.

## Subsequent direction: AI instrument stems

Subsequent work followed a different goal: learned drums/bass/other/vocals separation. The current experimental implementation now supports **direct preparation from sequencer sources/placements**, including sources loaded from the decks, with a shared service/cache, linked stem groups and browser project persistence. The separate static preparation page and manual four-WAV import remain alternatives (up to 10 minutes / 256 MiB). Guarded forward/unity-rate multi-stem deck playback and controls are now connected. Advanced deck transport and export parity remain pending; this still does not implement the Low/Mid/High proposal.

See the [current user guide](guides/STEM_SEPARATION_GUIDE.md), [technical spike and measured evidence](STEM_SEPARATION_SPIKE.md), and [integration roadmap](../FEATURE_ROADMAP.md#experimental-stem-workstream-unreleased). The FFT reconstruction math and routing findings below remain design context; the proposed band controls, modules and delivery phases are **not claims of implemented AI functionality**. Historical source line references apply to the reviewed revision, not necessarily the current branch.

## 1. Recommendation

Build a reusable **spectral band splitter**, initially exposing three independently playable **stereo** bands: Low, Mid, High. Start with offline splitting of decoded audio into aligned sequencer clips, then add live splitting to the decks after stabilizing their routing boundaries.

Use a shared, independently tested FFT/STFT DSP core in a Web Worker for offline processing and an AudioWorklet for live processing. Do not derive playable audio from `AnalyserNode` magnitudes, duplicate the existing timestretcher, or create another long-lived application AudioContext.

Proposed first release:

- Select a deck's decoded file/loop or a sequencer source clip.
- Choose two crossover frequencies; initially 250 Hz and 4 kHz, adjustable.
- Preview and render Low/Mid/High as three aligned stereo clips on separate lanes.
- Give the group linked positioning, band mute/solo/gain, progress/cancel, and project persistence.
- Leave the source unchanged and make original-versus-band playback explicit to prevent double audio.

This is **frequency-band separation**, not vocals/drums/bass stem separation. Instrument stems are a separate product and model-inference decision.

## 2. Review method and confidence

Used the installed Graphify Pi skill workflow. The `graphify` binary was not on PATH, so the Python CLI was invoked through `uvx` without installing a global tool or invoking another agent:

```sh
uvx --from graphifyy graphify extract . --code-only --no-cluster --max-workers 2
uvx --from graphifyy graphify cluster-only . --no-label --no-viz
uvx --from graphifyy graphify export wiki --graph graphify-out/graph.json
uvx --from graphifyy graphify query 'Sequencer PlaybackController connectEffectsChain AudioBufferManager' \
  --graph graphify-out/graph.json --budget 1700
```

The resolved CLI was graphifyy 0.9.63; its command syntax differs from the packaged skill's older examples. Extraction scanned 47 code files and explicitly skipped 185 non-code files. Clustering produced **1,021 nodes, 1,646 edges, 34 communities**. Raw extraction and clustered counts differ; these are the final clustered counts. The report classifies approximately 98% of edges as extracted and 2% as inferred. No import cycles were detected.

Artifacts:

- `graphify-out/wiki/index.md`: entry point and community navigation.
- `graphify-out/GRAPH_REPORT.md`: hubs, weakly connected areas, and freshness.
- `graphify-out/graph.json`: structural graph.

Top hubs: `Sequencer` (100 connections), `LofiStation` (25), `initAudioContext()` and `EffectChain` (21 each), `PatternDeck` and `SidechainCompressor` (20 each). Recording-to-deck loaders bridge recording, buffer management, and playback controllers. `IndexedDBManager` bridges the sequencer's data and persistence concerns.

Useful follow-up questions from the graph: where should the sequencer's playback/persistence boundaries be separated; who owns deck reconnection; and which paths preserve source identity when recordings return to the decks?

**Limitations:** An AST dependency graph is not the runtime Web Audio graph. It under-represents DOM events, connection arguments, dynamic routing, external CDN code, and data mutation. The bounded query was truncated; conclusions below were checked against targeted source reads, not treated as exhaustive query results. Documentation was read separately, especially `AUDIO_GRAPH.md`, `MODULES.md`, `FEATURE_ROADMAP.md`, and `docs/RECOMMENDED_ORDER_OF_WORK.md`. This is an architecture/research review, not a full behavioral audit of every feature.

## 3. Holistic component map

| Area | Ownership / files | Connections and relevance |
|---|---|---|
| Production shell | root `index.html`, `app/static/css/style.css` | Canonical GitHub Pages UI, CDN libraries, module entry point. Flask uses `app/templates/index.html`; UI changes need parity checks. |
| Static release and local server | `scripts/build_static.py`, `scripts/serve_pages.py`, `.github/`, Flask `app/__init__.py` and `app/routes.py` | Production copies HTML/CSS/JS to `dist/`; Flask/Docker are local options, not audio processing servers. New worker/worklet assets must work under `/browser_jockey/`. |
| Application integration | `app/static/js/app.js` | DOM bindings, track state, loading/capture, routing, effects, recording bridges, visualization, feature initialization. Roughly 9.6k lines: avoid adding the DSP here. |
| Audio ownership | `modules/audio-graph-lifecycle.js` | Shared application context, named scopes, resource disposal. New processing nodes/workers must be scoped or expose idempotent `destroy()`. |
| Deck transport | `modules/playback-controller.js`, `audio-buffer-manager.js`, `loop-controls.js` | Media-element forward playback and buffer-source reverse/loop paths converge on the deck gain/effect input. Buffer manager owns original/loop/stretched caches. |
| Deck musical navigation | `hot-cues.js`, `beat-grid.js`, app sync/slip/beat-jump controls | Operate on transport time/BPM. Added spectral latency must not silently invalidate audible cue timing. |
| Deck/master effects | `audio-effects.js`, `effect-chain.js`, app reconnection functions | Fixed pitch/EQ front end and reorderable filter/ADSR/reverb/delay. Multiple graph-building paths currently exist. |
| Optional processing/routing | `autotune.js`, `vocoder.js`, `sidechain.js` | Autotune inserts at final mix; vocoder taps modulator/carrier into a bandpass/envelope bank; sidechain taps one deck and inserts gain on the other. All intersect routing ownership. |
| Live capture | `microphone.js`, app tab-capture handling | Mic feeds master or optional processing; tab audio can act as a deck source. Offline extraction needs a finite decoded recording, not an unbounded live stream. |
| Sequencer | `modules/sequencer.js` | Clip library, arrangement, lane gains, scheduling, clip effects, trim/loop/zoom UI, background renders, recording and project management. Roughly 4.4k lines. |
| Persistence | `modules/indexeddb-manager.js`, sequencer serialization/export/import | AudioBuffer channel PCM plus project metadata. Derived bands need source identity, render recipe, grouping, and reproducible offsets. |
| Recording/export | `modules/recording.js`, app `exportStem()`, sequencer recording | Master MediaRecorder, WAV/MP3 conversion, offline deck export, sequencer recording and load-back to decks. Existing “stem export” means deck export, not source separation. |
| Other sound producers | `sampler.js`, `theremin.js`, `lofi-station.js`, `pattern-deck.js` | Sampler voices, camera-controlled instrument, generative synthesis, Strudel. They share or bridge into the mix bus but are outside the first splitter scope. |
| Analysis/visuals | `audio-utils.js`, `activity-indicators.js`, app Three.js/oscilloscope/meters, `constants.js` | Waveform/BPM/key analysis and UI taps; reusable display concepts, not the reconstruction engine. `simple-player.js` is legacy. |
| Transcription | `transcription.js`, `transcription-worker.js` | Worker-based Whisper inference via external models. A concurrency/CPU competitor, not a music stem-separation implementation. |
| Tests/docs/tooling | `tests/js`, `tests/browser`, Python tests, `app/static/tests`, responsive/diagram scripts, `docs/` | Lifecycle unit tests and deployment smoke coverage exist; FFT reconstruction and measured audio-routing tests must be added. Generated diagrams are supporting documentation, not executable truth. |

### Current main signal relationships

```text
File/media element -----------+
Reverse/loop buffer source ---+--> deck gain/pan
Tab-capture stream -----------+       -> timestretch -> pitch shift -> EQ
                                     -> filter/reverb/delay [or reordered FX]
                                     -> final mix / optional inserts -> mix bus

Sequencer buffer sources -> per-clip filter/ADSR/delay
                         -> lane gain -> outputGain -> routingGain -> mix bus

Mic / sampler / theremin / Lo-fi Station / bridged Pattern Deck -> mix bus

mix bus (GainNode, NOT ChannelMergerNode)
    -> master FX -> master gain -> compressor/limiter -> speakers + recording
    \-> pre-master oscilloscope tap
```

Deck files are added to the sequencer's clip library as decoded buffers (`app.js:3142` onward, `loadAudioFile()`). This is a **data transfer**, not a live connection through the deck's effect chain. Sequencer recordings can be loaded back into either deck. Preserve this distinction in the new UI.

## 4. Source-confirmed integration risks

1. **Deck output ownership is fragmented.** `audio-effects.js:222` builds a fixed chain and creates new `reverbMix`/`finalMix` nodes on each call. `app.js:3270` (`reconnectEffectChain`) builds an alternative tail from EQ to `merger`. Autotune and sidechain expect a stored final-mix node. Merely appending a splitter to one path can leave another path bypassing it. Stable input/output ports are a prerequisite for live integration.
2. **Effect-chain bypass needs correction.** `effect-chain.js:253–254` connects an empty chain to destination input indexes 0 and 1, whereas the application's summing `GainNode` has one input. This is not a stereo-channel selection API. Test the all-effects-disabled path before reuse.
3. **Sequencer audio is independent of deck audio.** `Sequencer.play()` (`sequencer.js:1796`) constructs clip-specific nodes and schedules sources; it does not use `connectEffectsChain()`. A deck insert alone cannot add spectral behavior to sequencer playback.
4. **Rendered-buffer plumbing is incomplete for this use case.** `renderTimestretchedClip()` stores `clip.renderedBuffer`, but the inspected `play()` path chooses `fullBuffer || audioBuffer`. The new renderer needs an explicit asset-resolution contract; setting another cached buffer field is insufficient.
5. **Persistence is selective.** `serializeProject()` (`sequencer.js:4053` vicinity) serializes an explicit set of clip/placement fields; it does not generally persist `clipEffects` or future spectral metadata. `saveProject()` persists `audioBuffer`, not automatically every rendered/full-buffer variant. Round-trip tests are mandatory.
6. **Existing FFT code is not a proven reusable engine.** `timestretch-processor.js` allocates FFT arrays inside frame processing, calculates trigonometry repeatedly, changes synthesis hop size, bypasses with different latency at unity, and uses an approximate overlap scale. Rate-changing production/consumption also needs validation in a fixed-rate live stream. Band splitting needs equal analysis/synthesis hops, original phase, exact normalization, preallocation, and measured latency. Do not copy these assumptions.
7. **Offline export is another graph.** `app.js:8234` (`exportStem`) recreates a subset of effects rather than sharing a complete render specification. A new live band effect would not automatically appear in exports.
8. **Documentation has drift.** `AUDIO_GRAPH.md` omits the compressor/limiter inserted by `initMasterLimiter()` (`app.js:8736`) before both output and recording. Its unbounded-buffer-cache note is stale: `AudioBufferManager` now has five-entry LRU handling. Its blanket single-context description needs a Strudel exception: `pattern-deck.js:387` bridges foreign contexts via MediaStream and patches `AudioNode.prototype.connect`.
9. **Roadmap recipes are not implementation specifications.** F-010 proposes reading an `AnalyserNode` inside an AudioWorklet; the processor instead receives PCM and must calculate its own FFT. Analyser magnitudes have no reconstructable phase, and FFT analysis does not eliminate the need for envelope smoothing. F-014/F-045/auto-slicing can eventually share tested spectral infrastructure, but should not expand this first feature.

Items above are code-inspection findings, not claims that all combinations were reproduced in a browser. Fix only the routing/data contracts needed by the selected phase rather than attempting a complete application rewrite.

## 5. What FFT “splitting into channels” actually means

Three different requests are often conflated:

| Request | Correct mechanism |
|---|---|
| Separate existing left/right channels | Web Audio `ChannelSplitterNode`; no FFT needed [S7]. |
| Separate low/mid/high or arbitrary frequency regions | Crossover filter bank or FFT/STFT analysis + masks + inverse transform. Each band can remain stereo. |
| Separate vocals/drums/bass instruments | Source-separation algorithms/models; frequency ranges overlap heavily. FFT alone cannot identify instruments [S10–S11]. |

A bass guitar has upper harmonics; kick and bass overlap at low frequencies; voice overlaps guitars and keys. Label the feature **Split into frequency bands**, not “AI stems” or “isolate vocals.”

### FFT and STFT

A DFT expresses a block of N samples as complex sinusoidal coefficients. The FFT computes that same transform efficiently, typically O(N log N), rather than the direct O(N²) calculation.

For channel c and analysis frame m:

```text
X[c,m,k] = Σ(n=0..N-1) x[c,mH+n] * wa[n] * exp(-j*2π*k*n/N)
frequency(k) = k * sampleRate / N
```

- `wa` is the analysis window; `H` is the hop between frames.
- Each complex coefficient retains magnitude **and phase**.
- A real-input transform has N/2+1 unique bins, including DC and Nyquist; preserve conjugate symmetry when using a full complex IFFT.
- Repeating on overlapping windows produces the short-time Fourier transform (STFT), a time/frequency representation [S1].

A bin is not an isolated instrument or an infinitely narrow physical filter. Windowing reduces leakage from frame boundaries but spreads energy around frequencies. Bin spacing is not the same as the ability to resolve nearby tones; window duration and shape also matter. Zero-padding interpolates the spectrum rather than creating new resolving power.

### Turning the spectrum into multiple playable outputs

Create a real nonnegative mask `M[b,m,k]` for each band b, then preserve both real and imaginary parts:

```text
Y[b,c,m,k] = M[b,m,k] * X[c,m,k]
frame[b,c,m] = IFFT(Y[b,c,m])
```

Apply a synthesis window and normalized overlap-add:

```text
y[b,c,t] = Σm frame[b,c,m,t-mH] * ws[t-mH]
           / Σm wa[t-mH] * ws[t-mH]
```

With matching analysis/synthesis windows, the denominator is the overlapping sum of window squares. Require nonzero coverage, including padded start/end boundaries [S2–S3]. Account explicitly for whichever inverse-FFT scaling the library uses.

If masks satisfy `Σb M[b,m,k] = 1` at every frame/bin, summing the unmodified band outputs reconstructs the input, up to a known live delay and floating-point error. This holds because masking, inverse transformation, and synthesis are linear. It is **amplitude complementarity**, not `Σ M² = 1`, that is needed for these correlated outputs.

For three bands, choose ordered smooth low-pass masks `L1` and `L2`, with `0 <= L1 <= L2 <= 1`:

```text
Low  = L1
Mid  = L2 - L1
High = 1 - L2
```

Use smooth transition regions, initially raised-cosine ramps. Enforce ordered crossover/transition bounds. Hard bin cuts create long ringing; fast moving masks can create modulation artifacts. Interpolating whole complementary mask sets preserves their unity sum. Band gain/pan/FX changes intentionally break original-signal reconstruction.

**Important qualification:** Unity reconstruction of the sum does not prove that each isolated band has ideal stopband rejection, no pre-ringing, or time-invariant filter behavior. WOLA spectral masking is not automatically equivalent to correctly zero-padded FFT convolution [S2]. Measure band response, hop-dependent artifacts, and transient quality separately. If precise fixed linear-phase crossover responses are required, consider complementary FIR filters with overlap-save/partitioned convolution instead.

### Time/frequency trade-off

| FFT N | Bin spacing at 48 kHz | Window duration at 48 kHz | At 44.1 kHz: spacing / duration |
|---|---:|---:|---:|
| 1024 | 46.88 Hz | 21.33 ms | 43.07 Hz / 23.22 ms |
| 2048 | 23.44 Hz | 42.67 ms | 21.53 Hz / 46.44 ms |
| 4096 | 11.72 Hz | 85.33 ms | 10.77 Hz / 92.88 ms |

Start evaluation with **N=2048, H=512**, periodic Hann analysis/synthesis and exact overlap normalization. Larger windows sharpen frequency selectivity but smear transients and increase buffering. Small windows give coarse bass-region discrimination.

Window duration is **not an asserted exact end-to-end latency**. The chosen causal framing, ring-buffer schedule, render quantum, browser/device latency, and other effects determine that. Measure an impulse, expose integer `latencySamples`, and budget roughly a frame of additional buffering for the initial live design until measured.

## 6. Why not just use existing nodes?

- `AnalyserNode.getFloatFrequencyData()` returns decibel magnitudes, not the complex spectrum [S6]. It is appropriate for a UI spectrum, not band resynthesis. It does not produce separate band audio outputs.
- The existing three EQ filters modify one stream in series. They do not create independent bands.
- The vocoder's parallel bandpass/envelope topology is related, but it transfers a modulator envelope to a carrier. Its bands are not a complementary reconstruction bank.
- `ChannelSplitterNode` separates L/R/etc., not frequencies [S7]. `ChannelMergerNode` interleaves channel layouts; the application's `merger` is instead a stereo summing gain.

### Alternative: low-latency crossover filters

For only three broad live bands, a properly designed **Linkwitz–Riley crossover tree** is cheaper and has no FFT frame-collection delay. Its summed response is all-pass, not a dry-signal identity: phase/group delay still matter. More than two bands needs correct all-pass compensation between paths, not arbitrary cascaded low/high filters [S9]. A plain delay is not sufficient to phase-match an IIR all-pass response to dry audio.

Recommendation: keep a `BandSplitter` interface capable of another backend, but do **not** build two engines in the MVP. FFT is justified here by offline extraction, arbitrary spectral regions, and reuse for later spectral tools. If live cue responsiveness is the overriding priority, make an explicit later decision to add the crossover backend after A/B measurement.

## 7. Proposed module boundaries

Names below are proposed, not existing files:

```text
app/static/js/dsp/fft-kernel.js                  FFT adapter + precomputed tables
app/static/js/dsp/stft-band-splitter.js          windows, masks, OLA, state/reset/flush
app/static/js/modules/spectral-renderer.js      cancellable render jobs and asset IDs
app/static/js/modules/spectral-render-worker.js offline PCM processing
app/static/js/modules/spectral-band-rack.js     live graph ownership and controls
app/static/js/spectral-band-processor.js        AudioWorklet wrapper
app/static/js/modules/deck-audio-graph.js        stable deck ports/routing adapter
```

The DSP core must have no DOM, Tone.js, AudioContext, or browser-global dependency. Select a pinned FFT implementation after checking accuracy, license, allocation behavior, and benchmark results. Start with a tested allocation-free JavaScript kernel; WASM is an optimization option, not a prerequisite or assumed speed guarantee.

### Offline engine

- Decode with existing supported application paths. Send copied/chunked channel PCM to a dedicated Worker using transferables; never detach memory still needed by playback.
- Use identical masks/timing on L/R while transforming channels independently. Preserve mono as mono in stored assets; explicitly define mono-to-stereo live upmix. Reject or intentionally downmix unsupported >2-channel files with visible policy.
- Pad boundaries, preserve context around selected regions, carry overlap across worker chunks, flush once at job end, and crop all outputs identically.
- Do not restart STFT at every chunk. Do not silently discard transients at selection boundaries.
- Return aligned PCM plus sample rate, original frame count, offsets, configuration hash and DSP version. Convert to AudioBuffers on the owning side.
- Use job IDs and source revision tokens. Drop stale results after source replacement; support bounded concurrency, cancellation, and explicit failure state.

### Live engine

One stereo input and three stereo output ports:

```js
new AudioWorkletNode(context, 'spectral-band-splitter', {
  numberOfInputs: 1,
  numberOfOutputs: 3,
  outputChannelCount: [2, 2, 2],
  channelCount: 2,
  channelCountMode: 'explicit',
  channelInterpretation: 'speakers',
  processorOptions: { fftSize: 2048, hopSize: 512 }
});
// connect(bandGain, bandOutputIndex, 0); not destination input 1 for stereo
```

These are three stereo buses, not three mono channels [S4–S5]. Compute one forward FFT per input channel/frame, then one inverse FFT per band/channel. Share analysis across all bands. Preallocate rings, FFT work arrays, windows and masks; no per-hop allocation/logging, blocking, fetching, or awaited work in `process()`.

Use actual callback array lengths rather than assuming 128 samples [S4]. A 128-frame block at 48 kHz gives about **2.67 ms for the entire audio graph**, not for each splitter. Larger FFT buffers do not enlarge that callback budget [S8]. Benchmark burst cost when FFT frames become ready, not just average CPU.

`AudioParam`/native gain automation handles band gain ramps. Timestamp configuration changes in sample time; report low-rate meter summaries, not raw PCM every render quantum. Handle missing input, tails, reset/seek, suspend/resume, and `processorerror`. Use a warmed, latency-matched bypass for failure/reconfiguration; visibly report degradation rather than silently dropping to a different algorithm.

Do not require SharedArrayBuffer. It needs secure cross-origin isolation [S12], which is not established by this repo's Pages/CDN deployment. Transferable Worker jobs plus an in-worklet live kernel avoid that new deployment constraint. HTTPS/localhost is required for AudioWorklet [S5].

## 8. Integration into Tracks 1 and 2

First establish one owned deck graph with stable ports; all source kinds and effect-reordering paths must use it. Preserve current fader/crossfader semantics and existing feature tap meanings.

Proposed insert order:

```text
media / reverse / loop / tab source
  -> existing deck gain + pan
  -> existing timestretch + pitch
  -> existing EQ
  -> [spectral band rack]
       Low  -> band gain/mute/solo --+
       Mid  -> band gain/mute/solo --+-> rack sum
       High -> band gain/mute/solo --+
  -> stable post-rack configurable FX input
  -> stable deck FX output -> optional autotune -> sidechain gain
  -> stable deck output -> master mix bus
```

- Place the rack after pitch/EQ so crossover frequencies describe the signal listeners hear at the insert. Keep it outside the draggable effect list initially.
- Route both media-element and buffer-source paths through the same input. Rebuilding the FX tail must never bypass the rack or create a second master path.
- Define tap points explicitly: retain existing pre-rack sidechain/vocoder trigger semantics for compatibility; add band-trigger sidechain only later. Resolve autotune/ducking composition through the deck owner, rather than letting each module independently disconnect from `merger`.
- All bands share one delay. Any parallel dry signal requires the identical delay. Use constant-sum crossfades for identical correlated dry/reconstructed audio; equal-power crossfading can create a gain bump.
- Keep live FFT configuration fixed while running initially. Changing FFT size/backend requires stopped transport or a coordinated warm-up/crossfade with recalculated compensation.
- Before live release, align both decks when one rack is bypassed; otherwise two beatmatched tracks become audibly offset. Scope this to known spectral delay, not an unsupported claim of complete compensation for every existing Tone/Strudel path.
- Own nodes, port handlers, and outgoing connections in per-deck scopes. Disable/reload/pagehide must not leak nodes or leave delayed old audio.

UI: a collapsible **Frequency Bands** panel on each deck, two crossover controls, Low/Mid/High meters and gain/mute/solo, bypass, displayed latency, and **Render bands to sequencer**. Start without per-band pitch/reverb/delay; those substantially expand CPU, alignment, tails, and export semantics.

**Two distinct render commands:** initial “Render source bands” splits decoded source/loop PCM before deck effects. A later “Render processed deck bands” must use the same render specification as the live graph. Never label the first as an exact capture of the latter.

## 9. Integration into the sequencer

### First release: materialized band clips

1. Choose a source/region from a deck or existing clip.
2. Split offline in the Worker.
3. Register three immutable derived audio assets sharing a group/source ID and exact frame count.
4. Create three lanes, place their clips at the same bar/sample origin, and preserve source-relative trim metadata without double-applying it.
5. Give the group linked move/trim/duplicate/delete operations with explicit unlink. A materialized cropped asset begins at offset zero; retain original-region offsets only as provenance.
6. Use existing lane volume/mute/solo. Do not independently normalize bands: that would destroy unity recombination. Make defaults neutral for A/B tests; current lane default volume is 0.8 and clip ADSR can also change the signal.
7. Offer original/group A/B or mute the replaced original arrangement placement, not the source library asset. Warn if a source deck and its arranged derivatives are both playing.

This avoids one worklet per overlapping clip and uses the existing arrangement model. Broad per-band effects can then be applied with current clip tools, with an explicit warning that recombination is no longer neutral.

### Required scheduler and asset contract

Introduce a tested `resolvePlaybackAsset(clip)` or equivalent before inserting derived buffers. A resolved asset needs buffer, sample rate, source offset, playable duration, processing recipe, and ownership—not a collection of ambiguously preferred `audioBuffer/fullBuffer/renderedBuffer` fields.

Schedule all band sources against **one captured future AudioContext start time**; `play()` currently schedules against the immediate `currentTime`. Derive group times once, not from separate UI timers. Test playbackRate/pitch duration, source trims, loop ranges, pause/seek, and short clips. Current real-time clip pitch changes playback rate; changing band pitches independently intentionally destroys alignment.

Rendering common stretch/pitch transforms before splitting is the simplest way to keep an aligned group. If the recipe is applied after splitting, it must use shared timing and deterministic settings, and its reconstruction limits must be documented. Do not assume separately processed nonlinear/time-varying bands sum to a processed original.

A later live sequencer rack belongs on a **lane/sub-bus**, not on every clip by default. Compensate unsplit lanes and schedule pre-roll for split lanes before claiming sample-accurate live editing. Keep this out of the initial materialized-clip release.

### Persistence and caching

Version project metadata and migrate existing projects without spectral fields. Proposed derived-asset metadata:

```text
sourceAssetId + sourceRevision/hash
regionStartFrame + regionFrameCount
sampleRate + channelCount
splitGroupId + bandIndex + bandLabel
fftSize + hopSize + windowId
crossoverHz + transitionWidths + maskVersion + dspVersion
renderRecipeHash + outputFrameCount + alignmentOffsetFrames
```

Persist originals and recipes; allow rendered-band PCM as a cache. Exported projects must either include all referenced PCM or include source PCM plus everything required to regenerate it. Current metadata-only JSON export cannot be assumed to be a portable audio bundle. Save/load must also round-trip group state, clip effects used by this feature, and placements.

Use byte-budgeted LRU eviction, not only entry counts. Pin playing assets, deduplicate source buffers, query storage quota, and handle write failures. At 48 kHz, a three-minute stereo Float32 source is about **69.1 MB**; three materialized bands are **207.4 MB**, or **276.5 MB** including the source, before temporary copies and other caches. Prefer selected regions, bounded jobs, and explicit long-file limits.

## 10. Recording, export, and compatibility

- Master recording should hear the normal final master path, including the rack, optional inserts and limiter. Never connect each band separately to both master and recorder.
- Sequencer recording taps its output independently of the master routing checkbox; keep that separation intact.
- Export separate stereo WAV files with identical frame count/sample rate/origin plus a small manifest. Do not promise cross-file alignment from independent MediaRecorder encodes with format-dependent padding.
- Document pre/post effects and tail policy. Band-only renders have identical crop/flush rules; processed exports may extend every band to a common maximum tail length.
- Refactor live/offline effect setup toward a shared render description before claiming processed deck export parity.
- Use `new URL(..., import.meta.url)` for Worker/worklet/kernel assets. Current build copies the JS tree. If WASM lives outside it, explicitly extend the build and artifact tests.
- Update root production HTML and local Flask template deliberately. Test actual audio graph behavior in Chromium, Firefox, and Safari/WebKit; API support alone does not prove acceptable CPU or source scheduling.
- Maintain playback when offline rendering fails; no destructive replacement until the complete band group is ready.

## 11. Phased delivery and acceptance gates

| Phase | Work | Required exit evidence |
|---|---|---|
| 0 — Contracts | Pin band-vs-stem terminology; define source/processed semantics; inventory graph ports; baseline tests; fix empty FX bypass; define derived asset schema and latency policy. | Tests of source-path convergence, one audible output path, stable output ownership, and old-project loading. Live deck graph work can proceed independently of the offline math spike. |
| 1 — DSP spike | Pure FFT/STFT kernel, smooth complementary masks, normalization, padding/reset/flush, stereo tests. Compare candidate kernels and inspect isolated bands. | Neutral sum null test; no missing boundary samples; crossover response and impulse results; pinned dependency/license decision. |
| 2 — Offline MVP | Worker render jobs, cancellation/progress, deck/clip region input, aligned materialized bands, grouped lanes, persistence and separate WAV export. | Real browser source → split → arrange → save/reload → export round trip with sample-aligned outputs; graceful quota/cancel/failure handling. |
| 3 — Live decks | Owned deck graph and rack, Track 1/2 UI, latency-matched bypass, source switching, FX reorder/autotune/sidechain integration. | Measured latency, no doubled dry path, no clipping gain jump, repeated-toggle teardown, both-deck load benchmark. |
| 4 — Advanced workflows | Optional lane racks, selective band FX, automation, band-driven sidechain, shared spectral visualization. | Only after CPU/latency/persistence/export parity gates pass. HPSS or neural stems require a separate proposal. |

**Best next implementation task:** Phase 1's isolated DSP harness plus Phase 0's source/asset contract. Then deliver the offline three-band sequencer workflow. Do not begin by adding more global graph wiring to `app.js`.

### Proposed quantitative tests (targets, not accomplished browser results)

- Neutral-sum relative RMS error **below −100 dB** with no effects, after removing measured delay; test boundaries as well as interior.
- Silence, DC, Nyquist, off-bin tones, crossover tones, sweeps, impulses at start/middle/end, stereo uncorrelated noise, and arbitrary lengths/chunk boundaries at 44.1/48 kHz; add 96 kHz performance tests if supported.
- No L/R crossfeed beyond numeric tolerance; equal band delay; explicit mono and unsupported-layout behavior.
- All-band unity, muted band, solo band, invalid/overlapping crossover ranges, rapid control changes, loop/seek/reset and tail flush.
- Compare Worker and AudioWorklet output for the same recipe after alignment; test variable callback block sizes in the standalone processor harness.
- Measure isolated-band leakage and ringing; a successful sum null test alone is insufficient.
- Route tests for file, reverse, loop, tab input, all-effects-disabled, effect reorder, autotune, both sidechain directions, repeated enable/disable, and recording taps.
- Stress two stereo decks plus representative overlapping sequencer clips and visuals. Suggested release target: p99 render work below 50% of the quantum on agreed reference devices, with no observed deadline misses during a 10-minute soak. Report device/browser/sample rate and worst-case hop burst; do not infer browser real-time safety from a Node benchmark.
- Validate native audio behavior in addition to mocked lifecycle tests. Preserve existing `npm test`, static build checks, and Pages-subpath Playwright gates.

## 12. Evidence gathered in this review

- Graphify graph/report/wiki generated from the reviewed revision; no LLM semantic extraction or delegated review was used.
- `npm test` passed: Python backend/static tests and six Node lifecycle tests. Browser E2E and listening/performance tests were **not** run for this planning task.
- A disposable NumPy numerical experiment used N=2048/H=512, periodic Hann analysis/synthesis, normalized overlap-add, smooth masks around 250 Hz/4 kHz, Float32 accumulators, full boundary padding, and deterministic seed 7.
- For stereo noise, first/middle/last impulses, and distinct-channel tones at both 44.1/48 kHz, neutral band sums had peak absolute error at most **8.94e−8** and relative RMS error between **−141.8 and −146.6 dB**. Masks summed to one in the tested arrays.
- This is a mathematical feasibility check only. NumPy FFT precision/runtime and offline padding differ from a browser implementation; no production processor, browser latency, CPU budget, isolated-band perceptual quality, or source-separation quality was validated by it.

## 13. Research sources

Sources were opened and read, not cited solely from search snippets. Recommendations above are the application-specific synthesis; sources do not certify this codebase.

- **[S1] Julius O. Smith — The DFT Filter Bank:** FFT/filter-bank interpretation, overlapping analysis bands, reconstruction. https://www.dsprelated.com/freebooks/sasp/DFT_Filter_Bank.html
- **[S2] Julius O. Smith — Weighted Overlap Add:** analysis/synthesis windows, perfect-reconstruction conditions, and why WOLA is not interchangeable with FFT convolution. https://www.dsprelated.com/freebooks/sasp/Weighted_Overlap_Add.html
- **[S3] SciPy STFT documentation:** explicit overlap-add denominator, NOLA and boundary coverage. Mathematical reference, not a proposed Python runtime dependency. https://docs.scipy.org/doc/scipy/reference/generated/scipy.signal.stft.html
- **[S4] MDN — AudioWorkletProcessor.process:** callback data layout, variable-block-size precautions, lifetime/tail behavior and processor errors. https://developer.mozilla.org/en-US/docs/Web/API/AudioWorkletProcessor/process
- **[S5] MDN — AudioWorkletNode constructor:** multiple output ports, per-port channel counts, secure-context requirement. https://developer.mozilla.org/en-US/docs/Web/API/AudioWorkletNode/AudioWorkletNode
- **[S6] MDN — getFloatFrequencyData:** decibel frequency magnitudes and visualization use. https://developer.mozilla.org/en-US/docs/Web/API/AnalyserNode/getFloatFrequencyData
- **[S7] MDN — ChannelSplitterNode:** existing spatial-channel separation, not frequency-band filtering. https://developer.mozilla.org/en-US/docs/Web/API/ChannelSplitterNode
- **[S8] Chrome Developers — Audio Worklet Design Pattern:** ring buffers, allocation pressure, render deadlines, WASM trade-offs. Older engineering article; current MDN/security guidance takes precedence for evolving API details. https://developer.chrome.com/blog/audio-worklet-design-pattern/
- **[S9] MathWorks — Multiband Dynamic Range Compression:** Linkwitz–Riley crossover trees, all-pass compensation and summed response. https://www.mathworks.com/help/audio/ug/multiband-dynamic-range-compression.html
- **[S10] MathWorks — Time-Frequency Masking for HPSS:** median filtering along time for harmonic content and frequency for percussive content, soft masks and residual components. HPSS is not reliable named-instrument isolation. https://www.mathworks.com/help/audio/ug/time-frequency-masking-for-harmonic-percussive-source-separation.html
- **[S11] Demucs original repository:** learned waveform/spectrogram models for vocals/drums/bass/other. An example of the separate problem, not a recommended new dependency; the repository states it is no longer maintained. https://github.com/facebookresearch/demucs
- **[S12] MDN — SharedArrayBuffer:** secure-context and cross-origin-isolation requirements. https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/SharedArrayBuffer
