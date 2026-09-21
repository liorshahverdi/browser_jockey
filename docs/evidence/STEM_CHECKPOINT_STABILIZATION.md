# Stem checkpoint stabilization — 2026-09-21

Scope: existing uncommitted stem work on `spike/browser-local-stem-separation`, based on `568c0f3` (also local `main`). No camera features, deployment, model/DSP changes or new musical-quality claims.

## Corrections

- `PlaybackController` retains validated stem loop bounds and does not overwrite the transport's active loop when switching to reverse. Play/pause updates controller state synchronously instead of waiting for the panel's animation tick.
- Replaced obsolete unit/browser assertions that expected reverse to be rejected/disabled. Added controller loop/state regression checks, rate-aware slip and reverse-buffer unit checks, and native sample-level reverse-loop rendering.
- Added deck UI coverage for transform handlers, reverse, cues, slip, rolls and beat jumps, plus guarded playback when Tone.js is unavailable.
- Routing tests now measure fader PCM before effects and nonzero master PCM. Zero-base Tone.js gains may be AudioParam-modulated; pruning them is not a valid silence test. Master effects may continue producing tails after fader mute.
- Current docs now distinguish implemented shared-clock controls from remaining quality/parity validation. Track/loop file exports stay locked; transforms require the existing deck pitch processor.

## Fresh verification

- `npm test`: 10 Python tests and 50 Node tests passed. Python tests build/check the static artifact.
- `PAGES_TEST_PORT=4187 npx playwright test --workers=2 --output=/tmp/browser-jockey-checkpoint-final`: 21 passed, 5 skipped. The server built fresh copied assets and did not reuse an existing server.
- `git diff --check`: passed.

Skipped cases require opt-in real-model or external full-song fixtures: standalone inference, main-app inference, deck inference, real WAV import and long-group persistence. These were not rerun for this transport/test/documentation checkpoint. Deck integration uses a labeled inference double; native rendering uses synthetic PCM. Passing controls and nonzero output do not establish musical transform quality, selected-mix export, exhaustive routing/recorded-file fidelity, BPM-sync edge cases or full-song deck resource safety.

Graph refresh was attempted with `graphify update .` but the executable was unavailable on PATH. The existing graph may be stale; current source files, not inferred graph relationships, were used for implementation checks.
