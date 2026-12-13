# Browser Jockey — required speaker-output gate

**Run after every refactor and before handoff of changes to playback, layout, controls, audio routing, recording or deployment.** UI-only changes count: an unusable Play button breaks playback. Report both results separately. Never infer audibility from playback time, a waveform, VU movement, a successful recording or a connected node alone.

## 1. Automated — PASS / FAIL

```sh
npm run test:audio
```

Use `PAGES_TEST_PORT=4397 npm run test:audio` (or another free port) if 4173 is occupied. The runner builds a fresh Pages copy; don't reuse the user's live preview or stop their server.

- **PASS** only when all four playback cases and the diagnostic speaker check in `tests/browser/speaker-output.spec.js` pass without skips or retries. Each deck plays alone from a fresh page, once via Choose Audio and once via the library. A known tone must reach a node connected to the running Web Audio speaker destination, disappear with Master Routing off, return with routing on and disappear on Pause. No second deck, recording or extra unlock gesture may be needed.
- **FAIL** for a missing/unexpected signal, timeout, skip, retry or incomplete run. Block merge/deploy, diagnose and repeat the gate. Do not weaken the thresholds or wire a bypass into the test. The Pages workflow runs this gate independently of the normal browser suite.
- Also run `npm test` and `npm run test:e2e` for regression coverage. The targeted gate is not a substitute for these.

## 2. Physical listening — PASS / FAIL / NOT VERIFIED

Before testing in Chrome, check `chrome://version` → **Command Line** in the actual test window. `--disable-audio-output` or `--mute-audio` can leave meters active while silencing speakers. Use a separate audio-enabled browser process, not just another tab in the same process. Do not close user sessions or change their profiles.

On the intended browser and device, at a low listening level, open a fresh `/browser_jockey/` tab. Leave default routing and the crossfader centered. Load a known audible local track with **Deck 1 → Choose Audio**. Press Play and listen during a non-quiet passage. Check Pause and resume. Repeat on Deck 2 alone and via the library. Confirm that replacing the idle deck doesn't interrupt the playing deck.

- **PASS** only after a person confirms audible playback and the expected stops/starts through the intended speaker or headphone output.
- **FAIL** if a user reports silence or unintended audio. Keep the issue open even if CI passes. Record the browser, device, load path, playback time, deck/master levels and routing state. Open `?diagnostics=1` for levels below each deck meter. With speaker volume low, pause playback and click **Test speakers**. The short beep bypasses mixer volume, effects and master recording. Check the same file outside the mixer before attributing the cause to the device or app.
- **NOT VERIFIED** if a person hasn't listened to the build. State this explicitly and request a listening check before release. Never report a physical playback fix based on headless tests alone.
