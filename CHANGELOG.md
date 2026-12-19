# Changelog

All notable changes to Browser Jockey are documented here.

## [Unreleased]

[Changes since v3.35.0](current-release/UNRELEASED_STABILIZATION.md)

## [v3.35.0] — 2026-12-19

[Release notes](current-release/RELEASE_NOTES_v3.35.0.md) · [Tagged build](https://github.com/liorshahverdi/browser_jockey/tree/v3.35.0)

- Replaced the separate Three.js panel with a seven-mode scope, including a tiltable 3D tunnel, stereo vectorscope and dual-deck overlay.
- Added eight themes, saved settings, optional WebGL bloom, a pop-out monitor, PNG snapshots and master-audio video capture.

## [v3.34.0] — 2026-12-13

[Release notes](docs/archive/releases/RELEASE_NOTES_v3.34.0.md) · [Tagged build](https://github.com/liorshahverdi/browser_jockey/tree/v3.34.0)

### Added
- Two reusable decks backed by a searchable, session-only file library with bulk drop, pagination and sampler assignment.
- Independent pre-fader deck spectra with a four-second bass history, live BPM displays and background key analysis.
- Streaming post-limiter PCM16 stereo WAV recording, opt-in performance diagnostics, a direct speaker check and live-set stress tests.
- The following stem and camera-stem experiments are paused, hidden by default and accessible with `?stems=1`.
- **Camera Theremin → Stem control**: local tracking-only camera mode with configurable XY stem attenuation, Deck 1/2 targeting, smoothing, Arm/Freeze/Reset and tracking-loss recovery. Manual gains/mute/solo, transport and downstream routing are preserved. Camera permission cancellation and stream teardown are guarded. Physical-camera accuracy remains unverified; see [usage and limits](docs/guides/CAMERA_STEM_CONTROL.md).
- Guarded Track 1/2 stem preparation/playback UI using the shared-clock transport and existing deck fader/effects/master path. Supports play/pause/stop, waveform seek, A–B loops, original/stems selection and gain/mute/solo. Reverse loops, cues/slip/roll/jump and conditional pitch-processor transforms now target the stem clock; track/loop exports remain locked until returning to normal playback. Checkpoint stabilization retains active loop bounds across reverse switching, updates play/pause state synchronously, and adds native reverse rendering plus deck-control regressions. Real ten-second synthetic inference and live scheduling verified; full parity and full-song deck stress remain pending.
- Opt-in full-song direct group save/reload regression using previously generated real WAVs and an owned disk-backed Chromium profile.
- Direct in-app **Prepare stems** for sequencer sources/placements, including audio loaded in either deck. Reuses the existing Worker with owned cancellation, raw-region normalization and content/model metadata; no WAV download/re-import is required.
- Linked sequencer stem groups with pinned originals, exclusive original/stems scheduling, linked move/trim edits and browser project persistence. Optional 1 GiB complete-set audio cache supports reuse, transactional oldest-used eviction and clearing independently of saved projects.
- Integration regressions for direct insertion, real scheduling, linked mouse edits, save/load, cache reuse across decks and source/job lifecycle, plus opt-in real-model main-app inference.
- Experimental browser-local four-stem preparation on a **separate static page**, linked from the static app's Sequencer. Supports preview/full-song processing up to 10 minutes / 256 MiB, explicit model-download consent, optional model caching, chunk progress/cancel, WAVs and diagnostics.
- Manual **Import four aligned stems** in the sequencer: validates all four downloaded WAVs before adding independent lanes at time zero; preserves existing clips and avoids per-stem BPM detection. This legacy import path remains ungrouped and distinct from the new guarded deck controls. See the [user guide](docs/guides/STEM_SEPARATION_GUIDE.md) and [technical evidence](docs/STEM_SEPARATION_SPIKE.md).
- Rolling overlap-add and incremental WAV Blob assembly for long songs, plus opt-in real-model and large-file import regression tests. Total resource use still depends on source/output size.
- Audio graph lifecycle ownership with named resource scopes and deterministic page shutdown.
- Generative Lo-fi Station and oscilloscope fullscreen controls.
- GitHub Pages CI gate covering syntax, backend/static tests, Node lifecycle tests, dependency audit, and Playwright smoke tests.
- Reproducible signal-flow diagram generation for SVG, HTML, and PNG.

### Changed
- GitHub Pages is now the only production deployment target; Flask and Docker are local-development options.
- Sequencer UI initializes without creating a second long-lived `AudioContext` and binds to the shared context when audio starts.
- Microphone, tab capture, sidechain, playback, transcription, Pattern Deck, Lo-fi Station, and Sequencer resources now have explicit teardown ownership.
- Dark workstation styling, local SVG controls, responsive faders, section navigation, optional tips and offscreen visualizer suspension.
- Obsolete one-off dogfood QA artifacts were removed; the useful findings remain in `docs/archive/qa/`.

### Fixed
- Deck replacement retains tempo, clears stale loops and preserves placed clips. Master routing gates the processed output, and the speaker-output test now blocks deployment on failure.
- Sequencer capture starts when ready and follows the audio clock. Project snapshots atomically save audio and arrangement with validated restore and previous-revision recovery.
- Audio/project saves now wait for IndexedDB transaction completion; large-project quota failures provide actionable guidance. Private contexts can fail despite optimistic storage estimates.
- Sequencer project audio restoration before opening the live context, zoom/placement mapping and trimmed source-region scheduling needed by linked groups.
- Experimental separator's five-minute cap and mismatched 128 MiB stem-import limit: a complete 7:02 source and its larger Float32 WAVs now pass separation and sequencer import. Inputs beyond 10 minutes / 256 MiB remain unsupported.
- Stale-build browser tests: Playwright now requires a fresh static server; `PAGES_TEST_PORT` selects a free port and isolated copied build.
- GitHub Pages subpath loading for the timestretch AudioWorklet.
- Sidechain analyser connections and track object URLs are released when replaced.
- Decode-only audio contexts close after both successful and failed decoding.

## [v3.33.0]

Detailed notes: [Archived v3.33.0 notes](docs/archive/releases/RELEASE_NOTES_v3.33.0.md)

### Added
- Strudel Pattern Deck with presets, BPM synchronization, volume, sidechain controls, and master-chain routing.

## [v3.32.0]

### Added
- Master limiter and Track 1, Track 2, and master VU meters.
- Cross-deck hot-cue shortcuts.

## [v3.31.0]

### Added
- Browser Whisper transcription for tracks and master recordings.

## [v3.30.0]

### Changed
- Sidechain compression now supports both Track 1 → Track 2 and Track 2 → Track 1 routing.

## [v3.29.0]

### Added
- Sidechain compression with threshold, ratio, attack, release, wet/dry, and gain-reduction controls.

## [v3.28.1]

### Added
- Beat grid, snap, slip mode, loop roll, and beat jump controls.

## [v3.28.0]

### Added
- Eight persistent CDJ-style hot cues per track.

## [v3.27.8]

### Fixed
- **Audio element volume restoration after buffer playback** - Fixed critical bug where audio would play silently after using timestretched loop or reverse mode. The audio element volume is now properly restored when switching back to normal playback. See [archived release notes](docs/archive/releases/RELEASE_NOTES_v3.27.8.md)

## [v3.27.7]

### Fixed
- **Position continuity when disabling reverse mode** - Fixed playback jump when toggling from reverse to forward mode. Both enabling and disabling reverse mode now continue from current position for seamless DJ performance. See [archived release notes](docs/archive/releases/RELEASE_NOTES_v3.27.7.md)

## [v3.27.6]

### Fixed
- **Buffer source stop() error fix** - Eliminated `InvalidStateError` exceptions when stopping playback after switching to reverse mode while paused. Added lifecycle tracking to prevent invalid API calls.

## [v3.27.5]

### Fixed
- **Reverse mode position tracking with timestretch** - Fixed critical bug where switching to reverse mode with timestretching would use stale audio element position instead of actual buffer position.

## [v3.27.4]

### Fixed
- **Reverse playback double-call bugfix** - Fixed issue where switching to reverse mode would start buffer playback twice, causing position jumps and incorrect behavior.

## [v3.27.3]

### Fixed
- **Reverse playback start position bugfix** - Fixed issue where clicking the reverse loop button would jump to the end of loop before starting, instead of starting from current position.

## [v3.27.2]

### Fixed
- **Loop boundary enforcement bugfix** - Fixed issue where loop boundaries wouldn't update immediately when dragging the end marker backward during playback.

## [v3.27.1]

### Fixed
- **Loop state persistence bugfix** - Fixed critical issue where loop markers would be lost when toggling the loop button off and on, causing silent playback.

## [v3.27.0]

### Added
- **Drag & drop track loading** - Drag audio files from your file system directly onto Track 1 or Track 2 containers
  - Visual glow feedback
  - Seamless loading during playback/recording
  - Works with all file formats
  - Professional DJ workflow

See [docs/features/DRAG_DROP_TRACK_LOADING.md](docs/features/DRAG_DROP_TRACK_LOADING.md)

## [v3.26.2]

### Fixed
- **Critical theremin bug fixes**
  - Fixed track modulation (disconnect issue)
  - Simplified activation (hand detection only for tracks)
  - Improved playback reliability (stop button cleanup, loop disable, marker dragging)
  - Camera theremin now properly modulates Track 1/Track 2 audio signals

## [v3.26.0]

### Added
- **Professional constant-power stereo panning**
  - Fixed critical signal chain disconnection bug
  - Implemented 4-gain routing matrix with sine/cosine curves
  - Smooth L-R transitions
  - Preserves stereo quality
  - Works flawlessly with timestretching and all effects

See [docs/features/PANNING_RESOLUTION_SUMMARY.md](docs/features/PANNING_RESOLUTION_SUMMARY.md)

## [v3.25.0]

### Added
- **Sequencer fullscreen toggle**
  - Live fullscreen mode with instant switching
  - Keyboard shortcut (ESC)
  - Smooth fade-in animation
  - Expanded panels (100vw × 100vh)
  - Dark overlay for focus

See [docs/features/SEQUENCER_FULLSCREEN_TOGGLE.md](docs/features/SEQUENCER_FULLSCREEN_TOGGLE.md)

## [v3.24.0]

### Added
- **Sequencer zoom & pan with waveform visualization**
  - Zoom 50%-200% for detailed editing
  - Shift+drag or middle-mouse panning
  - Mini waveforms on clips
  - High-DPI canvas rendering
  - Intelligent panning that doesn't interfere with clip dragging

See [docs/features/SEQUENCER_ZOOM_PAN_FEATURE.md](docs/features/SEQUENCER_ZOOM_PAN_FEATURE.md)

## [v3.23.0]

### Added
- **Seamless timestretching + reverse mode integration**
  - Dual buffer storage for forward/reversed timestretched audio
  - Unified rendering strategy
  - Instant mode switching without regeneration
  - Maintains audio quality when toggling reverse button

See [docs/features/SEAMLESS_TIMESTRETCH_REVERSE.md](docs/features/SEAMLESS_TIMESTRETCH_REVERSE.md)

## [v3.22.0]

### Added
- **Sequencer per-track mixer**
  - Independent volume control per track with gain nodes (0-100%)
  - Proper audio routing through track → sequencer output → master
  - Visual volume sliders in track headers
  - Fixed no-audio-output bug

## [v3.21.0]

### Added
- **Independent pitch & tone controls**
  - Dedicated Pitch (±12 semitones) and Tone (20Hz-20kHz filter) sliders
  - Tone.js integration for professional pitch shifting without tempo changes
  - Reordered UI for logical workflow (Volume → Tempo → Tone → Pitch)
  - Live draggable controls
  - Fallback to vinyl-style if Tone.js unavailable

See [docs/features/PITCH_TONE_IMPLEMENTATION_SUMMARY.md](docs/features/PITCH_TONE_IMPLEMENTATION_SUMMARY.md)

## [v3.20.0]

### Added
- **Major sequencer enhancements**
  - Non-destructive clip trimming by dragging edges
  - Real-time effect updates during playback (volume, pitch, filter, delay)
  - Toggleable effects panel to maximize workspace
  - Automatic timeline resize based on track count
  - Timeline expansion when effects hidden
  - Auto-zoom to fit long clips

## [v3.14.0]

### Added
- **Precise Loop Markers with millisecond accuracy**
  - Set loop points with numeric inputs (0.001s precision)
  - Interactive time tooltip on hover
  - Intelligent marker adjustment
  - Fixed zoom click detection
  - Perfect for chopping tiny segments from tab-captured audio

## [v3.13.0]

### Added
- **Browser tab audio capture**
  - Capture audio from any browser tab (YouTube, Spotify, etc.)
  - Route to Track 1, Track 2, or Microphone input
  - Full effects support
  - Record tab capture to master output
  - Mix with other tracks
  - Apply vocoder/auto-tune

See [docs/features/TAB_AUDIO_CAPTURE_FEATURE.md](docs/features/TAB_AUDIO_CAPTURE_FEATURE.md)

## [v3.12.0]

### Added
- **ADSR Envelope effects**
  - Attack, Decay, Sustain, Release controls
  - Available for Track 1, Track 2, Master output, and Keyboard Sampler
  - Manual trigger buttons
  - Integrated into drag-and-drop effect chains

See [docs/features/ADSR_ENVELOPE_EFFECT.md](docs/features/ADSR_ENVELOPE_EFFECT.md)

## [v3.11.0]

### Added
- **Camera Theremin**
  - Motion-controlled instrument using webcam
  - Wave detection with adjustable sensitivity
  - Three control modes (Pitch & Volume, Filter & Resonance, ADSR Envelope)
  - Audio sources (oscillator, Track 1, Track 2)
  - Adaptive motion detection
  - Wave-only mode

See [docs/features/CAMERA_THEREMIN_FEATURE.md](docs/features/CAMERA_THEREMIN_FEATURE.md)

## [v3.10.0]

### Added
- **Professional DJ crossfader**
  - Three modes (Track1↔Track2, Track1↔Mic, Track2↔Mic)
  - Equal-power crossfade curves
  - Dynamic mode switching
  - Full three-column DJ layout

See [docs/features/CROSSFADER_FEATURE.md](docs/features/CROSSFADER_FEATURE.md)

## [v3.9.0]

### Added
- **Major microphone and effects routing enhancements**
  - Standalone microphone recording
  - Flexible vocoder/auto-tune routing (use mic OR tracks as sources)
  - Load microphone recordings to tracks
  - Master output routing toggles

See [docs/features/MICROPHONE_STANDALONE_RECORDING.md](docs/features/MICROPHONE_STANDALONE_RECORDING.md)

## Earlier Versions

See [docs/archive/releases/](docs/archive/releases/) for detailed release notes of versions v3.3 through v3.9.

---

**Current release:** v3.35.0 · December 19, 2026
