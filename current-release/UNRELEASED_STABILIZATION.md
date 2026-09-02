# Unreleased Stabilization

**Last updated:** July 9, 2026

This work follows v3.33.0 and is intentionally focused on reliability and maintainability rather than another major feature.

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

## Verification

```bash
npm test
npm run test:e2e
npm audit --audit-level=high
npm run diagram:signal-flow
```

See [`docs/RECOMMENDED_ORDER_OF_WORK.md`](../docs/RECOMMENDED_ORDER_OF_WORK.md) for remaining stabilization phases.
