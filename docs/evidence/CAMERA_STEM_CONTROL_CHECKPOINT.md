# Camera stem overlay checkpoint — 2026-09-21

Implemented on top of `b00aad4`: a tracking-only Camera Theremin mode, one configurable centered XY overlay, Deck 1/2 targeting, multi-stem axis assignments, attenuation ranges/inversion, audio smoothing, Arm/Freeze/Reset and loss/session lifecycle guards. The existing detector emits normalized mirrored samples to a separate mapping controller. Dedicated per-stem attenuation nodes preserve manual gain/mute/solo and transport scheduling; original playback bypasses them.

## Verification

- `npm test`: 10 Python/static and 55 Node tests passed.
- `PAGES_TEST_PORT=4187 npx playwright test --workers=2 --output=/tmp/bj-camera-final`: 28 passed, 5 opt-in tests skipped.
- Camera UI/native-audio subset also passed twice (10 cases).
- Native OfflineAudioContext rendering verified attenuation from 0.05 to 0.01 and restoration to 0.05, preserving manual bass solo/gain, with adjacent sample steps below 0.001.
- Browser tests exercise live source-generation continuity, both deck selections, mapping/range changes, freeze/loss/reacquisition, manual mix preservation, original-mode disarming, camera denial/pending cancellation, revoked tracks and legacy instrument mode switching.
- Separate chrome-agent 0.6.0 / Chrome 153.0.8010.48 UI check confirmed the rendered configuration panel and disabled Arm before camera/prepared stems. No physical camera permission was requested in that visual check.
- `git diff --check` passed.

## Pointer-control follow-up

User feedback exposed that the original circle was a passive indicator and the canvas ignored pointer events. Stem mode now accepts drag/tap/arrow input, automatically selects an explicit held-pointer mode, and displays control percentages plus effective gains. Pointer input can be armed without a camera; it does not expire on camera tracking loss. Camera input retains its existing loss guards. Status also explains missing stems, original mode and paused playback.

A regression now drives real mouse events and measures native rendered stem-sum PCM with an analyser: default bottom-left settles below 0.0001 RMS, while top-right restores above 0.015 RMS on the synthetic tone. It verifies hold after release, keyboard changes, Reset and that no camera stream was requested. Inference remains an explicit double in this test.

Follow-up gates: 10 Python tests, 56 Node tests and 29 browser tests passed; 5 opt-in cases skipped. The mapping/freeze browser fixture gives its deterministic tracking double a longer validity window during UI interaction to avoid headless scheduling flakiness, then restores the production 350 ms timeout for the loss-recovery assertion. The production timeout was not relaxed. Preview port 4188 was rebuilt/restarted with the new controls.

## Boundaries

Camera UI tests explicitly substitute camera/tracking samples and inference results. Real camera accuracy, musical expressiveness, lighting/background robustness and mobile camera performance remain manual acceptance work. The single-region motion/brightness detector is not hand-landmark tracking. Settings are session-only; per-stem effects, multiple draggable regions and two-hand interaction are deferred.

The camera subset initially assumed the frozen mix would always still be zero before the click; live tracking-loss recovery can restore unity before that click under scheduling delays. The test now captures the actual mix at Freeze and verifies that it is retained; deterministic unit tests separately verify freeze and timeout semantics.

A fresh preview was started on port 4188 for UI inspection because the existing port-4173 server retained a pre-overlay copy. Graph refresh was attempted but `graphify` is unavailable on PATH; implementation verification used current source, not the stale generated graph.
