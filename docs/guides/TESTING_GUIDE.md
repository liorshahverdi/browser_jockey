# Browser Jockey Testing Guide

GitHub Pages deployment is automatically blocked unless the CI gate passes. Run the same automated checks locally before manual audio QA:

```bash
npm run test:audio
npm test
npm run test:e2e
npm audit --audit-level=high
```

The automated suite covers backend/static integrity, lifecycle ownership, GitHub Pages subpath loading, AudioWorklet loading, shared `AudioContext` shutdown, stem overlap-add/WAV assembly and aligned sequencer import. Large real-model and local-file import tests are opt-in, not normal CI. The checklist below covers behavior that still requires browser interaction or listening tests.

**Fresh-server requirement:** Playwright must start a fresh copied static build. If port 4173 is occupied, use `PAGES_TEST_PORT=4177 npm run test:e2e` (or another free port); do not enable server reuse or stop an unrelated server. Manual preview servers also need restarting after code changes—refreshing a tab alone can leave old limits/UI in place.

## 🚀 Quick Start Test

1. **Start the server:**
   ```bash
   python3 scripts/serve_pages.py
   ```

2. **Open in browser:**
   - Navigate to `http://127.0.0.1:4173/browser_jockey/` (or the printed URL if using `PAGES_TEST_PORT`)
   - Open browser console (F12) to watch for errors

Flask (`python run.py`) remains an optional local main-app test path; use its configured URL. The experimental preparation page belongs to the static build, not a Flask route.

## Speaker output and deck spectrum checks

The [required audio gate](../../AGENTS.md) measures output in Chromium with no retries. Physical listening is a separate check. On Chrome, inspect `chrome://version` for `--disable-audio-output` or `--mute-audio` if the meters move but speakers are silent. Use a normal audio-enabled process. In [diagnostics mode](https://liorshahverdi.github.io/browser_jockey/?diagnostics=1), pause playback, lower device volume and click **Test speakers** below the deck meter. The beep bypasses mixer controls and master recording.

For the deck displays, run `npx playwright test deck-spectrum deck-tempo deck-layout --retries=0` and check manually:

1. Use a wide window so both panels are visible. Play two rhythmic tracks and move the crossfader fully to Deck 1. Listen for Deck 1 alone while both spectra continue moving.
2. Watch the lower bass strips, newest on the right. Change Deck 2 tempo and verify the live BPM and kick spacing change. The strips show energy, not detected beat positions.
3. Swap a file and check the old history clears. Collapse and reopen a panel; the other deck and audio should continue uninterrupted. Hidden panels skip updates.
4. Move the crossfader across, check Deck 2 audibly and listen back to a short WAV with a transition.

## Live set rehearsal

Add `?diagnostics=1` to the app URL and expand **Live performance diagnostics** below the library. Watch deck load time, source PCM, active key workers, UI stalls and pending writes. The page totals include startup. The take counters cover recording, with a separate Stop-to-close time. Source PCM counts shared sequencer buffers once; it is not total browser memory. Pending writes exclude messages still on the audio thread.

### Repeatable stress test

Run from the repo root with Playwright Chromium installed. The runner loads the next deck while the other plays, sets an A–B loop and filter, crossfades, then stops the outgoing deck. It repeats on a wall-clock schedule, not faster-than-real-time audio.

```sh
# 100 library entries backed by two test tones, 30 swaps in about a minute
PAGES_TEST_PORT=4397 BJ_SWAPS=30 npm run test:live

# About two hours: 60 swaps, one every two minutes. Use 120 swaps for four hours.
BJ_MUSIC_DIR="$HOME/Music/Rehearsal" BJ_SWAPS=60 BJ_INTERVAL_SECONDS=120 npm run test:live
```

Use a folder outside the repo with at least two playable tracks (3 seconds or longer). The runner cycles through filenames in sorted order, non-recursively. Defaults: 12 swaps every 2 seconds. Start with a short run to check codecs, sample rate and drive space. At 48 kHz, allow 2.76 GB for four hours plus temporary storage. At 96 kHz a four-hour take exceeds classic WAV capacity. Keep the machine awake.

The picker is replaced with a file in Chromium's private filesystem in a temporary disk-backed profile. The runner scans the finalized WAV in slices, then deletes the profile **including the WAV**. Copy `report.json` and `transitions.json` from `test-results/live-stress/` before the next run. Compare load times, heap estimates, sources and queue depth across transitions. Source bytes should plateau for equal-length tones; real tracks vary. A growing JS heap alone does not prove a leak.

The scanner checks lengths, duration and consecutive frames with both PCM16 channels within ±2 of zero. Quiet runs ≥100 ms fail the tone test but are reported only for music. This does not detect every click, repeated sample or wrong mix. Rehearse manually with the native picker, target drive, sampler and actual audio interface; listen back through transitions and the end of the recording.

**Local checkpoint, not a soak test:** Headless Chromium 149, 30 synthetic swaps, 60.865 s at 44.1 kHz. No quiet runs ≥100 ms; 48 ms p95 replacement load, one 119 ms in-take UI task, peak one pending write, 23 ms Stop-to-close. Two sources (8,467,200 PCM bytes) and no key workers remained at the end. The earlier run had an 8.3 s post-stop UI task before offscreen WebGL rendering was paused. These are individual runs, not hardware guarantees.

### Reading the live audio path

1. `app/static/js/modules/live-wav.js` — follow `LiveWav.start`, `receive` and `finish` to see how `WavWriter` serializes blocks, patches the header and closes the file.
2. `app/static/js/live-wav-processor.js` — the audio-thread side: stereo PCM conversion, bounded blocks and acknowledgements.
3. `app/static/js/app.js` — search `liveSet` for the master tap and `loadDeckFile` for independent deck replacement. `animate` keeps metering when 3D rendering pauses.
4. `app/static/js/modules/performance-monitor.js` — `snapshot` defines the counters shared by the panel and tests.
5. `tests/browser/live-set.spec.js` checks mix content and error recovery. `tests/browser/live-stress.spec.js` drives the longer test with `tests/support/live-decks.js` and checks the file with `tests/support/scan-wav.js`.

## Sequencer name-rendering safety

`tests/browser/sequencer-rendering.spec.js` verifies that HTML-looking audio filenames and saved track names render as literal text, create no injected image nodes, and do not execute event handlers. The saved-track test also checks restored volume/mute state and working mute/delete controls. Run with `PAGES_TEST_PORT=4177 npx playwright test tests/browser/sequencer-rendering.spec.js`.

## Sequencer project effects persistence

`tests/browser/sequencer-persistence.spec.js` checks that browser Save/Load and JSON metadata export preserve independent placement volume, pitch, filter, reverb, delay and ADSR settings. It verifies a fresh page reload, replacement of unsaved changes in the same session, and default effects for older version 1.1 projects. Version 1.2 stores effects with each placement, not with its shared audio source. JSON export still excludes audio, and JSON import is not a full project restore.

Run this regression on a fresh static build:

```sh
PAGES_TEST_PORT=4177 npx playwright test tests/browser/sequencer-persistence.spec.js
```

## Camera stem overlay

See [Camera Stem Control](CAMERA_STEM_CONTROL.md). `stem-camera-mapping.test.js` checks pure mapping and lifecycle guards. `camera-stems.spec.js` uses explicit camera/tracking/inference doubles to exercise real UI, manual mix preservation, live source continuity, target/mode switching, permission denial/cancellation and legacy theremin compatibility. `camera-stem-audio.spec.js` renders real smoothed gain changes and reset through an OfflineAudioContext. The pointer regression uses real mouse drag/release and keyboard events against the pad, with measured native stem-sum PCM (not just parameter assertions): bottom-left attenuates to silence, top-right restores output, and release holds the mix. Check control/effective-gain feedback and that pointer mode requires no camera permission. These do not prove physical-camera accuracy.

Manual acceptance: prepare stems, start a comfortable loop, select Stem control, Start camera, then Arm. Check left/right and top/bottom against the mirrored overlay, each axis assignment/inversion/range, Freeze/Resume, stepping outside the rectangle, hiding the tab, switching original/stems or decks, Reset and Stop camera. Manual mute/solo/gains must remain unchanged. Check permission denial and stopping while permission is pending. Camera indicators must turn off on Stop or mode exit. Only then assess lighting/background robustness and musical usefulness.

## Experimental stems: direct groups and alternative manual import

Read the [user guide](STEM_SEPARATION_GUIDE.md) before testing. The main app now prepares sources/placements directly into linked sequencer groups. The standalone page and manual importer remain alternatives. Both decks also have experimental shared-clock stem playback with reverse/cue/slip/roll/jump and conditional pitch-processor transforms. Track/loop file exports stay locked while attached.

`tests/browser/stem-preparation.spec.js` uses a labeled Worker inference double while exercising real normalization, WAV decoding, IndexedDB, direct insertion, exclusive scheduling, linked mouse edits, project reload, cache reuse/eviction/clear and source/job lifecycle. It does not prove model quality.

Opt into a separate real-model main-app run on a four-second synthetic source:

```sh
PAGES_TEST_PORT=4177 STEM_IN_APP_REAL=1 \
  npx playwright test tests/browser/stem-preparation.spec.js -g 'real model prepares'
```

That test starts from a loaded Track 1 source and verifies direct group creation without WAV handoff. Separately validate complete, previously generated WAV assets through direct group insertion/save/reload:

```sh
PAGES_TEST_PORT=4177 \
  STEM_GROUP_SOURCE=/absolute/path/to/song.wav \
  STEM_GROUP_WAV_DIR=/absolute/path/to/matching-stems \
  npx playwright test tests/browser/stem-long-group.spec.js
```

This test injects real files at the Worker boundary—**no inference rerun**—and verifies stored PCM dimensions after project reload. It owns a fresh temporary normal Chromium profile and removes that profile after closing it. Do not substitute the default private context: the 7:02 project failed there with `QuotaExceededError` despite an optimistic storage estimate, but passed in a disk-backed profile. Profile deletion must never target user browser data.

`stem-deck-transport.test.js` and `stem-deck-transport.spec.js` test the isolated shared-clock primitive, including actual rendered summing and two-deck isolation. The separate `deck-stems.spec.js` integration tests cover both deck UIs, common starts, exclusive modes, waveform seeking, A–B loops, fader/master and recording connectivity, cancellation and source replacement. Checkpoint coverage also exercises native reverse-loop samples, controller loop/play-state consistency, rate-aware slip, and actual deck transform/cue/slip/roll/jump handlers. Output probes measure fader silence before effect tails and nonzero master PCM; do not infer silence from a Tone.js GainNode's base value because AudioParam inputs can modulate it. Tests do not establish musical pitch/stretch quality, BPM-sync edge-case parity, selected-mix file export, full-song resource safety or recorded-file fidelity.

For actual model execution followed by live deck scheduling:

```sh
PAGES_TEST_PORT=4177 STEM_DECK_REAL=1 \
  npx playwright test tests/browser/deck-stems.spec.js -g 'real model'
```

This fixture is a generated ten-second stereo tone. Inspect `deck-real-inference.json`; do not label it musical quality or full-song deck stress.

Normal `npm test` checks rolling/reference sample parity, channel order, tail coverage, input/size validation, import rollback and watchdog behavior. Normal browser tests verify consent/no premature AI downloads, preview UI/cancellation using labeled test doubles, and aligned lane/placement export. **A test double is not inference evidence.**

Opt into actual inference (large download, potentially tens of minutes, substantial memory):

```sh
PAGES_TEST_PORT=4177 STEM_SPIKE_REAL=1 STEM_SPIKE_MODE=full \
  npx playwright test tests/browser/stem-spike.spec.js -g 'real model'
```

This uses a generated 16-second fixture. Add `STEM_SPIKE_AUDIO=/absolute/path/to/song.wav` to test an authorized local song. Add `STEM_SPIKE_EXPORT_DIR=/tmp/fresh-stem-output` only if you want the four actual WAV downloads retained locally; use a fresh directory, since matching names are overwritten. Keep all user audio outside the repository. The test checks finite/nonzero output, no non-GET requests during inference, and equal stereo 44.1 kHz frame counts for Original and all four stems. It does not prove musical isolation quality.

Verify already downloaded files independently of model execution:

```sh
PAGES_TEST_PORT=4177 STEM_SPIKE_IMPORT_DIR=/absolute/path/to/stem-folder \
  npx playwright test tests/browser/stem-import.spec.js -g 'real full-song'
```

The import test checks the real WAV durations and four zero-start placements. See the [technical report](../STEM_SEPARATION_SPIKE.md) for diagnostic evidence and optional native-model parity commands.

Manual acceptance checklist:
- [ ] Main-app Prepare stems uses the intended raw source/placement, including deck-loaded sources, without file handoff. The standalone link still opens another tab.
- [ ] Direct results preserve source position/trims, link member moves/trims, and schedule original **or** stems. Saving/reloading retains those properties.
- [ ] Opt-in cache reuse works across identical source content; clearing/eviction does not remove project audio. Quota failures leave valid results usable.
- [ ] Cancel, source deletion, project replacement and page exit cannot insert stale results. Loading a different deck file must not retarget a captured source.
- [ ] Loaded source regions are capped at 10 minutes. The standalone input/manual per-stem file cap remains 256 MiB. An old five-minute message signals a stale build.
- [ ] Preview/full-song selection, chunk progress, cancellation and navigation cleanup behave correctly; do not expect partial-result recovery.
- [ ] Download the four expected stem names, omit Original, and import them from the same run with playback/recording stopped.
- [ ] Manual imports begin at zero; direct groups preserve placement position (or use zero for an unplaced source). Stem lanes start at unity gain; normal clip/master effects still apply.
- [ ] Save/load the project and check audio/placement restoration. JSON export alone is not an audio backup.
- [ ] Audition real music across chunk boundaries, checking bleed, transients, stereo alignment and level changes. Piano assigned mostly to “other” is not automatically a bug.
- [ ] Observe long-run memory/resource cleanup and unsupported-device failure behavior. Fixed overlap-buffer size does not imply constant total memory.
- [ ] Treat hardware WebGPU speed/coverage, Safari/Firefox and lower-memory devices as separate validation tasks, not conclusions from the Chromium CPU tests.

## ✅ Testing Checklist

### Phase 1 Features (Previously Working)

#### 1. Audio Loading & Playback
- [ ] Load an audio file to Track 1
- [ ] Load an audio file to Track 2
- [ ] Play/Pause both tracks
- [ ] Adjust volume for each track
- [ ] Verify waveform displays correctly

#### 2. Loop Controls
- [ ] Click to set loop start point
- [ ] Click to set loop end point
- [ ] Verify loop plays correctly
- [ ] Test reverse loop button
- [ ] Clear loop points

#### 3. Audio Effects
- [ ] Enable reverb on Track 1
- [ ] Adjust reverb wet/dry mix
- [ ] Enable delay on Track 2
- [ ] Adjust delay time and feedback
- [ ] Test filter controls

#### 4. Recording
- [ ] Click Start Recording
- [ ] Play some audio
- [ ] Click Stop Recording
- [ ] Download recording as WAV
- [ ] Download recording as MP3
- [ ] Load recording to Track 2

#### 5. Keyboard Sampler
- [ ] Select a track as sampler source
- [ ] Choose a scale (major/minor/chromatic)
- [ ] Enable sampler
- [ ] Play notes using keyboard (A-K keys)
- [ ] Adjust sampler volume
- [ ] Disable sampler

#### 6. Audio Analysis
- [ ] Verify BPM detection displays
- [ ] Verify musical key detection displays
- [ ] Check waveform zoom functionality

### Phase 2 Features (Newly Refactored)

#### 7. Microphone Input
- [ ] Click "Enable Microphone"
- [ ] Grant microphone permissions
- [ ] Verify microphone waveform displays
- [ ] Adjust microphone volume slider
- [ ] Check "Monitor" checkbox (hear yourself)
- [ ] Uncheck "Monitor" checkbox
- [ ] Disable microphone

#### 8. Vocoder Effect
- [ ] Enable microphone first
- [ ] Select carrier source (Track 1, Track 2, or Mic)
- [ ] Click "Enable Vocoder"
- [ ] Speak/sing into microphone
- [ ] Verify vocoder effect is audible
- [ ] Adjust vocoder mix slider
- [ ] Adjust number of bands slider
- [ ] Change carrier source
- [ ] Disable vocoder

#### 9. Autotune Effect
- [ ] Enable microphone first
- [ ] Click "Enable Autotune"
- [ ] Speak/sing into microphone
- [ ] Verify pitch correction is audible
- [ ] Adjust strength slider (0-100%)
- [ ] Change musical key (C, D, E, etc.)
- [ ] Change scale (Major/Minor)
- [ ] Disable autotune

### Integration Tests

#### 10. Combined Features
- [ ] Use microphone + vocoder + autotune together
- [ ] Record while using microphone effects
- [ ] Use sampler while tracks are playing
- [ ] Mix all three: tracks + mic + sampler
- [ ] Verify no audio glitches or distortion

#### 11. Error Handling
- [ ] Try enabling vocoder without microphone (should show alert)
- [ ] Try enabling autotune without microphone (should show alert)
- [ ] Load invalid audio file (should handle gracefully)
- [ ] Rapidly enable/disable features (should not crash)

#### 12. Performance
- [ ] Check CPU usage in browser task manager
- [ ] Play audio for 5+ minutes (check for memory leaks)
- [ ] Enable multiple effects simultaneously
- [ ] Verify smooth waveform animation

## 🐛 What to Look For

### In Browser Console (F12)
- ❌ No red error messages
- ✅ Only informational logs (green/blue)
- ✅ Module loading messages
- ✅ Feature enable/disable messages

### Common Issues to Check
1. **Import Errors**: Module not found or import syntax errors
2. **Undefined References**: Variables/functions not accessible
3. **Audio Glitches**: Crackling, popping, or stuttering
4. **Memory Leaks**: Browser slowing down over time
5. **UI Responsiveness**: Buttons/sliders not responding

## 📊 Expected Console Output

When features are enabled, you should see:
```
Microphone enabled successfully
Vocoder enabled with 16 bands
Auto-tune enabled
Recording started
```

## 🔧 Troubleshooting

### If Microphone Doesn't Work:
1. Check browser permissions (click lock icon in address bar)
2. Ensure microphone is not used by another app
3. Try refreshing the page
4. Check console for specific error messages

### If Vocoder/Autotune Doesn't Work:
1. Ensure microphone is enabled first
2. Check that a carrier source is selected for vocoder
3. Verify audio is playing from the carrier source
4. Check console for error messages

### If Modules Don't Load:
1. Verify the HTML file has `<script type="module">`
2. Check that all `.js` files exist in the modules folder
3. Clear browser cache (Ctrl+Shift+R / Cmd+Shift+R)
4. Check browser console for import errors

## ✅ Success Criteria

All tests pass if:
- ✅ No console errors
- ✅ All features work as expected
- ✅ Audio quality is good (no glitches)
- ✅ UI is responsive
- ✅ No memory leaks over time
- ✅ All module imports work correctly

## 📝 Reporting Issues

If you find any issues:
1. Note which feature is affected
2. Copy the console error message
3. Note the browser and version
4. Document steps to reproduce
5. Check if issue existed before refactoring

## 🎉 When Testing is Complete

Once all features work correctly:
1. Commit the changes
2. Deploy to production
3. Monitor for any user-reported issues
4. Celebrate the successful refactoring! 🎊

---

**Note:** The refactoring should NOT have changed any functionality. If something doesn't work, it's likely a minor issue that can be quickly fixed by checking the console error messages.
