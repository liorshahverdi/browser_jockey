# Unreleased Stabilization and Experimental Work

**Last updated:** September 19, 2026

Stabilization remains the baseline work following v3.33.0. The separate experimental stem workstream below is not part of that release and must not be presented as completed in-app/deck integration or a confirmed live-site deployment.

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

Work on `spike/browser-local-stem-separation` adds:

- A **separate** static preparation page linked from the static Sequencer UI, with local four-stem inference, preview/full-song modes, download consent, model caching, progress/cancel and aligned Float32 WAV exports.
- Current limits of **10 minutes / 256 MiB**, with rolling overlap-add/Blob assembly rather than full-length mutable stem arrays. Total source/output/runtime memory still matters.
- **Manual download and four-file import** into independent sequencer lanes at time zero, without per-stem BPM detection or replacement of existing clips.
- Regression coverage for the complete 7:02 source and actual larger exported WAVs; fresh-build test serving prevents old UI/limits from yielding false results.

The next milestone is now implemented: **Prepare stems** on main-app sources/placements invokes an owned shared service and inserts linked groups directly. Groups retain a pinned original, switch exclusively between original/stems, link move/trim edits, and persist through project Save/Load. An opt-in 1 GiB WAV cache uses versioned content/model identity, whole-set eviction and explicit cleanup; project audio is independent of it.

Browser integration tests cover editing, exclusive scheduling, persistence, caching and lifecycle behavior; a real four-second synthetic source also passed in-app inference. The complete 7:02 real WAVs also pass direct group insertion/save/reload in normal disk-backed Chromium, retaining all PCM frames. That boundary test supplies previous outputs rather than rerunning inference. Private-context quota failure remains a documented limitation; save acknowledgments now wait for transaction commit.

Both decks now have experimental shared-clock preparation/playback controls using PlaybackController's existing effects entry. Common seek/loops, gain/mute/solo and exclusive original/stems switching are tested, including prior real ten-second synthetic inference. Reverse loops, cues/slip/roll/jump and pitch-processor-dependent transforms now target that transport. Checkpoint tests add native reverse rendering, controller loop/play-state regressions, deck-control integration and measured fader/master output. Track/loop file exports remain locked.

Still pending: musical transform quality, BPM-sync edge cases, exhaustive routing/selected-mix export parity and broad long-song/device validation. Deck mix settings remain session-only; this is not a release/deployment announcement.

See the [user guide](../docs/guides/STEM_SEPARATION_GUIDE.md), [technical evidence](../docs/STEM_SEPARATION_SPIKE.md), and [integration roadmap](../FEATURE_ROADMAP.md#experimental-stem-workstream-unreleased).

## Verification

```bash
npm test
npm run test:e2e
npm audit --audit-level=high
npm run diagram:signal-flow
```

Real-model and large-file stem tests are opt-in; follow the [testing guide](../docs/guides/TESTING_GUIDE.md). Use a free `PAGES_TEST_PORT` if a preview server is already running.

See [`docs/RECOMMENDED_ORDER_OF_WORK.md`](../docs/RECOMMENDED_ORDER_OF_WORK.md) for remaining stabilization phases.
