# Browser Jockey v3.34.0 — Live DJ workstation

**December 13, 2026** · [Tagged build `a11e903`](https://github.com/liorshahverdi/browser_jockey/tree/v3.34.0) · [Open the mixer](https://liorshahverdi.github.io/browser_jockey/)

## Mixing and beatmatching

- Drop a collection onto **Track library**. Search all filenames and load either deck or the sampler. Only selected tracks decode; the library is session-only. Audio already placed in the sequencer survives deck replacement.
- Compare the collapsible pre-fader spectra over both waveforms. Each shows 64 logarithmic bands (30 Hz–16 kHz) and four seconds of bass history, newest on the right. Watch kick spacing even with the crossfader fully on the other deck. Bass peaks are not guaranteed beats.
- Tempo changes update live BPM without rescaling source-time loop positions. New tracks respect the deck tempo. Master routing now gates the processed mix rather than adding a dry path.
- The dark mixer has deck accents, local SVG controls, section shortcuts, optional tips and responsive faders. Key analysis runs in workers and offscreen 3D rendering pauses.

## Recording and recovery

- On supported desktop browsers, **Record live WAV to disk** streams stereo PCM16 from the post-limiter master. Wait for **Saved** before closing. At 48 kHz allow about 0.69 GB/hour plus temporary storage. Classic WAV has a 4 GiB ceiling; crashes or storage failures can lose the take. The short-clip recorder remains separate.
- Sequencer recording waits for readiness and follows the audio clock. Browser project saves commit audio and arrangement together, validate restores and retain a previous revision.
- [Diagnostics](https://liorshahverdi.github.io/browser_jockey/?diagnostics=1) includes deck and master levels, **Test speakers**, replacement timings, UI stalls and WAV queue metrics. The beep bypasses mixer volume; start with low device volume.

## Deployment and CI

- GitHub Pages is the only production deployment target.
- Deployment publishes a minimal `dist/` artifact instead of the repository root.
- Pull requests and main-branch pushes run Python, static-artifact, Node lifecycle, dependency-audit, and Playwright checks.
- The browser smoke suite validates the `/browser_jockey/` project subpath and timestretch AudioWorklet loading.

## Audio lifecycle

- Added `AudioGraphLifecycle` as owner of the shared long-lived `AudioContext`.
- Added named scopes for microphone resources and track media object URLs.
- Removed the Sequencer's second long-lived audio context.
- Added deterministic `pagehide` teardown for streams, workers, timers, animation frames, recorders, feature processors, and the shared context.
- Added idempotent teardown to Playback Controller, Sidechain, Sequencer, Pattern Deck, Lo-fi Station, and transcription resources.
- Ensured decode-only contexts close after both success and failure.

## Other additions and fixes

- Added the generative Lo-fi Station.
- Added oscilloscope fullscreen controls.
- Fixed GitHub Pages subpath resolution for the timestretch AudioWorklet.
- Fixed sidechain analyser connection cleanup.
- Added reproducible SVG, HTML, and PNG signal-flow diagram generation.

## Experimental stem preparation and sequencer handoff

This work is paused and hidden by default. Add `?stems=1` to expose preparation and camera stem controls. Existing saved groups remain playable. The experimental workflow includes:

- A **separate** static preparation page linked from the static Sequencer UI, with local four-stem inference, preview/full-song modes, download consent, model caching, progress/cancel and aligned Float32 WAV exports.
- Current limits of **10 minutes / 256 MiB**, with rolling overlap-add/Blob assembly rather than full-length mutable stem arrays. Total source/output/runtime memory still matters.
- **Manual download and four-file import** into independent sequencer lanes at time zero, without per-stem BPM detection or replacement of existing clips.
- Regression coverage for the complete 7:02 source and actual larger exported WAVs; fresh-build test serving prevents old UI/limits from yielding false results.

**Prepare stems** on main-app sources/placements invokes an owned shared service and inserts linked groups directly. Groups retain a pinned original, switch exclusively between original/stems, link move/trim edits, and persist through project Save/Load. An opt-in 1 GiB WAV cache uses versioned content/model identity, whole-set eviction and explicit cleanup; project audio is independent of it.

Browser integration tests cover editing, exclusive scheduling, persistence, caching and lifecycle behavior; a real four-second synthetic source also passed in-app inference. The complete 7:02 real WAVs also pass direct group insertion/save/reload in normal disk-backed Chromium, retaining all PCM frames. That boundary test supplies previous outputs rather than rerunning inference. Private-context quota failure remains a documented limitation; save acknowledgments now wait for transaction commit.

Both decks now have experimental shared-clock preparation/playback controls using PlaybackController's existing effects entry. Common seek/loops, gain/mute/solo and exclusive original/stems switching are tested, including prior real ten-second synthetic inference. Reverse loops, cues/slip/roll/jump and pitch-processor-dependent transforms now target that transport. Checkpoint tests add native reverse rendering, controller loop/play-state regressions, deck-control integration and measured fader/master output. Track/loop file exports remain locked.

Still pending: musical transform quality, BPM-sync edge cases, exhaustive routing/selected-mix export parity and broad long-song/device validation. Deck mix settings remain session-only.

See the [user guide](../../../docs/guides/STEM_SEPARATION_GUIDE.md), [technical evidence](../../../docs/STEM_SEPARATION_SPIKE.md), and [integration roadmap](../../../FEATURE_ROADMAP.md#experimental-stem-workstream-paused).

## Verification

[Pages run 49084660947](https://github.com/liorshahverdi/browser_jockey/actions/runs/49084660947) passed the five audio checks and 59 browser tests (six opt-in skips). A separate Chromium run against the deployed URL passed 19 tests without retries: spectrum, tempo, layout, speaker output, live recording and library. These are automated checks, not physical speaker verification or a multi-hour soak. Follow the [listening gate](../../../AGENTS.md) and [rehearsal guide](../../../docs/guides/TESTING_GUIDE.md#live-set-rehearsal).

```bash
npm run test:audio
npm test
npm run test:e2e
npm audit --audit-level=high
npm run diagram:signal-flow
```

Real-model and large-file stem tests are opt-in; follow the [testing guide](../../../docs/guides/TESTING_GUIDE.md). Use a free `PAGES_TEST_PORT` if a preview server is already running.

See [`docs/RECOMMENDED_ORDER_OF_WORK.md`](../../../docs/RECOMMENDED_ORDER_OF_WORK.md) for remaining stabilization phases.
