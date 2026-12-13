# Browser-local stem separation spike

Branch: `spike/browser-local-stem-separation`

**Integration status (v3.34.0): direct sequencer integration and experimental shared-clock deck controls implemented; paused and hidden unless `?stems=1`.** Main-app source/placement buttons now invoke a shared service and insert linked stem groups directly, without manual WAV handoff. Loaded deck audio is available through the sequencer source list. Group mode/position/trims and audio persist in browser projects; separated-audio caching is optional and bounded. The standalone preparation page and manual importer remain alternatives. Both decks now prepare and play aligned stems through PlaybackController's existing effects entry. Advanced control wiring now targets the stem clock; transforms require the existing pitch processor. File exports remain locked, with musical transform quality and broader parity still pending.

Start with the [user guide](guides/STEM_SEPARATION_GUIDE.md) for the current workflow. The historical standalone evidence below is not proof of long-song in-app project persistence or a public deployment.

## Result

**A static, non-cross-origin-isolated page can run this AI separator in a browser Worker.** The actual Chromium test downloaded the pinned model and ONNX runtime, performed real single-threaded WASM inference, reconstructed four stems, and compared the WAV results with native ONNX output. No inference server, audio upload, COOP/COEP headers, or SharedArrayBuffer was used.

The initial one-window proof now also supports **full songs up to 10 minutes / 256 MiB**, using one model session and sequential overlapping windows. Four downloaded stems can be imported together into the sequencer. This is still experimental, not live separation or a guarantee of isolation quality. It has not been deployed to the public Pages site. Local tests use `/browser_jockey/`, matching its URL layout and absence of isolation headers.

## Try it

```sh
git switch spike/browser-local-stem-separation
npm install
python3 scripts/serve_pages.py
```

Open:

```text
http://127.0.0.1:4173/browser_jockey/stem-separation.html
```

1. Choose a mono/stereo audio file no larger than 256 MiB / 10 minutes. Longer songs still need a different processing path; this is not an unlimited-length implementation.
2. Choose **Preview** (7.8 seconds at the selected start) or **Full song** (start ignored). The model evaluates fixed 7.8-second windows; full-song processing uses 25% overlap, normalized triangular blending and an end-anchored final window. Short inputs are zero-padded then cropped to their exact decoded frame count.
3. Leave **CPU / single-thread WASM** selected for the tested path. WebGPU is optional/experimental, requires a Worker-accessible adapter, and allows per-operator CPU fallback. Its actual acceleration has **not** been validated here.
4. Approve the model download and click **Separate preview**. Keep the tab open and do not run during live performance.
5. Audition the original and each stem; download aligned stereo 44.1 kHz Float32 WAV files and diagnostics JSON. No independent stem normalization is applied.
6. Download drums, bass, other and vocals (not Original), keeping their filenames. In the main app's **Sequencer → Import four aligned stems**, select all four from the same run. They become four new lanes at time zero with unity lane gain and no independent BPM detection. Existing clips are preserved. Save the project to persist their audio and placements. The lane controls remain independent, not a linked editing group.
7. Individual WAVs can also be loaded through the existing Track 1/2 file pickers. The separate guarded deck controls now prepare and mix all four stems without changing the downstream deck route; file export remains restricted and musical transform quality remains unverified.

The UI explicitly discloses the **165.6 MB** model download, runtime downloads, potential **>2 GB RAM** use for full songs and processing time. The first capability probe loads local Worker modules only. No model/runtime is fetched before an explicit run. Ordinary third-party downloads expose network metadata to their hosts; audio is not sent to them.

CacheStorage may retain the verified original model if selected and quota permits. Invalid cache entries are discarded; unavailable/full cache falls back to an uncached run. The delete button clears this spike's named CacheStorage, not all browser HTTP caches. Model caching persistence across browser restarts is not guaranteed.

## Model and runtime

- Model: [StemSplitio/htdemucs-onnx](https://huggingface.co/StemSplitio/htdemucs-onnx), four-stem single-model HT-Demucs (drums, bass, other, vocals).
- Revision: `d54ed9eb60e258ea82131c6ee14578628816456a`.
- File: `htdemucs_fp16weights.onnx`, 165,612,636 bytes.
- SHA-256: `d05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a`.
- The publisher declares MIT licensing matching original HT-Demucs; this is not an independent audit of training-data rights. See `app/static/stem-spike-NOTICES.txt` for attribution.
- Runtime: ONNX Runtime Web **1.30.0**, version-pinned jsDelivr assets.
- No model weights/runtime binaries are committed or included in `dist/`; no new npm runtime dependency or backend was added.

### Why the published export did not work unchanged

Do not equate a model card's browser claim with tested compatibility:

1. The first actual run failed at session creation:
   `Could not find an implementation for ConstantOfShape(9) node ... /real_istft/ConstantOfShape`.
   Native ONNX inspection found Float64 inverse-STFT normalization constants.
2. A narrow conversion of 342 constants to Float32 passed native parity (maximum absolute difference about `1.49e-8` on the synthetic fixture) and enabled session creation, but **browser execution then failed with `std::bad_alloc`**. Enabling/disabling memory arena/pattern options did not resolve it. That conversion experiment is not the shipped path.
3. The shipped path extracts the ancestors of the model's learned waveform and spectral outputs and performs inverse STFT in ordinary JavaScript in the Worker. This removes the large unrolled reconstruction graph from WASM. The causal source of the failed allocation was not profiled further; successful extraction is evidence that removing that graph avoids the observed failure, not a universal memory guarantee.

`model-compat.js` is a restricted protobuf reader/graph extractor, **not a general ONNX transformer**. It runs only after verification of the exact source SHA-256. It preserves retained node/initializer bytes, rejects unexpected source/core counts, and replaces the graph outputs with fixed-shape value information:

```text
Original model: 24,917 nodes
Extracted core: 3,724 nodes; 118,416,134 bytes
Input: mix float32 [1, 2, 343980]
Outputs:
  /Add_4_output_0       float32 [1, 4, 2, 343980]
  /Reshape_8_output_0   float32 [1, 4, 2, 2, 2048, 336]
Core SHA-256: 1dabd8d94bcda5cd6caa0a4ceb8e9a7c11745d82b2023f0f6d673d9af1e501aa
```

`synthesis.js` performs a normalized inverse FFT with a periodic Hann window, 4096-point FFT, 1024 hop, zero Nyquist bin, two zero frames at each end, 2048 center trim plus 1536 model trim, then adds the waveform branch. Both channels/stems use identical offsets. Original exported Fourier kernels include half-precision constants; the JS FFT is therefore not bit-identical. Numerical comparison is mandatory when this boundary changes.

## Direct in-app service and group boundary

- `modules/stem-service.js` owns one job at a time, normalizes a captured raw source region with a document-side OfflineAudioContext, hashes normalized PCM, and reuses the existing full-song Worker. It checks cancellation after noninterruptible render/hash/cache operations. The main-app baseline is CPU/WASM; no live context is created.
- `modules/stem-assets.js` uses a separate IndexedDB database for optional complete WAV sets. Keys include PCM/model hashes and pipeline version. The 1 GiB WAV budget uses transactional oldest-used eviction; failed cache writes leave inference output usable. Project saves are independent of cache eviction and are not subject to this cache budget.
- `modules/stem-preparation.js` handles consent/status, source identity/lifecycle checks, decoding before insertion, rollback, pinned originals, direct groups and linked move/trim updates. Canonical metadata includes model/revision, source hash, pipeline, sample rate, frames, channel count and alignment.
- `modules/sequencer.js` explicitly serializes/restores groups and asset metadata, gates original versus stem scheduling, cancels preparation on project replacement/destruction, and restores stored AudioBuffers with an offline context even before a live context is opened. Same-asset placements share decoded stem sources; original snapshots remain independently pinned.

Browser tests cover cache reuse across Track 1/2 sources, bounded eviction/clear, cancellation and target deletion, source capture during deck replacement, identical stem scheduling, exclusive modes, actual linked mouse edits and project reload. Inference doubles are labeled. A separate opt-in **real-model main-app test** passed on a four-second synthetic source; the retained run took about 31 seconds from preparation start through group metadata export, with no non-GET requests observed. See [`evidence/stem-in-app-browser.json`](evidence/stem-in-app-browser.json) for model/source identity and four complete 176,400-frame stems. This does not establish perceptual quality or repeat the earlier 7:02 song through the new direct/save path.

## Files and boundaries

```text
stem-separation.html                         isolated page; no main-app import
app/static/css/stem-spike.css                 isolated styling
app/static/js/stem-spike/
  config.js                                  pinned model/runtime contract
  page.js                                    decode, consent, UI, audition/download
  job.js                                     one Worker/run, timeout/cancel/stale-ID guard
  separation-worker.js                       runtime load, inference, reconstruction
  model-loader.js                            bounded download, checksum, optional cache
  model-compat.js                            restricted ONNX core extraction
  synthesis.js                               inverse FFT + hybrid branch sum
  audio.js                                   planar input, crop/validation, WAV/metrics
  chunks.js                                  source validation, window plan, preview/reference overlap-add
  streaming-export.js                        rolling full-song overlap-add, incremental WAV Blobs and metrics
app/static/js/modules/stem-import.js          validated four-file sequencer handoff
scripts/validate_stem_spike_model.py           opt-in native vs JS-boundary validation
```

The main application's audio routing remains unchanged. The sequencer now has an explicit four-stem file import, and the static main page links to the preparation page. The import decodes/validates all four files before adding clips, uses OfflineAudioContext rather than opening a playback device, and refuses changes during sequencer playback/recording. It checks names, sizes, stereo layout and equal decoded frame counts; it cannot prove four same-length files came from the same run, so the user must select them together. This separate page uses an OfflineAudioContext solely for decoding/resampling and native audio elements for auditioning. One session is reused for all windows, tensors are disposed between windows, silent windows remain silent, and full-song WAV encoding stays off the UI thread. Full-song output now uses a rolling overlap buffer (343,980 frames, about 11.8 MiB for eight PCM channels plus weights), not song-length stem arrays. Finished prefixes are encoded into small immutable WAV Blob parts; final Blob composition and Worker handoff avoid allocating/copying whole-song WAV ArrayBuffers. **This does not make total memory constant:** decoded source PCM, browser-managed Blob storage, runtime allocations and subsequent sequencer imports still grow or consume substantial memory. Blob backing may be memory- or disk-based depending on the browser. Close the preparation page after downloading long stems to release its output URLs before importing them elsewhere. Progress reports chunk counts; the watchdog allows eight minutes without progress, rather than imposing an eight-minute total-song limit. Cancel terminates inference's Worker and discards the partial result. A browser decode cannot be interrupted, so the UI waits for that decode to finish and discards it rather than allowing concurrent decodes. Page exit terminates work and revokes output URLs.

`build_static.py` explicitly includes the extra page/notice and its normal CSS/JS trees. All local module/Worker URLs are module-relative. No changes to the deployment workflow were made. A branch does **not** automatically create a GitHub Pages preview, and the current workflow's manual dispatch can deploy a selected branch: do not dispatch deployment just to test the spike.

## Verification

Normal, no-large-download gates:

```sh
npm test
npm run test:e2e
npm audit --audit-level=high
python3 -m compileall -q app config.py run.py scripts tests
find app/static/js tests/js tests/browser -name '*.js' -print0 | xargs -0 -n1 node --check
git diff --check
```

Current normal gates: Python/backend/static tests passed; **28 Node tests passed; 7 browser tests passed**, and two opt-in browser tests (real inference and large local-file import) are skipped by default. These include overlap-add identity through irregular boundaries, file validation/rollback, aligned sequencer lanes and exported placement metadata. Audit reported zero vulnerabilities. The browser UI test with stubbed results is labeled explicitly and is not inference evidence.

### Real browser smoke

```sh
STEM_SPIKE_REAL=1 npx playwright test tests/browser/stem-spike.spec.js -g 'real model'
```

This opts into downloading the real 166 MB model, using substantial memory, and waiting up to eight minutes without worker progress. It tests a generated one-second stereo tone, zero-padded to the fixed model window. It checks nonzero/finite stems and observes no non-GET requests. It writes `test-results/.../real-inference.json` and attaches diagnostics. Audio uploads are absent from the implementation; the request assertion is additional test evidence, not a general network-security audit.

For multi-window execution, use a generated 16-second signal or an explicitly supplied local song:

```sh
STEM_SPIKE_REAL=1 STEM_SPIKE_MODE=full \
  npx playwright test tests/browser/stem-spike.spec.js -g 'real model'

STEM_SPIKE_REAL=1 STEM_SPIKE_MODE=full STEM_SPIKE_AUDIO=/absolute/path/to/song.wav \
  npx playwright test tests/browser/stem-spike.spec.js -g 'real model'
```

Full-song tests permit up to an hour and verify all five WAVs (original plus stems) have exactly the reported frame count, stereo layout and 44.1 kHz sample rate. Audio stays local; only diagnostic metadata is saved as test evidence by default. To retain the four actual WAV downloads locally, explicitly set `STEM_SPIKE_EXPORT_DIR=/tmp/stem-listening-output` (use a fresh directory; existing matching filenames are overwritten). Never use a tracked repository directory for user audio.

**Fresh builds only:** Restart your own static preview server after code updates; refreshing a tab does not rebuild its copied assets. Playwright no longer reuses an existing server, because the server serves a copied build that can become stale. If port 4173 is occupied, prefix commands with `PAGES_TEST_PORT=4176`. Each server uses its own `.ci-site/<port>/` build directory. Do not stop another session's server just to run tests.

### Native-boundary and end-to-end parity

First obtain the exact pinned original file (do not add it to git):

```sh
curl --fail --location \
  'https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/d54ed9eb60e258ea82131c6ee14578628816456a/htdemucs_fp16weights.onnx' \
  -o /tmp/browser-jockey-htdemucs.onnx

uv run --no-project --with onnx --with onnxruntime python \
  scripts/validate_stem_spike_model.py /tmp/browser-jockey-htdemucs.onnx

STEM_SPIKE_REAL=1 \
STEM_SPIKE_REFERENCE=/tmp/stem-spike-validation/preview-reference.f32 \
  npx playwright test tests/browser/stem-spike.spec.js -g 'real model'
```

The script verifies original/core checksums, checks the extracted ONNX graph, compares original native inference with the extracted graph + JS reconstruction, and produces a Float32 reference for browser comparison. Both parity checks fail above `1e-3` maximum absolute sample error. They are synthetic numerical tests, not musical-quality thresholds.

### Observed real run, 2026-09-17

Apple M2, Playwright Headless Chromium 149, single-threaded WASM, `crossOriginIsolated=false`, no WebGPU adapter exposed in this test, model cache disabled:

| Measurement | Observed |
|---|---:|
| Session construction | 1.36 s |
| Neural inference, one 7.8 s model window | 12.93 s |
| JS reconstruction | 0.48 s |
| Total worker time, including runtime/model download and preparation | 24.34 s |
| Inference real-time factor | 1.66 (slower than real time) |
| Original native model vs native core + JS reconstruction: max absolute error | 2.90e-5 |
| Full browser WAV vs original native preview: max absolute error | 1.68e-4 |
| Full browser WAV vs native preview: relative RMS error | −76.86 dB |

These are individual measurements, not device guarantees. The source was one second of tones padded to 7.8 seconds; there were no real vocals/drums/bass to evaluate. All four predicted outputs were nonzero, but that is **not** evidence of successful named-instrument isolation. Detailed snapshots are in `docs/evidence/stem-spike-browser.json` and `docs/evidence/stem-spike-native-parity.json`.

### Full-song validation, 2026-09-17

The opt-in test also processed the entire local `hadag_nahash.wav` (204.65898 seconds), without uploading audio:

- 35 sequential windows, 25% overlap, one shared inference session.
- All five WAVs (original plus four stems) decoded to exactly **9,025,461 stereo frames at 44.1 kHz**.
- All four predicted stems were non-silent and finite.
- Neural inference: **737.88 seconds**; JS reconstruction: **11.40 seconds**; total page time: **767.28 seconds (~12 min 47 sec)**.
- Single-thread WASM, no cross-origin isolation, no WebGPU, model cache disabled. This is slower than real time and is not a background-performance guarantee.
- Evidence: `docs/evidence/stem-full-song-browser.json`. No source audio or predicted WAVs are stored in the repository.
- A fresh short-preview browser/native parity test also passed after the chunking changes.

The user previously auditioned a 7.8-second excerpt at 10 seconds and reported that it worked perfectly. The full-song run above validates execution, layout and frame alignment; it does **not** establish that every chunk boundary is perceptually transparent. By contrast, `avril_14th.wav` placed almost all energy into “other” in both browser and original native model: instrument categories are not low/mid/high frequency bands.

### Longer-song regression: `sights_dennis_ferrer_remix.wav`

The previous five-minute cap rejected this 421.872993-second source. The cap is now 10 minutes / 256 MiB **in both preparation and sequencer import**. Raising just the input limit would not have been enough: each exported Float32 WAV is 148,836,836 bytes, larger than the former 128 MiB importer limit.

The rolling exporter was validated against the earlier whole-buffer implementation sample-for-sample across stereo channels, stem order and irregular final-window overlap. A three-window real browser test also passed before the complete musical regression:

- Full source: **18,604,599 frames**, 72 model windows; all five output WAV layouts matched the entire source.
- Single-thread WASM, `crossOriginIsolated=false`; all four stems finite and non-silent.
- Total page time: **1,517.47 seconds (~25 min 17 sec)** on this run. Performance varies substantially with device/workload.
- The four real downloaded WAVs were then imported into the main sequencer in a separate browser test. All four placements started at time zero and retained the complete **421.872993-second** duration in exported project metadata.
- Evidence: `docs/evidence/stem-sights-browser.json`. Audio exports remained outside the repository.
- Partial five-second memory sampling observed up to approximately **1,384 MiB aggregate RSS** across owned test/browser processes. This may double-count shared pages and miss transient peaks; it is not a maximum-memory guarantee or a measurement of every supported device.

To repeat the import-only check on already downloaded files (no model/inference needed):

```sh
PAGES_TEST_PORT=4177 STEM_SPIKE_IMPORT_DIR=/absolute/path/to/stem-folder \
  npx playwright test tests/browser/stem-import.spec.js -g 'real full-song'
```

Keep the names `drums-full-song.wav`, `bass-full-song.wav`, `other-full-song.wav`, `vocals-full-song.wav`. The completed processing/import tests establish technical operation, not a subjective guarantee of isolation quality.

## Long-song group persistence and deck transport groundwork

The complete `sights_dennis_ferrer_remix.wav` source and its previously generated real WAVs passed the direct group insertion/save/reload path in a **normal disk-backed Chromium profile**. All four saved stem channels retained **18,604,599 frames at 44.1 kHz**, and the group restored in stems mode. See [`evidence/stem-long-group-browser.json`](evidence/stem-long-group-browser.json). This test injects the existing WAVs at the Worker boundary; its timings exclude inference and are not new separation-speed measurements.

Default Playwright private contexts failed this approximately 893 MB project save with `QuotaExceededError`, even while `navigator.storage.estimate()` appeared sufficient. Switching the owned test profile to normal disk-backed storage succeeded. Changing PCM records to Blob records did not resolve the private-context failure and was reverted. Project/audio writes now acknowledge **transaction completion**, not merely put-request success; quota failures produce usable guidance rather than an empty error.

`modules/stem-deck-transport.js` supplies an isolated shared-clock primitive: aligned sources, common play/pause/seek/loop/rate behavior, original/stems switching, per-stem gain/mute/solo and owned-node cleanup. Unit tests cover clock/state/failure behavior; native OfflineAudioContext tests cover stem summing, solo and two-deck isolation. It is now wired through `PlaybackController.gainNode` into the existing deck gain/effects/master path, with `deck-stem-preparation.js` owning source capture, shared-service calls, controls and lifecycle. Legacy media audio is paused/muted and any old buffer source retired. The primitive's rate is varispeed. The app now sets common source rate to tempo × stretch and compensates through the existing deck pitch processor on the summed signal. Without that processor, transform sliders and BPM sync cannot change an attached deck. Reverse loops and cues/slip/roll/beat-jump target the shared source clock; track/loop file exports remain locked. Musical pitch/stretch quality is not established by control-wiring tests. Normal controls are restored on release. Prepared deck mix settings are session-only.

A real ten-second generated stereo tone passed model preparation and four-source live deck scheduling, with exactly **441,000 frames per stem**, identical start time/offset and no non-GET requests: [`evidence/stem-deck-browser.json`](evidence/stem-deck-browser.json). Browser tests additionally cover both decks, waveform seeking, A–B loops, original/stems exclusivity, per-stem controls, fader/master connectivity, recording-route connectivity, cancellation and replacement. These are not full-song deck stress, musical quality, recorded-file fidelity or exhaustive effect-routing parity claims.

## Remaining work

If development resumes, the next step is **musical transform validation and selected-mix export parity**, plus a cold full-song inference-to-save run and broader storage/device validation. The owned service, direct sequencer handoff and linked editing are now implemented. Coordinate this with the [roadmap checkpoint](../FEATURE_ROADMAP.md#experimental-stem-workstream-paused) and [order of work](RECOMMENDED_ORDER_OF_WORK.md).

- Listen to representative user-provided/appropriately licensed music and assess vocal bleed, kick/bass confusion, stereo image and transients. Do not upload user audio for testing.
- Test an actual supported hardware WebGPU device; inspect operator coverage, speed, memory and output parity. Do not label a mixed backend run as GPU-accelerated without evidence.
- Test Safari/Firefox, low-memory failure and browser quota/eviction under real large assets. Small-fixture application-level cache eviction/reuse is covered; maximum memory was not established.
- Listen across full-song chunk boundaries on representative music. Overlap-add identity tests prove timing/normalization, not absence of model-context changes at boundaries. The current 10-minute / 256 MiB cap remains a guardrail; maximum-duration peak memory is not established.
- Extract a maintained, reviewed inference/DSP dependency or reproducible browser-native export before production; the fixed-contract graph extraction is a spike workaround.
- Stress direct-path asset reuse and group persistence with long songs and quota failures. Linked direct groups exist now; manual WAV imports intentionally remain independent lanes.
- Validate the now-wired advanced deck controls on musical/full-song inputs, including BPM-sync edge cases; keep selected-mix file exports locked until implemented and tested.
- Test actual deployed HTTPS asset/model/runtime fetch behavior if/when deployment is explicitly approved. This branch has not replaced the live site.
