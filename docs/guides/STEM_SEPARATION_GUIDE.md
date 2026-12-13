# AI stem preparation, sequencer and guarded deck playback (experimental)

**Status:** Experimental and paused in v3.34.0. Use [`?stems=1`](https://liorshahverdi.github.io/browser_jockey/?stems=1) to show the main app's preparation controls. This separates **drums, bass, other and vocals** with a learned model; it is not the proposed Low/Mid/High frequency-band splitter.

## What works now?

| Capability | Current behavior |
|---|---|
| Prepare audio already loaded in Track 1/2 | **Prepare deck stems** on the deck, or use its source clip in the Sequencer |
| Prepare a sequencer source or placement | **Prepare stems** inside the main app; no file handoff required |
| Place results | Four aligned stem lanes plus a retained original, with an original/stems playback switch |
| Linked editing | Moving or trimming any group member updates all members, including the original |
| Project persistence | Normal browser project Save/Load restores audio, groups, mode, position and trims |
| Reuse separated audio | Optional content/model-keyed browser cache, capped at 1 GiB of WAV data |
| Standalone preparation/WAV export | Still available at `stem-separation.html`; manual four-WAV import remains available |
| Synchronized four-stem controls within a deck | Shared-clock playback, reverse A–B loops, seek/cues/slip/roll/jump, original/stems and gain/mute/solo; transforms require the pitch processor; file exports locked |

No audio is uploaded. Model/runtime downloads contact third-party static hosts, which receive ordinary request metadata. Inference remains offline preparation, not a live effects insert.

## Start the current static build

```sh
python3 scripts/serve_pages.py
```

Open `http://127.0.0.1:4173/browser_jockey/`. If the port is occupied, choose a free port with `PAGES_TEST_PORT=4177 python3 scripts/serve_pages.py` and use its printed URL. **Restart your own server after code changes:** it serves a copied build, so a browser refresh alone will not update it. Do not terminate unrelated servers.

The main-app preparation controls are included in both HTML entrypoints. Static Chromium is the validated integration target; the separate standalone page is not a Flask route.

## Prepare directly in the sequencer

1. Load audio into either deck, or upload it into the sequencer. Deck audio appears in the sequencer's source list.
2. Stop sequencer playback/recording. Use mono/stereo source audio up to **10 minutes**. Preparation uses the source clip's raw audio region; existing effects, manual pitch and timestretch are **not baked in**.
3. Click **Prepare stems** on the desired timeline placement to preserve its position and trims. You can also use the source-list button: one existing placement is used automatically; multiple placements require choosing the intended timeline clip. An unplaced source is inserted at time zero.
4. Optionally check **Remember separated audio in this browser** before starting. This permits storing/reusing the separated WAVs, not uploading them.
5. Approve the model/runtime download and resource warning. The pinned model is approximately **166 MB**; CPU preparation can require over 2 GB memory and take much longer than playback. Avoid live performance while processing.
6. Watch the status or use **Cancel preparation**. Worker inference terminates on cancellation. Browser rendering/decoding cannot be interrupted, so cancellation waits for that operation and discards its result. There is no resume/checkpoint feature.
7. On success, four new lanes are inserted at the source placement's position, without independent BPM detection. Lane gains start at unity; ordinary clip effects and master controls still apply.
8. The original remains visible but is silent in **stems mode**. With playback stopped, click **Use original** or **Use stems** on a group member to switch the group. Both versions are never scheduled together within that group.
9. Move or edge-trim any member: the edit is linked across the group. Independent lane gains/mute/solo and unrelated clips retain their normal behavior. Separate groups or unrelated overlapping clips can still sum; this is not a global anti-overlap rule.
10. **Save** the project to retain its audio and grouping in browser storage. Project JSON exports contain metadata, not audio backups.

Deleting a target placement during preparation cancels its job. Loading another deck file creates another source clip rather than retargeting the captured job. Replacing/removing the actual source object, loading another project or leaving the page invalidates pending insertion.

If a stem member is deleted or a saved stem is missing, the group falls back to original mode. Group editing currently links position and trims, not every effect, pitch or track control.

## Prepare and play within a deck

1. Load a local mono/stereo file and stop playback/recording. Reset tempo/stretch to **1**, pitch to **0**, and turn reverse/slip off.
2. Click **Prepare deck stems** under the deck's file picker and approve the resource/download warning. The complete loaded source is prepared, not just the loop. The sequencer's optional **Remember separated audio** setting also applies here.
3. Use the existing deck **Play/Pause/Stop**, waveform seeking and A–B loop controls. Each stem uses the same context clock and offset. The original media source is suppressed; the stem sum enters the existing deck gain/effects/master path.
4. Adjust per-stem gain, **Mute** and **Solo**. **Use original / Use stems** switches exclusively; it does not layer both representations.
5. **Reverse A–B loops, cues, slip, rolls and beat jumps now use the shared stem clock.** Tempo/stretch/pitch and BPM sync require the deck's existing Tone.js pitch processor; those transform sliders stay locked when it is unavailable. Source rate is tempo × stretch, with pitch compensation on the summed deck signal—not independent per-stem processing. **Track/loop file exports remain unavailable while attached.** Musical transform quality and full routing parity remain unverified.
6. **Return to normal deck** stops the stem transport, releases its decoded buffers and restores normal controls. Loading/replacing the deck source cancels pending deck preparation and releases attached stems. Deck mix settings are session-only, not sequencer project data.

Only one preparation may run across the deck and sequencer UIs at a time. Default fader/master and recording-route connectivity are tested; exhaustive effect reordering, recorded-file fidelity and full-song deck resource stress remain unverified.

## Camera overlay control

Prepared decks can now be targeted from **Camera Theremin → Stem control**. Camera movement controls separate attenuation factors; manual gain/mute/solo and deck transport remain unchanged. See [Camera Stem Control](CAMERA_STEM_CONTROL.md) for setup, mappings, safety behavior and physical-camera validation limits.

## Cache, identity and cleanup

- Audio caching is **opt-in**. A key combines normalized source PCM SHA-256, the pinned model hash and the processing-pipeline version. Identical selected audio can be reused across decks/files without rerunning inference when caching is enabled.
- Metadata records source identity, model/revision, pipeline, canonical 44.1 kHz sample rate, stereo frame count, stem order and sample-zero alignment. Playback buffers may be resampled to the app's context rate.
- The cache holds at most **1 GiB of WAV data**, evicting oldest-used complete sets transactionally. Actual browser quota may be smaller. Cache failure does not discard successful output; the UI reports the failure.
- **Clear prepared audio cache** removes these reusable results, not project audio or model downloads. Clearing is rejected while the shared service is preparing audio. The standalone page has a separate model-cache clear control.
- Project audio is saved independently; cache eviction does not invalidate a saved project. Repeated placements of the same stem asset share source buffers within the arrangement. This is not a global project-storage quota or a portable audio archive.
- Total memory is not constant: source buffers, WAV Blob backing, decoded stems, runtime allocations and project saves consume resources. Ten-minute/device memory safety has not been established.

## Standalone page and manual WAV workflow

Use the static app's **Standalone stem preparation / WAV export ↗** link, or open `stem-separation.html` directly. It still provides preview/full-song selection, backend selection, audition, diagnostics and WAV downloads. Sources there are limited to **10 minutes / 256 MiB**, including preview input. CPU/WASM is the verified baseline; hardware WebGPU remains experimental.

To import downloads manually, stop sequencer playback/recording and select exactly four files from one run through **Import four aligned stems**:

```text
drums-full-song.wav
bass-full-song.wav
other-full-song.wav
vocals-full-song.wav
```

Preview sets use `-preview.wav` instead. Omit Original, do not mix sets, and remove duplicate-download suffixes such as ` (1)`. These files must be stereo, equal decoded lengths/sample rates, at most 10 minutes and 256 MiB each. Matching lengths cannot prove common provenance.

**Manual import remains different:** it adds four independent lanes at time zero, without a retained original or linked group. Preview excerpts also import at zero, not their original song offset. Individual WAVs can be loaded into either deck, but that is not synchronized multi-stem deck playback.

## Evidence and limitations

- Automated integration tests use an explicitly labeled inference double to check direct insertion, linked edits, exclusive playback scheduling, cache reuse/eviction, cancellation, source lifecycle and project restoration.
- A real Chromium/WASM run prepared a four-second synthetic source directly inside the main app. This proves the actual handoff executes, not useful musical isolation.
- The complete 7:02 song's previously generated real WAVs also passed direct grouping, browser project save and reload in a normal disk-backed Chromium profile: all four retained 18,604,599 stereo frames. This test supplied existing WAVs at the Worker boundary; it did **not** rerun full-song inference inside the main app.
- Private/off-the-record Chromium failed to save this large project with `QuotaExceededError`, despite an apparently sufficient storage estimate. Use a normal window with available storage and keep audio backups. Saves now wait for transaction completion and report actionable quota errors.
- Deck browser tests cover common starts, exclusive modes, fader/master and recording connectivity, waveform seek, A–B loops, two decks, cancellation and source replacement. A real ten-second synthetic source passed model preparation and live deck scheduling; this is not full-song deck stress or musical-quality evidence. Additional checkpoint tests cover native reverse-loop samples, controller loop/state consistency, rate-aware slip and deck UI transform/cue/slip/roll/jump behavior. Browser routing tests measure fader silence before effect tails and nonzero master output. These use synthetic audio and an inference double, not another model-quality run. Selected-mix file export, BPM-sync edge cases and musical transform quality remain pending.
- Listen across chunk boundaries for bleed, transients, stereo image and level changes. Piano assigned mostly to “other” can be correct category behavior; “bass” is not every low-frequency note.
- Safari/Firefox, low-memory devices, maximum-duration saves and broader quota conditions, hardware WebGPU and deployed HTTPS behavior need further validation.

See [technical design/evidence](../STEM_SEPARATION_SPIKE.md), [testing instructions](TESTING_GUIDE.md), and [remaining deck work](../../FEATURE_ROADMAP.md#experimental-stem-workstream-paused).
